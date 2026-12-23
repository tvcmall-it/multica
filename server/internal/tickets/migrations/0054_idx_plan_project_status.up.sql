CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_plan_project_status ON tk.ticket_plan (project_id, status, start_date DESC);
