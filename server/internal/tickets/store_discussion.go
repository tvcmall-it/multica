package tickets

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

type DiscussionMessage struct {
	ID              string `json:"id"`
	TicketID        string `json:"ticket_id"`
	AuthorType      string `json:"author_type"`
	AuthorMemberID  string `json:"author_member_id,omitempty"`
	AuthorAgentID   string `json:"author_agent_id,omitempty"`
	AuthorAvatarURL string `json:"author_avatar_url,omitempty"`
	AuthorName      string `json:"author_name"`
	Body            string `json:"body"`
	Status          string `json:"status"`
	Error           string `json:"error,omitempty"`
	CreatedAt       string `json:"created_at"`
	UpdatedAt       string `json:"updated_at"`
}

type TicketAgentSession struct {
	TicketID      string `json:"ticket_id"`
	AgentID       string `json:"agent_id"`
	WorkspaceID   string `json:"workspace_id"`
	ActorUserID   string `json:"actor_user_id"`
	ChatSessionID string `json:"chat_session_id"`
}

type TicketAgentRun struct {
	ID               string `json:"id"`
	TicketID         string `json:"ticket_id"`
	AgentID          string `json:"agent_id"`
	WorkspaceID      string `json:"workspace_id"`
	ActorUserID      string `json:"actor_user_id"`
	ChatSessionID    string `json:"chat_session_id"`
	ChatTaskID       string `json:"chat_task_id,omitempty"`
	TriggerMessageID string `json:"trigger_message_id,omitempty"`
	ReplyMessageID   string `json:"reply_message_id,omitempty"`
	Target           string `json:"target,omitempty"`
	Status           string `json:"status"`
	Error            string `json:"error,omitempty"`
	CreatedAt        string `json:"created_at"`
	UpdatedAt        string `json:"updated_at"`
}

func (s *Store) CreateDiscussionMessage(ctx context.Context, ticketID, authorType, authorMemberID, authorAgentID, authorName, body, status, errMsg string) (string, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_discussion_message
		(ticket_id, author_type, author_member_id, author_agent_id, author_name, body, status, error)
		VALUES ($1::uuid, $2, NULLIF($3, '')::uuid, NULLIF($4, '')::uuid, $5, $6, $7, $8)
		RETURNING id::text`,
		ticketID, authorType, authorMemberID, authorAgentID, authorName, body, status, errMsg).Scan(&id)
	return id, err
}

func (s *Store) FinishDiscussionMessage(ctx context.Context, id, body, status, errMsg string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_discussion_message
		SET body = $2, status = $3, error = $4, updated_at = now()
		WHERE id = $1::uuid`, id, body, status, errMsg)
	return err
}

// UpdateDiscussionMessageBody persists partial streamed text into a pending
// agent reply. Terminal replies are never overwritten by late deltas.
func (s *Store) UpdateDiscussionMessageBody(ctx context.Context, id, body string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_discussion_message
		SET body = $2, updated_at = now()
		WHERE id = $1::uuid AND status = 'pending'`, id, body)
	return err
}

func (s *Store) ListDiscussionMessages(ctx context.Context, ticketID string, limit int) ([]DiscussionMessage, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var out []DiscussionMessage
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT m.id::text AS id, m.ticket_id::text AS ticket_id, m.author_type,
		       COALESCE(m.author_member_id::text, '') AS author_member_id,
		       COALESCE(m.author_agent_id::text, '') AS author_agent_id,
		       COALESCE(a.avatar_url, u.avatar_url, '') AS author_avatar_url,
		       m.author_name, m.body, m.status, m.error,
		       to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(m.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_discussion_message m
		LEFT JOIN agent a ON a.id = m.author_agent_id
		LEFT JOIN tk.ticket_member tm ON tm.id = m.author_member_id
		LEFT JOIN public."user" u ON u.id = tm.user_id
		WHERE m.ticket_id = $1::uuid
		ORDER BY m.seq ASC, m.id ASC
		LIMIT $2
	) t`, ticketID, limit)
	if out == nil {
		out = []DiscussionMessage{}
	}
	return out, err
}

func (s *Store) GetTicketAgentSession(ctx context.Context, ticketID, agentID string) (TicketAgentSession, error) {
	var row TicketAgentSession
	err := s.rowJSON(ctx, &row, `SELECT row_to_json(t) FROM (
		SELECT ticket_id::text AS ticket_id, agent_id::text AS agent_id,
		       workspace_id::text AS workspace_id, actor_user_id::text AS actor_user_id,
		       chat_session_id::text AS chat_session_id
		FROM tk.ticket_agent_session
		WHERE ticket_id = $1::uuid AND agent_id = $2::uuid
	) t`, ticketID, agentID)
	return row, err
}

func (s *Store) UpsertTicketAgentSession(ctx context.Context, ticketID, agentID, workspaceID, actorUserID, chatSessionID string) error {
	_, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_agent_session
		(ticket_id, agent_id, workspace_id, actor_user_id, chat_session_id)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)
		ON CONFLICT (ticket_id, agent_id) DO UPDATE SET
			workspace_id = EXCLUDED.workspace_id,
			actor_user_id = EXCLUDED.actor_user_id,
			chat_session_id = EXCLUDED.chat_session_id,
			updated_at = now()`,
		ticketID, agentID, workspaceID, actorUserID, chatSessionID)
	return err
}

func (s *Store) CreateTicketAgentRun(ctx context.Context, ticketID, agentID, workspaceID, actorUserID, chatSessionID, triggerMessageID, replyMessageID, target string) (string, error) {
	if target == "" {
		target = "discussion"
	}
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_agent_run
		(ticket_id, agent_id, workspace_id, actor_user_id, chat_session_id, trigger_message_id, reply_message_id, target)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, NULLIF($6, '')::uuid, NULLIF($7, '')::uuid, $8)
		RETURNING id::text`,
		ticketID, agentID, workspaceID, actorUserID, chatSessionID, triggerMessageID, replyMessageID, target).Scan(&id)
	return id, err
}

func (s *Store) UpdateTicketAgentRunTask(ctx context.Context, id, chatTaskID, status string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_agent_run
		SET chat_task_id = NULLIF($2, '')::uuid, status = $3, updated_at = now()
		WHERE id = $1::uuid`, id, chatTaskID, status)
	return err
}

func (s *Store) FailTicketAgentRun(ctx context.Context, id, errMsg string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_agent_run
		SET status = 'failed', error = $2, updated_at = now()
		WHERE id = $1::uuid`, id, errMsg)
	return err
}

func (s *Store) CompleteTicketAgentRun(ctx context.Context, id string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_agent_run
		SET status = 'completed', error = '', updated_at = now()
		WHERE id = $1::uuid`, id)
	return err
}

func (s *Store) GetTicketAgentRun(ctx context.Context, id string) (TicketAgentRun, error) {
	var row TicketAgentRun
	err := s.rowJSON(ctx, &row, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, ticket_id::text AS ticket_id, agent_id::text AS agent_id,
		       workspace_id::text AS workspace_id, actor_user_id::text AS actor_user_id,
		       chat_session_id::text AS chat_session_id,
		       COALESCE(chat_task_id::text, '') AS chat_task_id,
		       COALESCE(trigger_message_id::text, '') AS trigger_message_id,
		       COALESCE(reply_message_id::text, '') AS reply_message_id,
		       COALESCE(target, 'discussion') AS target,
		       status, error,
		       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_agent_run
		WHERE id = $1::uuid
	) t`, id)
	return row, err
}

func (s *Store) ListPendingTicketAgentRuns(ctx context.Context, ticketID string) ([]TicketAgentRun, error) {
	var out []TicketAgentRun
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, ticket_id::text AS ticket_id, agent_id::text AS agent_id,
		       workspace_id::text AS workspace_id, actor_user_id::text AS actor_user_id,
		       chat_session_id::text AS chat_session_id,
		       COALESCE(chat_task_id::text, '') AS chat_task_id,
		       COALESCE(trigger_message_id::text, '') AS trigger_message_id,
		       COALESCE(reply_message_id::text, '') AS reply_message_id,
		       COALESCE(target, 'discussion') AS target,
		       status, error,
		       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_agent_run
		WHERE ticket_id = $1::uuid AND status IN ('queued', 'running')
		ORDER BY created_at ASC, id ASC
	) t`, ticketID)
	if out == nil {
		out = []TicketAgentRun{}
	}
	return out, err
}

func (s *Store) AgentInvocationAllowed(ctx context.Context, workspaceID, agentID, actorUserID string) (bool, error) {
	var ok bool
	err := s.q.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM agent_invocation_target
		WHERE agent_id = $1::uuid
		  AND ((target_type = 'workspace' AND target_id = $2::uuid)
		    OR (target_type = 'member' AND target_id = $3::uuid))
	)`, agentID, workspaceID, actorUserID).Scan(&ok)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return ok, err
}
