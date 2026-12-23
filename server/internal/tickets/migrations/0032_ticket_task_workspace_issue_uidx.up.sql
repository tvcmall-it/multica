CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ticket_task_workspace_issue_uidx ON tk.ticket_task (workspace_id, issue_id);
