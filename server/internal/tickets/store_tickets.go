package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

const ticketSelect = `
SELECT row_to_json(t) FROM (
    SELECT id::text AS id, ticket_number, title, description, type, priority, status, source,
           business_impact, expected_outcome, is_core, acceptance_feedback,
           COALESCE(to_char(actual_launched_at, 'YYYY-MM-DD'), '') AS actual_launched_at,
           COALESCE(to_char(expected_launched_at, 'YYYY-MM-DD'), '') AS expected_launched_at,
           assignee_type,
           COALESCE(assignee_member_id::text, '') AS assignee_member_id,
           COALESCE(assignee_agent_id::text, '') AS assignee_agent_id,
           COALESCE(assignee_external_workspace_slug, '') AS assignee_external_workspace_slug,
           COALESCE(assignee_external_id::text, '') AS assignee_external_id,
           assignee_name,
           COALESCE(agent_id::text, '') AS agent_id,
           COALESCE(agent_name, '') AS agent_name,
           COALESCE(reporter_member_id::text, '') AS reporter_member_id,
           reporter_name, COALESCE(reporter_email, '') AS reporter_email,
           COALESCE(to_char(due_date, 'YYYY-MM-DD'), '') AS due_date,
           estimated_points,
           COALESCE(related_ticket_id::text, '') AS related_ticket_id,
           created_by_member_id::text AS created_by_member_id,
           updated_by_member_id::text AS updated_by_member_id,
           revision,
           project_id,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
           COALESCE(to_char(archived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS archived_at,
           CASE
               WHEN project_id IS NOT NULL THEN (
                   SELECT json_agg(pid ORDER BY ord, pid)
                   FROM (
                       SELECT tk.ticket.project_id::text AS pid, 0 AS ord
                       UNION ALL
                       SELECT DISTINCT tt.ticket_project_id::text AS pid, 1 AS ord
                       FROM tk.ticket_task tt
                       WHERE tt.ticket_id = tk.ticket.id AND tt.ticket_project_id <> tk.ticket.project_id
                   ) pids
               )
               ELSE COALESCE((
                   SELECT json_agg(DISTINCT tt.ticket_project_id::text)
                   FROM tk.ticket_task tt WHERE tt.ticket_id = tk.ticket.id
               ), '[]'::json)
           END AS project_ids
    FROM tk.ticket
) t`

const taskSelect = `
SELECT row_to_json(t) FROM (
    SELECT id::text AS id, ticket_id::text AS ticket_id, ticket_project_id::text AS ticket_project_id,
           workspace_id::text AS workspace_id, workspace_slug, workspace_name,
           issue_id::text AS issue_id, issue_identifier,
           COALESCE(project_id::text, '') AS project_id, title, COALESCE(description, '') AS description,
           status, COALESCE(status_category, '') AS status_category, status_name, priority,
           COALESCE(assignee_type, '') AS assignee_type, COALESCE(assignee_id::text, '') AS assignee_id,
           assignee_name, COALESCE(to_char(due_date, 'YYYY-MM-DD'), '') AS due_date,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
           COALESCE(run_status, '') AS run_status, COALESCE(pull_request_number, 0) AS pull_request_number,
           COALESCE(pull_request_state, '') AS pull_request_state, COALESCE(ci_status, '') AS ci_status,
           sync_status,
           COALESCE(to_char(last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS last_synced_at,
           linked_by_member_id::text AS linked_by_member_id,
           to_char(linked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS linked_at
    FROM tk.ticket_task
) t`

func (s *Store) LookupIssueSnapshot(ctx context.Context, workspaceID, issueID string) (IssueSnapshot, error) {
	var snap IssueSnapshot
	err := s.rowJSON(ctx, &snap, `SELECT row_to_json(t) FROM (
		SELECT i.id::text AS id, i.workspace_id::text AS workspace_id,
		       w.slug AS workspace_slug, w.name AS workspace_name,
		       COALESCE(w.issue_prefix || '-' || i.number::text, '') AS identifier,
		       COALESCE(i.project_id::text, '') AS project_id,
		       i.title, COALESCE(i.description, '') AS description, i.status,
		       CASE
		         WHEN s.category IN ('unstarted','started','done','closed') THEN s.category
		         WHEN s.category IN ('backlog','todo') THEN 'unstarted'
		         WHEN s.category IN ('in_progress','in_review','blocked') THEN 'started'
		         WHEN s.category = 'done' THEN 'done'
		         WHEN s.category = 'cancelled' THEN 'closed'
		         ELSE 'unstarted'
		       END AS status_category,
		       CASE WHEN s.is_system IS TRUE THEN '' ELSE COALESCE(s.name, '') END AS status_name,
		       i.priority, COALESCE(i.assignee_type, '') AS assignee_type,
		       COALESCE(i.assignee_id::text, '') AS assignee_id,
		       COALESCE(CASE WHEN i.assignee_type = 'member' THEN u.name ELSE a.name END, '') AS assignee_name,
		       COALESCE(to_char(i.due_date, 'YYYY-MM-DD'), '') AS due_date,
		       to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(i.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM public.issue i
		JOIN public.workspace w ON w.id = i.workspace_id
		LEFT JOIN public.issue_status s ON s.workspace_id = i.workspace_id AND s.key = i.status
		LEFT JOIN public."user" u ON u.id = i.assignee_id
		LEFT JOIN public.agent a ON a.id = i.assignee_id
		WHERE i.id = $2::uuid AND i.workspace_id = $1::uuid
	) t`, workspaceID, issueID)
	return snap, err
}

type TicketFilters struct {
	Status    string
	Priority  string
	Source    string
	ProjectID string
	Query     string
	Scope     string
	Archived  string
	Limit     int
	Offset    int
	Sort      string
	Dir       string
}

func appendArg(args *[]any, v any) string {
	*args = append(*args, v)
	return fmt.Sprintf("$%d", len(*args))
}

func ticketScopeCondition(member Member, args *[]any) string {
	switch RoleDataScope[member.Role] {
	case "all_projects":
		return "TRUE"
	case "assigned_projects":
		p := appendArg(args, member.ID)
		return fmt.Sprintf(`(
			t.project_id IN (SELECT smp.project_id FROM tk.ticket_member_project smp WHERE smp.member_id = %s::uuid)
			OR EXISTS (
				SELECT 1 FROM tk.ticket_task st
				JOIN tk.ticket_member_project smp ON smp.project_id = st.ticket_project_id AND smp.member_id = %s::uuid
				WHERE st.ticket_id::text = t.id::text))`, p, p)
	case "own_tickets":
		p := appendArg(args, member.ID)
		return fmt.Sprintf("t.reporter_member_id::text = %s", p)
	case "team_tickets":
		p := appendArg(args, member.ID)
		return fmt.Sprintf(`(t.reporter_member_id::text = %s OR t.reporter_member_id::text IN (
			SELECT tm.id::text FROM tk.ticket_member tm WHERE tm.manager_member_id = %s::uuid AND tm.role = 'business'))`, p, p)
	default:
		return "FALSE"
	}
}

func (s *Store) ListTickets(ctx context.Context, member Member, f TicketFilters) ([]Ticket, int64, error) {
	args := make([]any, 0, 8)
	conds := []string{ticketScopeCondition(member, &args)}
	switch strings.ToLower(strings.TrimSpace(f.Archived)) {
	case "all":
	case "only", "archived":
		conds = append(conds, "t.archived_at IS NOT NULL")
	default:
		conds = append(conds, "t.archived_at IS NULL")
	}
	if f.Status != "" {
		conds = append(conds, "t.status = "+appendArg(&args, f.Status))
	}
	if f.Priority != "" {
		conds = append(conds, "t.priority = "+appendArg(&args, f.Priority))
	}
	if f.Source != "" {
		conds = append(conds, "t.source = "+appendArg(&args, f.Source))
	}
	if f.ProjectID != "" {
		p := appendArg(&args, f.ProjectID)
		conds = append(conds, fmt.Sprintf(`(t.project_id = %s::uuid OR EXISTS (SELECT 1 FROM tk.ticket_task pt WHERE pt.ticket_id::text = t.id AND pt.ticket_project_id = %s::uuid))`, p, p))
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		p := appendArg(&args, "%"+strings.ToLower(q)+"%")
		conds = append(conds, fmt.Sprintf("(lower(t.title) LIKE %s OR lower(t.ticket_number) LIKE %s)", p, p))
	}
	switch f.Scope {
	case "mine":
		conds = append(conds, "t.assignee_member_id = "+appendArg(&args, member.ID))
	case "submitted":
		conds = append(conds, "t.reporter_member_id = "+appendArg(&args, member.ID))
	}
	where := " WHERE " + strings.Join(conds, " AND ")

	var total int64
	countQuery := "SELECT count(*) FROM (" + strings.Replace(ticketSelect, "SELECT row_to_json(t) FROM (", "SELECT * FROM (", 1) + ") t" + where
	if err := s.q.QueryRow(ctx, countQuery, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	sortExpr := "t.updated_at"
	switch f.Sort {
	case "created_at":
		sortExpr = "t.created_at"
	case "priority":
		sortExpr = "CASE t.priority WHEN 'p0' THEN 0 WHEN 'p1' THEN 1 WHEN 'p2' THEN 2 ELSE 3 END"
	case "ticket_number":
		sortExpr = "t.ticket_number"
	case "status":
		sortExpr = "t.status"
	}
	dir := "DESC"
	if strings.EqualFold(f.Dir, "asc") {
		dir = "ASC"
	}
	limit := f.Limit
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	offset := f.Offset
	if offset < 0 {
		offset = 0
	}
	args = append(args, limit, offset)
	query := fmt.Sprintf("%s%s ORDER BY %s %s, t.id %s LIMIT $%d OFFSET $%d", ticketSelect, where, sortExpr, dir, dir, len(args)-1, len(args))
	var out []Ticket
	err := s.listJSON(ctx, &out, query, args...)
	return out, total, err
}

func (s *Store) SetTicketArchived(ctx context.Context, id string, archived bool) (Ticket, error) {
	tag, err := s.q.Exec(ctx, `UPDATE tk.ticket
		SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END,
		    updated_at = now(),
		    revision = revision + 1
		WHERE id = $1::uuid`, id, archived)
	if err != nil {
		return Ticket{}, err
	}
	if tag.RowsAffected() == 0 {
		return Ticket{}, pgx.ErrNoRows
	}
	return s.GetTicketByID(ctx, id)
}

func (s *Store) GetTicketByID(ctx context.Context, id string) (Ticket, error) {
	var t Ticket
	err := s.rowJSON(ctx, &t, whereID(ticketSelect, "t.id"), id)
	return t, err
}

func (s *Store) GetTicketByNumber(ctx context.Context, number string) (Ticket, error) {
	var t Ticket
	err := s.rowJSON(ctx, &t, whereID(ticketSelect, "t.ticket_number"), strings.ToUpper(strings.TrimSpace(number)))
	return t, err
}

func (s *Store) LockTicket(ctx context.Context, id string) error {
	var got string
	return s.q.QueryRow(ctx, `SELECT id::text FROM tk.ticket WHERE id = $1::uuid FOR UPDATE`, id).Scan(&got)
}

type TicketWrite struct {
	ProjectID                     string
	Title                         string
	Description                   string
	Type                          string
	Priority                      string
	Source                        string
	BusinessImpact                string
	ExpectedOutcome               string
	IsCore                        bool
	AcceptanceFeedback            string
	ActualLaunchedAt              string
	ExpectedLaunchedAt            string
	AssigneeType                  string
	AssigneeMemberID              string
	AssigneeAgentID               string
	AssigneeExternalWorkspaceSlug string
	AssigneeExternalID            string
	AssigneeName                  string
	AgentID                       string
	AgentName                     string
	ReporterMemberID              string
	ReporterName                  string
	ReporterEmail                 string
	DueDate                       string
	EstimatedPoints               int
	RelatedTicketID               string
	Status                        string
	UpdatedByMemberID             string
}

func (s *Store) NextTicketNumber(ctx context.Context) (string, error) {
	var number string
	err := s.q.QueryRow(ctx, `SELECT 'TKT-' || nextval('tk.ticket_number_seq')::text`).Scan(&number)
	return number, err
}

func (s *Store) CreateTicket(ctx context.Context, number string, w TicketWrite, createdByMemberID string) (Ticket, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket (
		ticket_number, title, description, type, priority, status, source,
		business_impact, expected_outcome, is_core, acceptance_feedback, actual_launched_at, expected_launched_at,
		assignee_type, assignee_member_id, assignee_agent_id, assignee_external_workspace_slug, assignee_external_id, assignee_name,
		agent_id, agent_name,
		reporter_member_id, reporter_name, reporter_email, due_date, estimated_points, related_ticket_id,
		created_by_member_id, updated_by_member_id, project_id
	) VALUES (
		$1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, $10, NULLIF($11, '')::date, NULLIF($12, '')::date,
		$13, NULLIF($14, '')::uuid, NULLIF($15, '')::uuid, NULLIF($16, ''), NULLIF($17, '')::uuid, $18,
		NULLIF($19, '')::uuid, $20,
		NULLIF($21, '')::uuid, $22, NULLIF($23, ''), NULLIF($24, '')::date, $25, NULLIF($26, '')::uuid,
		$27::uuid, $28::uuid, NULLIF($29, '')::uuid
	) RETURNING id::text`,
		number, w.Title, w.Description, w.Type, w.Priority, w.Source,
		w.BusinessImpact, w.ExpectedOutcome, w.IsCore, w.AcceptanceFeedback, w.ActualLaunchedAt, w.ExpectedLaunchedAt,
		w.AssigneeType, w.AssigneeMemberID, w.AssigneeAgentID, w.AssigneeExternalWorkspaceSlug, w.AssigneeExternalID, w.AssigneeName,
		w.AgentID, w.AgentName,
		w.ReporterMemberID, w.ReporterName, w.ReporterEmail, w.DueDate, w.EstimatedPoints, w.RelatedTicketID,
		createdByMemberID, createdByMemberID, w.ProjectID).Scan(&id)
	if err != nil {
		return Ticket{}, err
	}
	return s.GetTicketByID(ctx, id)
}

func (s *Store) UpdateTicket(ctx context.Context, id string, w TicketWrite, expectedRevision int64) (Ticket, error) {
	var outID string
	query := `UPDATE tk.ticket SET
		title = $2, description = $3, type = $4, priority = $5, source = $6,
		business_impact = $7, expected_outcome = $8, is_core = $9,
		acceptance_feedback = $10, actual_launched_at = NULLIF($11, '')::date,
		expected_launched_at = NULLIF($12, '')::date,
		assignee_type = $13, assignee_member_id = NULLIF($14, '')::uuid,
		assignee_agent_id = NULLIF($15, '')::uuid,
		assignee_external_workspace_slug = NULLIF($16, ''), assignee_external_id = NULLIF($17, '')::uuid,
		assignee_name = $18, agent_id = NULLIF($19, '')::uuid, agent_name = $20,
		reporter_member_id = NULLIF($21, '')::uuid,
		reporter_name = $22, reporter_email = NULLIF($23, ''), due_date = NULLIF($24, '')::date,
		estimated_points = $25, related_ticket_id = NULLIF($26, '')::uuid,
		updated_by_member_id = $27::uuid, project_id = NULLIF($28, '')::uuid,
		revision = revision + 1, updated_at = now()
		WHERE id = $1::uuid`
	args := []any{id, w.Title, w.Description, w.Type, w.Priority, w.Source, w.BusinessImpact,
		w.ExpectedOutcome, w.IsCore, w.AcceptanceFeedback, w.ActualLaunchedAt, w.ExpectedLaunchedAt, w.AssigneeType,
		w.AssigneeMemberID, w.AssigneeAgentID, w.AssigneeExternalWorkspaceSlug, w.AssigneeExternalID, w.AssigneeName,
		w.AgentID, w.AgentName,
		w.ReporterMemberID, w.ReporterName, w.ReporterEmail, w.DueDate, w.EstimatedPoints,
		w.RelatedTicketID, w.UpdatedByMemberID, w.ProjectID}
	if expectedRevision > 0 {
		args = append(args, expectedRevision)
		query += fmt.Sprintf(" AND revision = $%d", len(args))
	}
	query += " RETURNING id::text"
	err := s.q.QueryRow(ctx, query, args...).Scan(&outID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Ticket{}, conflict("revision_conflict", "ticket was modified by another request")
	}
	if err != nil {
		return Ticket{}, err
	}
	return s.GetTicketByID(ctx, outID)
}

func (s *Store) TransitionTicketRow(ctx context.Context, id, status, feedback, launchedAt, updatedByMemberID string) (Ticket, error) {
	var outID string
	err := s.q.QueryRow(ctx, `UPDATE tk.ticket SET
		status = $2,
		acceptance_feedback = CASE WHEN btrim($3) <> '' THEN $3 ELSE acceptance_feedback END,
		actual_launched_at = CASE WHEN $2 = 'launched' THEN NULLIF($4, '')::date ELSE actual_launched_at END,
		updated_by_member_id = $5::uuid, revision = revision + 1, updated_at = now()
		WHERE id = $1::uuid RETURNING id::text`,
		id, status, feedback, launchedAt, updatedByMemberID).Scan(&outID)
	if err != nil {
		return Ticket{}, err
	}
	return s.GetTicketByID(ctx, outID)
}

func (s *Store) InsertTicketActivity(ctx context.Context, ticketID, actorType, actorUserID, actorMemberID, actorName, action string, payload any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	_, err = s.q.Exec(ctx, `INSERT INTO tk.ticket_activity
		(ticket_id, actor_type, actor_user_id, actor_member_id, actor_name, action, payload)
		VALUES ($1::uuid, $2, NULLIF($3, '')::uuid, NULLIF($4, '')::uuid, $5, $6, $7::jsonb)`,
		ticketID, actorType, actorUserID, actorMemberID, actorName, action, string(raw))
	return err
}

func (s *Store) ListMessages(ctx context.Context, ticketID string, limit int) ([]Message, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var out []Message
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT tm.id::text AS id, tm.ticket_id::text AS ticket_id, COALESCE(tm.parent_id::text, '') AS parent_id,
		       tm.author_type, COALESCE(tm.author_member_id::text, '') AS author_member_id,
		       COALESCE(tm.author_agent_id::text, '') AS author_agent_id, tm.author_name,
		       COALESCE(tm.author_email, '') AS author_email,
		       COALESCE(a.avatar_url, u.avatar_url, '') AS author_avatar_url,
		       tm.body, tm.pinned, tm.resolved, tm.status, tm.error,
		       COALESCE(to_char(tm.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS edited_at,
		       COALESCE(to_char(tm.deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS deleted_at,
		       to_char(tm.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(tm.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_message tm
		LEFT JOIN agent a ON a.id = tm.author_agent_id
		LEFT JOIN tk.ticket_member mem ON mem.id = tm.author_member_id
		LEFT JOIN public."user" u ON u.id = mem.user_id
		WHERE tm.ticket_id = $1::uuid AND tm.deleted_at IS NULL
		ORDER BY tm.seq ASC, tm.id ASC LIMIT $2
	) t`, ticketID, limit)
	return out, err
}

func (s *Store) ListActivities(ctx context.Context, ticketID string, limit int) ([]Activity, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var out []Activity
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, ticket_id::text AS ticket_id, actor_type,
		       COALESCE(actor_user_id::text, '') AS actor_user_id,
		       COALESCE(actor_member_id::text, '') AS actor_member_id,
		       actor_name, action, payload,
		       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
		FROM tk.ticket_activity WHERE ticket_id = $1::uuid
		ORDER BY created_at DESC, id DESC LIMIT $2
	) t`, ticketID, limit)
	return out, err
}

func (s *Store) AddSubscriber(ctx context.Context, ticketID, memberID string) error {
	_, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_subscriber (ticket_id, member_id)
		VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING`, ticketID, memberID)
	return err
}

func (s *Store) RemoveSubscriber(ctx context.Context, ticketID, memberID string) error {
	_, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_subscriber
		WHERE ticket_id = $1::uuid AND member_id = $2::uuid`, ticketID, memberID)
	return err
}

func (s *Store) ListSubscribers(ctx context.Context, ticketID string) ([]TicketSubscriber, error) {
	var out []TicketSubscriber
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT s.member_id::text AS member_id,
		       COALESCE(u.name, '') AS name,
		       COALESCE(u.email, '') AS email,
		       COALESCE(u.avatar_url, '') AS avatar_url
		FROM tk.ticket_subscriber s
		JOIN tk.ticket_member m ON m.id = s.member_id
		LEFT JOIN public."user" u ON u.id = m.user_id
		WHERE s.ticket_id = $1::uuid
		ORDER BY s.created_at ASC, s.member_id ASC
	) t`, ticketID)
	return out, err
}

func (s *Store) GetMessage(ctx context.Context, id string) (Message, error) {
	var m Message
	err := s.rowJSON(ctx, &m, `SELECT row_to_json(t) FROM (
		SELECT tm.id::text AS id, tm.ticket_id::text AS ticket_id, COALESCE(tm.parent_id::text, '') AS parent_id,
		       tm.author_type, COALESCE(tm.author_member_id::text, '') AS author_member_id,
		       COALESCE(tm.author_agent_id::text, '') AS author_agent_id, tm.author_name,
		       COALESCE(tm.author_email, '') AS author_email,
		       COALESCE(a.avatar_url, u.avatar_url, '') AS author_avatar_url,
		       tm.body, tm.pinned, tm.resolved, tm.status, tm.error,
		       COALESCE(to_char(tm.edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS edited_at,
		       COALESCE(to_char(tm.deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS deleted_at,
		       to_char(tm.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(tm.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_message tm
		LEFT JOIN agent a ON a.id = tm.author_agent_id
		LEFT JOIN tk.ticket_member mem ON mem.id = tm.author_member_id
		LEFT JOIN public."user" u ON u.id = mem.user_id
	 ) t WHERE t.id = $1`, id)
	return m, err
}

func (s *Store) CreateMessage(ctx context.Context, ticketID, parentID, authorMemberID, authorName, authorEmail, body string) (Message, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_message
		(ticket_id, parent_id, author_type, author_member_id, author_name, author_email, body)
		VALUES ($1::uuid, NULLIF($2, '')::uuid, 'member', NULLIF($3, '')::uuid, $4, NULLIF($5, ''), $6)
		RETURNING id::text`, ticketID, parentID, authorMemberID, authorName, authorEmail, body).Scan(&id)
	if err != nil {
		return Message{}, err
	}
	return s.GetMessage(ctx, id)
}

// CreateAgentMessage inserts an agent-authored reply in the ticket comment
// thread. The body may be empty while the reply is still pending.
func (s *Store) CreateAgentMessage(ctx context.Context, ticketID, parentID, authorAgentID, authorName, body, status, errMsg string) (Message, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_message
		(ticket_id, parent_id, author_type, author_agent_id, author_name, body, status, error)
		VALUES ($1::uuid, NULLIF($2, '')::uuid, 'agent', NULLIF($3, '')::uuid, $4, $5, $6, $7)
		RETURNING id::text`, ticketID, parentID, authorAgentID, authorName, body, status, errMsg).Scan(&id)
	if err != nil {
		return Message{}, err
	}
	return s.GetMessage(ctx, id)
}

func (s *Store) FinishAgentMessage(ctx context.Context, id, body, status, errMsg string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_message
		SET body = $2, status = $3, error = $4, updated_at = now()
		WHERE id = $1::uuid`, id, body, status, errMsg)
	return err
}

// UpdateAgentMessageBody persists partial streamed text into a pending agent
// comment. Terminal replies are never overwritten by late deltas.
func (s *Store) UpdateAgentMessageBody(ctx context.Context, id, body string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_message
		SET body = $2, updated_at = now()
		WHERE id = $1::uuid AND status = 'pending'`, id, body)
	return err
}

type MessageUpdate struct {
	Body     *string
	Pinned   *bool
	Resolved *bool
}

func (s *Store) UpdateMessage(ctx context.Context, id string, in MessageUpdate) (Message, error) {
	var body, pinned, resolved any
	if in.Body != nil {
		body = *in.Body
	}
	if in.Pinned != nil {
		pinned = *in.Pinned
	}
	if in.Resolved != nil {
		resolved = *in.Resolved
	}
	tag, err := s.q.Exec(ctx, `UPDATE tk.ticket_message SET
		body = COALESCE($2::text, body),
		pinned = COALESCE($3::boolean, pinned),
		resolved = COALESCE($4::boolean, resolved),
		edited_at = CASE WHEN $2::text IS NOT NULL THEN now() ELSE edited_at END,
		updated_at = now()
		WHERE id = $1::uuid AND deleted_at IS NULL`, id, body, pinned, resolved)
	if err != nil {
		return Message{}, err
	}
	if tag.RowsAffected() == 0 {
		return Message{}, notFound("message_not_found", "message not found")
	}
	return s.GetMessage(ctx, id)
}

func (s *Store) AddMessageReaction(ctx context.Context, messageID, memberID, emoji string) error {
	_, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_message_reaction (message_id, member_id, emoji)
		VALUES ($1::uuid, $2::uuid, $3) ON CONFLICT DO NOTHING`, messageID, memberID, emoji)
	return err
}

func (s *Store) RemoveMessageReaction(ctx context.Context, messageID, memberID, emoji string) error {
	_, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_message_reaction
		WHERE message_id = $1::uuid AND member_id = $2::uuid AND emoji = $3`, messageID, memberID, emoji)
	return err
}

type messageReactionRow struct {
	MessageID string `json:"message_id"`
	Emoji     string `json:"emoji"`
	Count     int    `json:"count"`
	Reacted   bool   `json:"reacted"`
}

func (s *Store) ListMessageReactions(ctx context.Context, messageID, memberID string) ([]MessageReaction, error) {
	var rows []messageReactionRow
	err := s.listJSON(ctx, &rows, `SELECT row_to_json(t) FROM (
		SELECT r.emoji,
		       count(*)::int AS count,
		       COALESCE(bool_or(r.member_id = $2::uuid), false) AS reacted
		FROM tk.ticket_message_reaction r
		WHERE r.message_id = $1::uuid
		GROUP BY r.emoji
		ORDER BY min(r.created_at) ASC, r.emoji ASC
	) t`, messageID, memberID)
	if err != nil {
		return nil, err
	}
	out := make([]MessageReaction, 0, len(rows))
	for _, row := range rows {
		out = append(out, MessageReaction{Emoji: row.Emoji, Count: row.Count, Reacted: row.Reacted})
	}
	return out, nil
}

func (s *Store) ListMessageReactionsByTicket(ctx context.Context, ticketID, memberID string) (map[string][]MessageReaction, error) {
	var rows []messageReactionRow
	err := s.listJSON(ctx, &rows, `SELECT row_to_json(t) FROM (
		SELECT r.message_id::text AS message_id, r.emoji,
		       count(*)::int AS count,
		       COALESCE(bool_or(r.member_id = $2::uuid), false) AS reacted
		FROM tk.ticket_message_reaction r
		JOIN tk.ticket_message m ON m.id = r.message_id
		WHERE m.ticket_id = $1::uuid AND m.deleted_at IS NULL
		GROUP BY r.message_id, r.emoji
		ORDER BY min(r.created_at) ASC, r.emoji ASC
	) t`, ticketID, memberID)
	if err != nil {
		return nil, err
	}
	out := map[string][]MessageReaction{}
	for _, row := range rows {
		out[row.MessageID] = append(out[row.MessageID], MessageReaction{
			Emoji: row.Emoji, Count: row.Count, Reacted: row.Reacted,
		})
	}
	return out, nil
}

func (s *Store) DeleteMessage(ctx context.Context, id string) error {
	tag, err := s.q.Exec(ctx, `UPDATE tk.ticket_message SET deleted_at = now(), updated_at = now()
		WHERE id = $1::uuid AND deleted_at IS NULL`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("message_not_found", "message not found")
	}
	return nil
}

func (s *Store) ListTasks(ctx context.Context, ticketID string) ([]Task, error) {
	var out []Task
	err := s.listJSON(ctx, &out, taskSelect+" WHERE t.ticket_id = $1 ORDER BY linked_at ASC, id ASC", ticketID)
	return out, err
}

func (s *Store) GetTaskByRef(ctx context.Context, ref string) (Task, error) {
	ref = strings.TrimSpace(ref)
	var out []Task
	err := s.listJSON(ctx, &out, taskSelect+` WHERE t.id::text = $1 OR lower(t.issue_identifier) = lower($1) OR t.issue_id::text = $1 ORDER BY linked_at DESC, id DESC LIMIT 1`, ref)
	if err != nil {
		return Task{}, err
	}
	if len(out) == 0 {
		return Task{}, pgx.ErrNoRows
	}
	return out[0], nil
}

func (s *Store) GetTask(ctx context.Context, id string) (Task, error) {
	var t Task
	err := s.rowJSON(ctx, &t, whereID(taskSelect, "t.id"), id)
	return t, err
}

func (s *Store) CreateTask(ctx context.Context, ticketID, projectID, linkedByMemberID string, snap IssueSnapshot) (Task, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_task (
		ticket_id, ticket_project_id, workspace_id, workspace_slug, workspace_name,
		issue_id, issue_identifier, project_id, title, description, status, status_category,
		status_name, priority, assignee_type, assignee_id, assignee_name, due_date,
		created_at, updated_at, sync_status, last_synced_at, linked_by_member_id
	) VALUES (
		$1::uuid, $2::uuid, $3::uuid, $4, $5,
		$6::uuid, $7, NULLIF($8, '')::uuid, $9, NULLIF($10, ''), $11, NULLIF($12, ''),
		$13, $14, NULLIF($15, ''), NULLIF($16, '')::uuid, $17, NULLIF($18, '')::date,
		COALESCE(NULLIF($19, '')::timestamptz, now()),
		COALESCE(NULLIF($20, '')::timestamptz, now()),
		'synced', now(), $21::uuid
	) RETURNING id::text`,
		ticketID, projectID, snap.WorkspaceID, snap.WorkspaceSlug, snap.WorkspaceName,
		snap.ID, snap.Identifier, snap.ProjectID, snap.Title, snap.Description, snap.Status, snap.StatusCode,
		snap.StatusName, snap.Priority, snap.AssigneeType, snap.AssigneeID, snap.AssigneeName, snap.DueDate,
		snap.CreatedAt, snap.UpdatedAt, linkedByMemberID).Scan(&id)
	if err != nil {
		return Task{}, err
	}
	return s.GetTask(ctx, id)
}

func (s *Store) DeleteTask(ctx context.Context, id string) (Task, error) {
	task, err := s.GetTask(ctx, id)
	if err != nil {
		return Task{}, err
	}
	tag, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_task WHERE id = $1::uuid`, id)
	if err != nil {
		return Task{}, err
	}
	if tag.RowsAffected() == 0 {
		return Task{}, notFound("task_not_found", "task not found")
	}
	return task, nil
}

func (s *Store) MemberReportsToBusinessManager(ctx context.Context, reporterMemberID, managerMemberID string) (bool, error) {
	var ok bool
	err := s.q.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM tk.ticket_member
		WHERE id = $1::uuid AND manager_member_id = $2::uuid AND role = 'business'
	)`, reporterMemberID, managerMemberID).Scan(&ok)
	return ok, err
}

func (s *Store) GetTaskByIssue(ctx context.Context, workspaceID, issueID string) (Task, error) {
	var t Task
	err := s.rowJSON(ctx, &t, taskSelect+` WHERE t.workspace_id = $1 AND t.issue_id = $2`, workspaceID, issueID)
	return t, err
}

func (s *Store) UpdateTaskSnapshot(ctx context.Context, workspaceID, issueID string, snap IssueSnapshot) (Task, error) {
	tag, err := s.q.Exec(ctx, `UPDATE tk.ticket_task SET
		title=$3, description=NULLIF($4,''), status=$5, status_category=NULLIF($6,''), status_name=$7,
		priority=$8, assignee_type=NULLIF($9,''), assignee_id=NULLIF($10,'')::uuid, assignee_name=$11,
		project_id=NULLIF($12,'')::uuid, due_date=NULLIF($13,'')::date,
		created_at=COALESCE(NULLIF($14,'')::timestamptz, created_at),
		updated_at=COALESCE(NULLIF($15,'')::timestamptz, updated_at),
		last_synced_at=now(), sync_status='synced'
		WHERE workspace_id=$1::uuid AND issue_id=$2::uuid`,
		workspaceID, issueID, snap.Title, snap.Description, snap.Status, snap.StatusCode, snap.StatusName,
		snap.Priority, snap.AssigneeType, snap.AssigneeID, snap.AssigneeName, snap.ProjectID, snap.DueDate,
		snap.CreatedAt, snap.UpdatedAt)
	if err != nil {
		return Task{}, err
	}
	if tag.RowsAffected() == 0 {
		return Task{}, pgx.ErrNoRows
	}
	return s.GetTaskByIssue(ctx, workspaceID, issueID)
}

func (s *Store) MarkTaskIssueDeleted(ctx context.Context, workspaceID, issueID string) (Task, error) {
	tag, err := s.q.Exec(ctx, `UPDATE tk.ticket_task SET sync_status='failed', last_synced_at=now()
		WHERE workspace_id=$1::uuid AND issue_id=$2::uuid`, workspaceID, issueID)
	if err != nil {
		return Task{}, err
	}
	if tag.RowsAffected() == 0 {
		return Task{}, pgx.ErrNoRows
	}
	return s.GetTaskByIssue(ctx, workspaceID, issueID)
}

func (s *Store) ListStaleTasks(ctx context.Context, cutoff string, limit int) ([]Task, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	var out []Task
	err := s.listJSON(ctx, &out, taskSelect+` WHERE NULLIF(t.last_synced_at, '') IS NULL OR t.last_synced_at::timestamptz < $1::timestamptz ORDER BY NULLIF(t.last_synced_at, '') NULLS FIRST LIMIT $2`, cutoff, limit)
	return out, err
}

type IdempotencyRecord struct {
	Key            string          `json:"key"`
	UserID         string          `json:"user_id"`
	Endpoint       string          `json:"endpoint"`
	RequestHash    string          `json:"request_hash"`
	ResourceType   string          `json:"resource_type"`
	ResourceID     string          `json:"resource_id"`
	ResponseStatus int             `json:"response_status"`
	ResponseBody   json.RawMessage `json:"response_body"`
}

func (s *Store) GetIdempotency(ctx context.Context, userID, key string) (IdempotencyRecord, error) {
	var rec IdempotencyRecord
	err := s.rowJSON(ctx, &rec, `SELECT row_to_json(t) FROM (
		SELECT key, user_id::text AS user_id, endpoint, request_hash, resource_type,
		       COALESCE(resource_id::text,'') AS resource_id, COALESCE(response_status,0) AS response_status,
		       response_body
		FROM tk.ticket_idempotency WHERE user_id=$1::uuid AND key=$2
	) t`, userID, key)
	return rec, err
}

func (s *Store) SaveIdempotency(ctx context.Context, userID, key, endpoint, hash, resourceType, resourceID string, status int, responseBody any) error {
	raw, err := json.Marshal(responseBody)
	if err != nil {
		return err
	}
	_, err = s.q.Exec(ctx, `INSERT INTO tk.ticket_idempotency
		(key, user_id, endpoint, request_hash, resource_type, resource_id, response_status, response_body, expires_at)
		VALUES ($2, $1::uuid, $3, $4, $5, NULLIF($6,'')::uuid, $7, $8::jsonb, now() + interval '24 hours')
		ON CONFLICT (user_id, key) DO UPDATE SET
			endpoint=EXCLUDED.endpoint, request_hash=EXCLUDED.request_hash, resource_type=EXCLUDED.resource_type,
			resource_id=EXCLUDED.resource_id, response_status=EXCLUDED.response_status,
			response_body=EXCLUDED.response_body, expires_at=EXCLUDED.expires_at`,
		userID, key, endpoint, hash, resourceType, resourceID, status, string(raw))
	return err
}

func (s *Store) GetTicketSummary(ctx context.Context, member Member) (TicketSummary, error) {
	args := make([]any, 0, 3)
	cond := ticketScopeCondition(member, &args) + " AND t.archived_at IS NULL"
	memberParam := appendArg(&args, member.ID)
	query := fmt.Sprintf(`WITH visible AS (
		SELECT t.id,
		       COALESCE(
		           t.project_id::text,
		           (SELECT tt.ticket_project_id::text FROM tk.ticket_task tt
		            WHERE tt.ticket_id = t.id ORDER BY tt.created_at ASC LIMIT 1)
		       ) AS project_id
		FROM tk.ticket t
		WHERE %s
	), project_counts AS (
		SELECT project_id, count(*)::bigint AS cnt
		FROM visible
		WHERE project_id IS NOT NULL
		GROUP BY project_id
	)
	SELECT
		(SELECT count(*)::bigint FROM visible) AS total,
		(SELECT count(*)::bigint FROM visible WHERE project_id IS NULL) AS no_project,
		COALESCE((SELECT json_object_agg(project_id, cnt) FROM project_counts), '{}'::json) AS projects,
		(SELECT count(*)::bigint FROM tk.survey_followups WHERE status = 'sent') AS survey_count,
		(SELECT count(*)::bigint FROM tk.ticket t WHERE t.assignee_member_id = %s::uuid AND t.archived_at IS NULL) AS assigned_count,
		(SELECT count(*)::bigint FROM tk.ticket t WHERE t.reporter_member_id = %s::uuid AND t.archived_at IS NULL) AS submitted_count`,
		cond, memberParam, memberParam)
	var summary TicketSummary
	var projectsRaw []byte
	if err := s.q.QueryRow(ctx, query, args...).Scan(&summary.Total, &summary.NoProject, &projectsRaw, &summary.SurveyCount, &summary.AssignedCount, &summary.SubmittedCount); err != nil {
		return TicketSummary{}, err
	}
	summary.Projects = map[string]int64{}
	if len(projectsRaw) > 0 {
		_ = json.Unmarshal(projectsRaw, &summary.Projects)
	}
	if summary.Projects == nil {
		summary.Projects = map[string]int64{}
	}
	return summary, nil
}
