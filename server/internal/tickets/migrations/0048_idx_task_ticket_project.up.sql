CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_ticket_project ON tk.ticket_task (ticket_project_id, ticket_id);
