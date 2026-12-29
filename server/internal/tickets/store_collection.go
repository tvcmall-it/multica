package tickets

import "context"

const collectionSessionSelect = `
SELECT row_to_json(t) FROM (
    SELECT id::text AS id, member_id::text AS member_id, agent_id::text AS agent_id,
           workspace_id::text AS workspace_id, actor_user_id::text AS actor_user_id,
           chat_session_id::text AS chat_session_id, status,
           COALESCE(ticket_id::text, '') AS ticket_id,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
    FROM tk.ticket_collection_session
) t`

func (s *Store) GetActiveCollectionSession(ctx context.Context, memberID string) (CollectionSession, error) {
	var row CollectionSession
	err := s.rowJSON(ctx, &row, collectionSessionSelect+" WHERE t.member_id = $1 AND t.status = 'active'", memberID)
	return row, err
}

func (s *Store) GetCollectionSessionByID(ctx context.Context, id string) (CollectionSession, error) {
	var row CollectionSession
	err := s.rowJSON(ctx, &row, collectionSessionSelect+" WHERE t.id = $1", id)
	return row, err
}

func (s *Store) GetCommittedCollectionSessionByTicket(ctx context.Context, ticketID string) (CollectionSession, error) {
	var row CollectionSession
	err := s.rowJSON(ctx, &row, collectionSessionSelect+" WHERE t.ticket_id = $1 AND t.status = 'committed' ORDER BY t.updated_at DESC LIMIT 1", ticketID)
	return row, err
}

func (s *Store) CreateCollectionSession(ctx context.Context, memberID, agentID, workspaceID, actorUserID, chatSessionID string) (CollectionSession, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_collection_session
		(member_id, agent_id, workspace_id, actor_user_id, chat_session_id)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)
		RETURNING id::text`,
		memberID, agentID, workspaceID, actorUserID, chatSessionID).Scan(&id)
	if err != nil {
		return CollectionSession{}, err
	}
	return s.GetCollectionSessionByID(ctx, id)
}

func (s *Store) CancelCollectionSession(ctx context.Context, id string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_collection_session
		SET status = 'cancelled', updated_at = now()
		WHERE id = $1::uuid AND status = 'active'`, id)
	return err
}

func (s *Store) CommitCollectionSession(ctx context.Context, id, ticketID string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_collection_session
		SET status = 'committed', ticket_id = $2::uuid, updated_at = now()
		WHERE id = $1::uuid AND status = 'active'`, id, ticketID)
	return err
}

func (s *Store) CreateCollectionMessage(ctx context.Context, sessionID, authorType, authorMemberID, authorAgentID, authorName, authorAvatarURL, body, status, errMsg string) (string, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_collection_message
		(session_id, author_type, author_member_id, author_agent_id, author_name, author_avatar_url, body, status, error)
		VALUES ($1::uuid, $2, NULLIF($3, '')::uuid, NULLIF($4, '')::uuid, $5, $6, $7, $8, $9)
		RETURNING id::text`,
		sessionID, authorType, authorMemberID, authorAgentID, authorName, authorAvatarURL, body, status, errMsg).Scan(&id)
	return id, err
}

func (s *Store) FinishCollectionMessage(ctx context.Context, id, body, status, errMsg string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_collection_message
		SET body = $2, status = $3, error = $4, updated_at = now()
		WHERE id = $1::uuid`, id, body, status, errMsg)
	return err
}

func (s *Store) UpdateCollectionMessageBody(ctx context.Context, id, body string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_collection_message
		SET body = $2, updated_at = now()
		WHERE id = $1::uuid AND status = 'pending'`, id, body)
	return err
}

func (s *Store) ListCollectionMessages(ctx context.Context, sessionID string, limit int) ([]CollectionMessage, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var out []CollectionMessage
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT m.id::text AS id, m.session_id::text AS session_id, m.author_type,
		       COALESCE(m.author_member_id::text, '') AS author_member_id,
		       COALESCE(m.author_agent_id::text, '') AS author_agent_id,
		       m.author_name, m.author_avatar_url, m.body,
		       COALESCE(chat.quick_actions, '[]'::jsonb) AS quick_actions,
		       m.status, m.error,
		       to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(m.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_collection_message AS m
		LEFT JOIN tk.ticket_collection_run AS r ON r.reply_message_id = m.id
		LEFT JOIN LATERAL (
			SELECT quick_actions
			FROM public.chat_message
			WHERE task_id = r.chat_task_id AND role = 'assistant'
			ORDER BY created_at DESC, id DESC
			LIMIT 1
		) AS chat ON TRUE
		WHERE m.session_id = $1::uuid
		ORDER BY m.seq ASC, m.id ASC
		LIMIT $2
	) t`, sessionID, limit)
	if out == nil {
		out = []CollectionMessage{}
	}
	return out, err
}

func (s *Store) CreateCollectionRun(ctx context.Context, sessionID, agentID, workspaceID, actorUserID, chatSessionID, triggerMessageID, replyMessageID string) (string, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_collection_run
		(session_id, agent_id, workspace_id, actor_user_id, chat_session_id, trigger_message_id, reply_message_id)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, NULLIF($6, '')::uuid, NULLIF($7, '')::uuid)
		RETURNING id::text`,
		sessionID, agentID, workspaceID, actorUserID, chatSessionID, triggerMessageID, replyMessageID).Scan(&id)
	return id, err
}

func (s *Store) UpdateCollectionRunTask(ctx context.Context, id, chatTaskID, status string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_collection_run
		SET chat_task_id = NULLIF($2, '')::uuid, status = $3, updated_at = now()
		WHERE id = $1::uuid`, id, chatTaskID, status)
	return err
}

func (s *Store) FailCollectionRun(ctx context.Context, id, errMsg string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_collection_run
		SET status = 'failed', error = $2, updated_at = now()
		WHERE id = $1::uuid`, id, errMsg)
	return err
}

func (s *Store) CompleteCollectionRun(ctx context.Context, id string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_collection_run
		SET status = 'completed', error = '', updated_at = now()
		WHERE id = $1::uuid`, id)
	return err
}

func (s *Store) GetCollectionRun(ctx context.Context, id string) (CollectionRun, error) {
	var row CollectionRun
	err := s.rowJSON(ctx, &row, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, session_id::text AS session_id, agent_id::text AS agent_id,
		       workspace_id::text AS workspace_id, actor_user_id::text AS actor_user_id,
		       chat_session_id::text AS chat_session_id,
		       COALESCE(chat_task_id::text, '') AS chat_task_id,
		       COALESCE(trigger_message_id::text, '') AS trigger_message_id,
		       COALESCE(reply_message_id::text, '') AS reply_message_id,
		       status, error,
		       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_collection_run
		WHERE id = $1::uuid
	) t`, id)
	return row, err
}

func (s *Store) GetCollectionRunByTask(ctx context.Context, taskID string) (CollectionRun, error) {
	var row CollectionRun
	err := s.rowJSON(ctx, &row, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, session_id::text AS session_id, agent_id::text AS agent_id,
		       workspace_id::text AS workspace_id, actor_user_id::text AS actor_user_id,
		       chat_session_id::text AS chat_session_id,
		       COALESCE(chat_task_id::text, '') AS chat_task_id,
		       COALESCE(trigger_message_id::text, '') AS trigger_message_id,
		       COALESCE(reply_message_id::text, '') AS reply_message_id,
		       status, error,
		       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_collection_run
		WHERE chat_task_id = $1::uuid
		ORDER BY created_at DESC, id DESC
		LIMIT 1
	) t`, taskID)
	return row, err
}

func (s *Store) ListPendingCollectionRuns(ctx context.Context, sessionID string) ([]CollectionRun, error) {
	var out []CollectionRun
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, session_id::text AS session_id, agent_id::text AS agent_id,
		       workspace_id::text AS workspace_id, actor_user_id::text AS actor_user_id,
		       chat_session_id::text AS chat_session_id,
		       COALESCE(chat_task_id::text, '') AS chat_task_id,
		       COALESCE(trigger_message_id::text, '') AS trigger_message_id,
		       COALESCE(reply_message_id::text, '') AS reply_message_id,
		       status, error,
		       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
		       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
		FROM tk.ticket_collection_run
		WHERE session_id = $1::uuid AND status IN ('queued', 'running')
		ORDER BY created_at ASC, id ASC
	) t`, sessionID)
	if out == nil {
		out = []CollectionRun{}
	}
	return out, err
}
