CREATE TABLE IF NOT EXISTS tk.ticket_discussion_message (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    author_type TEXT NOT NULL DEFAULT 'member' CHECK (author_type IN ('member','agent','system')),
    author_member_id UUID,
    author_agent_id UUID,
    author_name TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('complete','pending','failed')),
    error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_discussion_ticket
    ON tk.ticket_discussion_message (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS tk.ticket_agent_session (
    ticket_id UUID NOT NULL,
    agent_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    actor_user_id UUID NOT NULL,
    chat_session_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (ticket_id, agent_id)
);

CREATE TABLE IF NOT EXISTS tk.ticket_agent_run (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    agent_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    actor_user_id UUID NOT NULL,
    chat_session_id UUID NOT NULL,
    chat_task_id UUID,
    trigger_message_id UUID,
    reply_message_id UUID,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
    error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_agent_run_ticket
    ON tk.ticket_agent_run (ticket_id, status);
