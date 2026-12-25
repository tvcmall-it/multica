ALTER TABLE tk.ticket
    ADD COLUMN IF NOT EXISTS expected_launched_at DATE;
