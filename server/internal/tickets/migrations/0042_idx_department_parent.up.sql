CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_department_parent ON tk.ticket_department (parent_id) WHERE parent_id IS NOT NULL;
