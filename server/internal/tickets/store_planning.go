package tickets

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

const planSelect = `
SELECT row_to_json(t) FROM (
    SELECT id::text AS id, project_id::text AS project_id, name, plan_type,
           COALESCE(to_char(start_date, 'YYYY-MM-DD'), '') AS start_date,
           COALESCE(to_char(end_date, 'YYYY-MM-DD'), '') AS end_date,
           objective, status, owner_member_id::text AS owner_member_id,
           created_by_member_id::text AS created_by_member_id, revision,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
    FROM tk.ticket_plan
) t`

const versionSelect = `
SELECT row_to_json(t) FROM (
    SELECT id::text AS id, project_id::text AS project_id, version_number, name, description,
           COALESCE(to_char(start_date, 'YYYY-MM-DD'), '') AS start_date,
           COALESCE(to_char(target_date, 'YYYY-MM-DD'), '') AS target_date,
           COALESCE(to_char(released_at, 'YYYY-MM-DD'), '') AS released_at,
           status, owner_member_id::text AS owner_member_id, release_notes,
           created_by_member_id::text AS created_by_member_id, revision,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
    FROM tk.ticket_version
) t`

const releaseSelect = `
SELECT row_to_json(t) FROM (
    SELECT id::text AS id, project_id::text AS project_id, version_id::text AS version_id,
           release_number, environment, status, release_notes,
           COALESCE(approved_by_member_id::text, '') AS approved_by_member_id,
           COALESCE(deployed_by_member_id::text, '') AS deployed_by_member_id,
           COALESCE(to_char(deployed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS deployed_at,
           deployment_url, result_summary, created_by_member_id::text AS created_by_member_id, revision,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
    FROM tk.ticket_release
) t`

func (s *Store) ListPlans(ctx context.Context, projectID, status string) ([]Plan, error) {
	args := []any{}
	conds := []string{"TRUE"}
	if projectID != "" {
		conds = append(conds, "t.project_id = "+appendArg(&args, projectID))
	}
	if status != "" {
		conds = append(conds, "t.status = "+appendArg(&args, status))
	}
	var out []Plan
	err := s.listJSON(ctx, &out, planSelect+" WHERE "+strings.Join(conds, " AND ")+" ORDER BY t.start_date DESC, t.created_at DESC", args...)
	return out, err
}

func (s *Store) GetPlan(ctx context.Context, id string) (Plan, error) {
	var p Plan
	err := s.rowJSON(ctx, &p, whereID(planSelect, "t.id"), id)
	return p, err
}

type PlanWrite struct {
	ProjectID         string
	Name              string
	PlanType          string
	StartDate         string
	EndDate           string
	Objective         string
	Status            string
	OwnerMemberID     string
	CreatedByMemberID string
}

func (s *Store) CreatePlan(ctx context.Context, w PlanWrite) (Plan, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_plan
		(project_id, name, plan_type, start_date, end_date, objective, status, owner_member_id, created_by_member_id)
		VALUES ($1::uuid, $2, $3, $4::date, $5::date, $6, $7, $8::uuid, $9::uuid) RETURNING id::text`,
		w.ProjectID, w.Name, w.PlanType, w.StartDate, w.EndDate, w.Objective, w.Status, w.OwnerMemberID, w.CreatedByMemberID).Scan(&id)
	if err != nil {
		return Plan{}, err
	}
	return s.GetPlan(ctx, id)
}

func (s *Store) UpdatePlan(ctx context.Context, id string, w PlanWrite) (Plan, error) {
	var outID string
	err := s.q.QueryRow(ctx, `UPDATE tk.ticket_plan SET
		name=$2, plan_type=$3, start_date=$4::date, end_date=$5::date, objective=$6,
		owner_member_id=$7::uuid, revision=revision+1, updated_at=now()
		WHERE id=$1::uuid RETURNING id::text`,
		id, w.Name, w.PlanType, w.StartDate, w.EndDate, w.Objective, w.OwnerMemberID).Scan(&outID)
	if err != nil {
		return Plan{}, err
	}
	return s.GetPlan(ctx, outID)
}

func (s *Store) TransitionPlan(ctx context.Context, id, status string) (Plan, error) {
	var outID string
	err := s.q.QueryRow(ctx, `UPDATE tk.ticket_plan SET status=$2, revision=revision+1, updated_at=now()
		WHERE id=$1::uuid RETURNING id::text`, id, status).Scan(&outID)
	if err != nil {
		return Plan{}, err
	}
	return s.GetPlan(ctx, outID)
}

func (s *Store) ListPlanItems(ctx context.Context, planID string) ([]PlanItem, error) {
	var out []PlanItem
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT plan_id::text AS plan_id, ticket_id::text AS ticket_id, commitment, priority_order, note,
		       COALESCE(added_by_member_id::text, '') AS added_by_member_id,
		       to_char(added_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS added_at,
		       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_plan_item WHERE plan_id=$1::uuid ORDER BY priority_order ASC, ticket_id ASC
	) t`, planID)
	return out, err
}

func (s *Store) UpsertPlanItem(ctx context.Context, planID, ticketID string, commitment bool, order int, note, actorMemberID string) error {
	_, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_plan_item
		(plan_id, ticket_id, commitment, priority_order, note, added_by_member_id)
		VALUES ($1::uuid, $2::uuid, $3, $4, $5, NULLIF($6, '')::uuid)
		ON CONFLICT (plan_id, ticket_id) DO UPDATE SET commitment=EXCLUDED.commitment,
		  priority_order=EXCLUDED.priority_order, note=EXCLUDED.note, updated_at=now()`,
		planID, ticketID, commitment, order, note, actorMemberID)
	return err
}

func (s *Store) DeletePlanItem(ctx context.Context, planID, ticketID string) error {
	tag, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_plan_item WHERE plan_id=$1::uuid AND ticket_id=$2::uuid`, planID, ticketID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("plan_item_not_found", "plan item not found")
	}
	return nil
}

func (s *Store) ListVersions(ctx context.Context, projectID, status string) ([]Version, error) {
	args := []any{}
	conds := []string{"TRUE"}
	if projectID != "" {
		conds = append(conds, "t.project_id = "+appendArg(&args, projectID))
	}
	if status != "" {
		conds = append(conds, "t.status = "+appendArg(&args, status))
	}
	var out []Version
	err := s.listJSON(ctx, &out, versionSelect+" WHERE "+strings.Join(conds, " AND ")+" ORDER BY t.target_date DESC, t.created_at DESC", args...)
	return out, err
}

func (s *Store) GetVersion(ctx context.Context, id string) (Version, error) {
	var v Version
	err := s.rowJSON(ctx, &v, whereID(versionSelect, "t.id"), id)
	return v, err
}

type VersionWrite struct {
	ProjectID         string
	VersionNumber     string
	Name              string
	Description       string
	StartDate         string
	TargetDate        string
	ReleasedAt        string
	Status            string
	OwnerMemberID     string
	ReleaseNotes      string
	CreatedByMemberID string
}

func (s *Store) CreateVersion(ctx context.Context, w VersionWrite) (Version, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_version
		(project_id, version_number, name, description, start_date, target_date, status, owner_member_id, release_notes, created_by_member_id)
		VALUES ($1::uuid, $2, $3, $4, $5::date, $6::date, $7, $8::uuid, $9, $10::uuid) RETURNING id::text`,
		w.ProjectID, w.VersionNumber, w.Name, w.Description, w.StartDate, w.TargetDate, w.Status, w.OwnerMemberID, w.ReleaseNotes, w.CreatedByMemberID).Scan(&id)
	if err != nil {
		return Version{}, err
	}
	return s.GetVersion(ctx, id)
}

func (s *Store) UpdateVersion(ctx context.Context, id string, w VersionWrite) (Version, error) {
	var outID string
	err := s.q.QueryRow(ctx, `UPDATE tk.ticket_version SET
		version_number=$2, name=$3, description=$4, start_date=$5::date, target_date=$6::date,
		owner_member_id=$7::uuid, release_notes=$8, revision=revision+1, updated_at=now()
		WHERE id=$1::uuid RETURNING id::text`,
		id, w.VersionNumber, w.Name, w.Description, w.StartDate, w.TargetDate, w.OwnerMemberID, w.ReleaseNotes).Scan(&outID)
	if err != nil {
		return Version{}, err
	}
	return s.GetVersion(ctx, outID)
}

func (s *Store) TransitionVersion(ctx context.Context, id, status string) (Version, error) {
	var outID string
	err := s.q.QueryRow(ctx, `UPDATE tk.ticket_version SET
		status=$2,
		released_at = CASE WHEN $2='released' THEN CURRENT_DATE ELSE released_at END,
		revision=revision+1, updated_at=now()
		WHERE id=$1::uuid RETURNING id::text`, id, status).Scan(&outID)
	if err != nil {
		return Version{}, err
	}
	return s.GetVersion(ctx, outID)
}

func (s *Store) ListVersionTicketIDs(ctx context.Context, versionID string) ([]string, error) {
	rows, err := s.q.Query(ctx, `SELECT ticket_id::text FROM tk.ticket_version_ticket WHERE version_id=$1::uuid ORDER BY added_at ASC, ticket_id ASC`, versionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]string, 0)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Store) ReplaceVersionTickets(ctx context.Context, versionID string, ticketIDs []string, actorMemberID string) error {
	if _, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_version_ticket WHERE version_id=$1::uuid`, versionID); err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, tid := range ticketIDs {
		if tid == "" || seen[tid] {
			continue
		}
		seen[tid] = true
		if _, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_version_ticket (version_id, ticket_id, added_by_member_id)
			VALUES ($1::uuid, $2::uuid, NULLIF($3, '')::uuid)`, versionID, tid, actorMemberID); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) ListReleases(ctx context.Context, versionID string) ([]Release, error) {
	var out []Release
	err := s.listJSON(ctx, &out, releaseSelect+" WHERE t.version_id = $1 ORDER BY t.created_at DESC", versionID)
	return out, err
}

func (s *Store) GetRelease(ctx context.Context, id string) (Release, error) {
	var r Release
	err := s.rowJSON(ctx, &r, whereID(releaseSelect, "t.id"), id)
	return r, err
}

type ReleaseWrite struct {
	ProjectID         string
	VersionID         string
	ReleaseNumber     string
	Environment       string
	Status            string
	ReleaseNotes      string
	DeploymentURL     string
	CreatedByMemberID string
}

func (s *Store) CreateRelease(ctx context.Context, w ReleaseWrite) (Release, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_release
		(project_id, version_id, release_number, environment, status, release_notes, deployment_url, created_by_member_id)
		VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::uuid) RETURNING id::text`,
		w.ProjectID, w.VersionID, w.ReleaseNumber, w.Environment, w.Status, w.ReleaseNotes, w.DeploymentURL, w.CreatedByMemberID).Scan(&id)
	if err != nil {
		return Release{}, err
	}
	return s.GetRelease(ctx, id)
}

func (s *Store) TransitionRelease(ctx context.Context, id, status, actorMemberID string) (Release, error) {
	var outID string
	err := s.q.QueryRow(ctx, `UPDATE tk.ticket_release SET
		status=$2,
		approved_by_member_id = CASE WHEN $2 IN ('deploying','succeeded') THEN NULLIF($3,'')::uuid ELSE approved_by_member_id END,
		deployed_by_member_id = CASE WHEN $2 IN ('succeeded','failed') THEN NULLIF($3,'')::uuid ELSE deployed_by_member_id END,
		deployed_at = CASE WHEN $2 IN ('succeeded','failed') THEN now() ELSE deployed_at END,
		revision=revision+1, updated_at=now()
		WHERE id=$1::uuid RETURNING id::text`, id, status, actorMemberID).Scan(&outID)
	if err != nil {
		return Release{}, err
	}
	return s.GetRelease(ctx, outID)
}

func (s *Store) TicketExists(ctx context.Context, ticketID string) (bool, error) {
	var ok bool
	err := s.q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tk.ticket WHERE id=$1::uuid)`, ticketID).Scan(&ok)
	return ok, err
}

func (s *Store) TicketInProject(ctx context.Context, ticketID, projectID string) (bool, error) {
	var ok bool
	err := s.q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tk.ticket_task WHERE ticket_id=$1::uuid AND ticket_project_id=$2::uuid)`, ticketID, projectID).Scan(&ok)
	return ok, err
}

// DashboardSummary is the compact aggregation returned by GET /dashboard.
type DashboardSummary struct {
	TotalTickets   int64            `json:"total_tickets"`
	ByStatus       map[string]int64 `json:"by_status"`
	ByPriority     map[string]int64 `json:"by_priority"`
	Overdue        int64            `json:"overdue"`
	ActivePlans    int64            `json:"active_plans"`
	ActiveVersions int64            `json:"active_versions"`
}

func (s *Store) DashboardSummary(ctx context.Context, member Member) (DashboardSummary, error) {
	args := []any{}
	scope := ticketScopeCondition(member, &args)
	var out DashboardSummary
	out.ByStatus = map[string]int64{}
	out.ByPriority = map[string]int64{}
	rows, err := s.q.Query(ctx, `SELECT t.status, t.priority, COALESCE(t.due_date < CURRENT_DATE AND t.status NOT IN ('launched','deferred'), false)
		FROM tk.ticket t WHERE `+scope, args...)
	if err != nil {
		return out, fmt.Errorf("dashboard query: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var status, priority string
		var overdue bool
		if err := rows.Scan(&status, &priority, &overdue); err != nil {
			return out, err
		}
		out.TotalTickets++
		out.ByStatus[status]++
		out.ByPriority[priority]++
		if overdue {
			out.Overdue++
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	_ = s.q.QueryRow(ctx, `SELECT count(*) FROM tk.ticket_plan WHERE status='active'`).Scan(&out.ActivePlans)
	_ = s.q.QueryRow(ctx, `SELECT count(*) FROM tk.ticket_version WHERE status IN ('active','ready')`).Scan(&out.ActiveVersions)
	return out, nil
}

func isNoRows(err error) bool { return errors.Is(err, pgx.ErrNoRows) }
