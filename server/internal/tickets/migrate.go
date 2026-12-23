package tickets

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

const (
	// TicketAdvisoryLockKey serializes ticket migrations without sharing the
	// core migration lock.
	TicketAdvisoryLockKey int64 = 0x7469636b6574 // "ticket"
	ticketLedgerTable           = "tk.ticket_schema_migrations"
)

var concurrentSQLRe = regexp.MustCompile(`(?i)\b(?:CREATE\s+(?:UNIQUE\s+)?|DROP\s+)INDEX\s+CONCURRENTLY\b`)

// MigrationFile is one embedded SQL migration.
type MigrationFile struct {
	Version    string
	Direction  string
	SQL        string
	Concurrent bool
}

// MigrationFiles returns embedded migrations in apply order. Direction must be "up" or "down".
func MigrationFiles(direction string) ([]MigrationFile, error) {
	if direction != "up" && direction != "down" {
		return nil, fmt.Errorf("invalid migration direction %q (want \"up\" or \"down\")", direction)
	}
	entries, err := fs.ReadDir(migrationFS, "migrations")
	if err != nil {
		return nil, fmt.Errorf("read embedded ticket migrations: %w", err)
	}
	suffix := "." + direction + ".sql"
	files := make([]MigrationFile, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), suffix) {
			continue
		}
		name := entry.Name()
		raw, err := migrationFS.ReadFile(filepath.ToSlash(filepath.Join("migrations", name)))
		if err != nil {
			return nil, fmt.Errorf("read ticket migration %s: %w", name, err)
		}
		files = append(files, MigrationFile{
			Version:    strings.TrimSuffix(name, suffix),
			Direction:  direction,
			SQL:        strings.TrimSpace(string(raw)),
			Concurrent: concurrentSQLRe.MatchString(stripSQLComments(string(raw))),
		})
	}
	sort.SliceStable(files, func(i, j int) bool {
		less := migrationLess(files[i].Version, files[j].Version)
		if direction == "down" {
			return lessAfter(files[i].Version, files[j].Version)
		}
		return less
	})
	return files, nil
}

func lessAfter(a, b string) bool {
	na, oka := migrationNumber(a)
	nb, okb := migrationNumber(b)
	switch {
	case oka && okb && na != nb:
		return na > nb
	case oka != okb:
		return oka
	}
	return a > b
}

func migrationLess(a, b string) bool {
	na, oka := migrationNumber(a)
	nb, okb := migrationNumber(b)
	switch {
	case oka && okb && na != nb:
		return na < nb
	case oka != okb:
		return oka
	}
	return a < b
}

func migrationNumber(version string) (int, bool) {
	prefix, _, ok := strings.Cut(version, "_")
	if !ok {
		return 0, false
	}
	n, err := strconv.Atoi(prefix)
	return n, err == nil
}

var (
	sqlBlockCommentRe = regexp.MustCompile(`(?s)/\*.*?\*/`)
	sqlLineCommentRe  = regexp.MustCompile(`--[^\n]*`)
)

func stripSQLComments(sqlText string) string {
	noBlock := sqlBlockCommentRe.ReplaceAllString(sqlText, " ")
	return sqlLineCommentRe.ReplaceAllString(noBlock, "")
}

// Migrate applies or rolls back the embedded ticket migrations against pool.
// It uses its own advisory lock and ledger table in schema tk and leaves the
// core public.schema_migrations untouched.
func Migrate(ctx context.Context, pool *pgxpool.Pool, direction string) error {
	files, err := MigrationFiles(direction)
	if err != nil {
		return err
	}
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("acquire ticket migration connection: %w", err)
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, "SELECT pg_advisory_lock($1)", TicketAdvisoryLockKey); err != nil {
		return fmt.Errorf("acquire ticket migration advisory lock: %w", err)
	}
	defer func() {
		_, _ = conn.Exec(context.Background(), "SELECT pg_advisory_unlock($1)", TicketAdvisoryLockKey)
	}()

	if _, err := conn.Exec(ctx, "CREATE SCHEMA IF NOT EXISTS tk"); err != nil {
		return fmt.Errorf("create tk schema: %w", err)
	}
	if _, err := conn.Exec(ctx, `CREATE TABLE IF NOT EXISTS tk.ticket_schema_migrations (
		version TEXT PRIMARY KEY,
		applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
	)`); err != nil {
		return fmt.Errorf("create ticket migrations table: %w", err)
	}

	for _, file := range files {
		var applied bool
		if err := conn.QueryRow(ctx, fmt.Sprintf("SELECT EXISTS (SELECT 1 FROM %s WHERE version = $1)", ticketLedgerTable), file.Version).Scan(&applied); err != nil {
			return fmt.Errorf("check ticket migration %s: %w", file.Version, err)
		}
		if direction == "up" && applied {
			continue
		}
		if direction == "down" && !applied {
			continue
		}

		if file.Concurrent {
			if _, err := conn.Exec(ctx, file.SQL); err != nil {
				return fmt.Errorf("apply ticket migration %s: %w", file.Version, err)
			}
		} else {
			tx, err := conn.Begin(ctx)
			if err != nil {
				return fmt.Errorf("begin ticket migration %s: %w", file.Version, err)
			}
			if _, err := tx.Exec(ctx, file.SQL); err != nil {
				_ = tx.Rollback(ctx)
				return fmt.Errorf("apply ticket migration %s: %w", file.Version, err)
			}
			if err := tx.Commit(ctx); err != nil {
				return fmt.Errorf("commit ticket migration %s: %w", file.Version, err)
			}
		}

		if direction == "up" {
			if _, err := conn.Exec(ctx, fmt.Sprintf("INSERT INTO %s (version) VALUES ($1)", ticketLedgerTable), file.Version); err != nil {
				return fmt.Errorf("record ticket migration %s: %w", file.Version, err)
			}
		} else {
			if _, err := conn.Exec(ctx, fmt.Sprintf("DELETE FROM %s WHERE version = $1", ticketLedgerTable), file.Version); err != nil {
				return fmt.Errorf("unrecord ticket migration %s: %w", file.Version, err)
			}
		}
	}
	return nil
}

// BootstrapOwner attaches an existing Multica user (looked up by email) to the
// ticket module as an owner. It is intentionally an explicit CLI/bootstrap
// action, never a request path effect.
func BootstrapOwner(ctx context.Context, pool *pgxpool.Pool, email string) (string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return "", errors.New("owner email is required")
	}
	var userID, memberID string
	err := pool.QueryRow(ctx, `SELECT id::text FROM public."user" WHERE lower(email) = $1 AND deleted_at IS NULL`, email).Scan(&userID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", fmt.Errorf("no active Multica user with email %q", email)
		}
		return "", fmt.Errorf("look up Multica user: %w", err)
	}
	err = pool.QueryRow(ctx, `INSERT INTO tk.ticket_member (user_id, role, status)
		VALUES ($1::uuid, 'owner', 'active')
		ON CONFLICT (user_id) DO UPDATE SET role = 'owner', status = 'active', updated_at = now()
		RETURNING id::text`, userID).Scan(&memberID)
	if err != nil {
		return "", fmt.Errorf("bootstrap ticket owner: %w", err)
	}
	return memberID, nil
}

// VerifyMigrationFiles is a helper used by tests to verify that every embedded
// up migration has a matching down migration.
func VerifyMigrationFiles() error {
	entries, err := fs.ReadDir(migrationFS, "migrations")
	if err != nil {
		return err
	}
	ups := map[string]bool{}
	downs := map[string]bool{}
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasSuffix(name, ".up.sql") {
			ups[strings.TrimSuffix(name, ".up.sql")] = true
		} else if strings.HasSuffix(name, ".down.sql") {
			downs[strings.TrimSuffix(name, ".down.sql")] = true
		}
	}
	for stem := range downs {
		if !ups[stem] {
			return fmt.Errorf("down migration %s has no matching up migration", stem)
		}
	}
	for stem := range ups {
		if !downs[stem] {
			return fmt.Errorf("up migration %s has no matching down migration", stem)
		}
	}
	return nil
}

// MigrationFS exposes the embedded files for migration lint tests.
var MigrationFS = migrationFS
