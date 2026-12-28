CREATE TABLE tk.survey_ticket_states (
    ticket_id UUID PRIMARY KEY,
    status TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tk.survey_followups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    transition_id TEXT NOT NULL,
    reporter_member_id UUID NOT NULL,
    reporter_email TEXT NOT NULL DEFAULT '',
    template_version TEXT NOT NULL DEFAULT 'v1',
    due_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    sent_at TIMESTAMPTZ,
    error_message TEXT NOT NULL DEFAULT '',
    next_attempt_at TIMESTAMPTZ NOT NULL,
    token_hash TEXT NOT NULL DEFAULT '',
    token_expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (ticket_id, transition_id)
);
CREATE INDEX idx_survey_followups_due ON tk.survey_followups(status, next_attempt_at);
CREATE INDEX idx_survey_followups_ticket ON tk.survey_followups(ticket_id, status);

CREATE TABLE tk.survey_send_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    followup_id UUID NOT NULL,
    channel TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    status TEXT NOT NULL,
    error_message TEXT NOT NULL DEFAULT '',
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_survey_send_audit_followup ON tk.survey_send_audit(followup_id, sent_at);

CREATE TABLE tk.survey_responses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    followup_id UUID NOT NULL,
    answers JSONB NOT NULL,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    respondent_ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_survey_responses_followup ON tk.survey_responses(followup_id);
