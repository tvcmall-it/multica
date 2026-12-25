ALTER TABLE tk.ticket_attachment DROP COLUMN IF EXISTS data;
ALTER TABLE tk.ticket_attachment ADD CONSTRAINT ticket_attachment_check CHECK (ticket_id IS NOT NULL OR message_id IS NOT NULL);
