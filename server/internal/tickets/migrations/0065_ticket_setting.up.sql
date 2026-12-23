CREATE TABLE IF NOT EXISTS tk.ticket_setting (
    key TEXT PRIMARY KEY CHECK (btrim(key) <> ''),
    value JSONB NOT NULL DEFAULT 'null'::jsonb,
    updated_by_member_id UUID,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
