CREATE TABLE IF NOT EXISTS tk.ticket_view_preference (
    user_id UUID NOT NULL,
    context TEXT NOT NULL CHECK (btrim(context) <> ''),
    prefs JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(prefs) = 'object'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, context)
);
