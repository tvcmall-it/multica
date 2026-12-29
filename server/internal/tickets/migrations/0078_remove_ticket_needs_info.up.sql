DO $$
DECLARE
    moved BIGINT;
BEGIN
    UPDATE tk.ticket
       SET status = 'pending', updated_at = now()
     WHERE status = 'needs_info';
    GET DIAGNOSTICS moved = ROW_COUNT;
    RAISE NOTICE 'ticket status migration needs_info -> pending moved % rows', moved;
END $$;

UPDATE tk.ticket_activity
   SET payload = jsonb_set(payload, '{to}', '"pending"'::jsonb, true)
 WHERE payload->>'to' = 'needs_info';

ALTER TABLE tk.ticket
    DROP CONSTRAINT IF EXISTS ticket_status_check;
ALTER TABLE tk.ticket
    ADD CONSTRAINT ticket_status_check
    CHECK (status IN ('pending','accepted','scheduled','in_progress','launched','deferred'));
