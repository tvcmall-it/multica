CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_task_issue ON tk.ticket_task (issue_id, workspace_id);
