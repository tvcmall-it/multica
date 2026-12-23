CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_version_project_status ON tk.ticket_version (project_id, status, target_date DESC);
