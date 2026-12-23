CREATE TABLE IF NOT EXISTS tk.ticket_project (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    key TEXT NOT NULL CHECK (key ~ '^[A-Z0-9]+$'),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
    owner_member_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    workspace_slug TEXT NOT NULL CHECK (btrim(workspace_slug) <> ''),
    workspace_name TEXT NOT NULL DEFAULT '',
    external_project_id UUID,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
