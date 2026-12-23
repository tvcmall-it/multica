CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_member_project_project ON tk.ticket_member_project (project_id, member_id);
