CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_member_department ON tk.ticket_member (department_id) WHERE department_id IS NOT NULL;
