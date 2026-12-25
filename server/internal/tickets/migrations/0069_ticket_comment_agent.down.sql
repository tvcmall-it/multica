DELETE FROM tk.ticket_agent_run WHERE target = 'comment';
DELETE FROM tk.ticket_message WHERE author_type = 'agent';
ALTER TABLE tk.ticket_agent_run
    DROP CONSTRAINT IF EXISTS ticket_agent_run_target_check;
ALTER TABLE tk.ticket_agent_run
    DROP COLUMN IF EXISTS target;
ALTER TABLE tk.ticket_message
    DROP CONSTRAINT IF EXISTS ticket_message_status_check,
    DROP CONSTRAINT IF EXISTS ticket_message_body_check;
ALTER TABLE tk.ticket_message
    DROP COLUMN IF EXISTS seq,
    DROP COLUMN IF EXISTS error,
    DROP COLUMN IF EXISTS status,
    DROP COLUMN IF EXISTS author_agent_id;
ALTER TABLE tk.ticket_message
    DROP CONSTRAINT IF EXISTS ticket_message_author_type_check;
ALTER TABLE tk.ticket_message
    ADD CONSTRAINT ticket_message_author_type_check
        CHECK (author_type IN ('customer','member')),
    ADD CONSTRAINT ticket_message_body_check
        CHECK (btrim(body) <> '');
