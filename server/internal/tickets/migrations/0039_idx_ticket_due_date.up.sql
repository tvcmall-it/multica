CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_ticket_due_date ON tk.ticket (due_date) WHERE due_date IS NOT NULL AND status NOT IN ('launched','deferred');
