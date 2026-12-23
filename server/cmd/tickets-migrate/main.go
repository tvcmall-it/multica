package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/tickets"
)

func main() {
	if len(os.Args) < 2 {
		log.Fatal("usage: tickets-migrate <up|down> [-owner-email <email>]")
	}
	direction := os.Args[1]
	fs := flag.NewFlagSet("tickets-migrate", flag.ExitOnError)
	ownerEmail := fs.String("owner-email", strings.TrimSpace(os.Getenv("MULTICA_TICKETS_BOOTSTRAP_ADMIN_EMAIL")), "attach an existing Multica user as the initial ticket owner")
	if err := fs.Parse(os.Args[2:]); err != nil {
		log.Fatal(err)
	}
	dbURL := os.Getenv("DATABASE_URL")
	if strings.TrimSpace(dbURL) == "" {
		log.Fatal("DATABASE_URL is required")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		log.Fatalf("connect database: %v", err)
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		log.Fatalf("ping database: %v", err)
	}
	if err := tickets.Migrate(ctx, pool, direction); err != nil {
		log.Fatalf("ticket migration %s failed: %v", direction, err)
	}
	if direction == "up" && strings.TrimSpace(*ownerEmail) != "" {
		id, err := tickets.BootstrapOwner(ctx, pool, *ownerEmail)
		if err != nil {
			log.Fatalf("bootstrap ticket owner failed: %v", err)
		}
		fmt.Printf("ticket owner ready: member_id=%s email=%s\n", id, strings.ToLower(strings.TrimSpace(*ownerEmail)))
	}
	fmt.Printf("ticket migrations %s complete\n", direction)
}
