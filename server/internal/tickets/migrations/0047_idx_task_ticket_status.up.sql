CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_ticket_status ON tk.ticket_task (ticket_id, status_category) WHERE status_category IS NOT NULL;
