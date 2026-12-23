CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_ticket_linked ON tk.ticket_task (ticket_id, linked_at, id);
