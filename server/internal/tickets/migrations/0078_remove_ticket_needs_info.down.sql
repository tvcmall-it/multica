ALTER TABLE tk.ticket
    DROP CONSTRAINT IF EXISTS ticket_status_check;
ALTER TABLE tk.ticket
    ADD CONSTRAINT ticket_status_check
    CHECK (status IN ('pending','needs_info','accepted','scheduled','in_progress','launched','deferred'));
