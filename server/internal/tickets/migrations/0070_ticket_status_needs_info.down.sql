UPDATE tk.ticket SET status = 'pending' WHERE status = 'needs_info';
ALTER TABLE tk.ticket
    DROP CONSTRAINT IF EXISTS ticket_status_check;
ALTER TABLE tk.ticket
    ADD CONSTRAINT ticket_status_check
    CHECK (status IN ('pending','accepted','scheduled','in_progress','launched','deferred'));
