ALTER TABLE tk.ticket_attachment DROP CONSTRAINT IF EXISTS ticket_attachment_check;
ALTER TABLE tk.ticket_attachment ADD COLUMN IF NOT EXISTS data BYTEA NOT NULL DEFAULT ''::bytea;
