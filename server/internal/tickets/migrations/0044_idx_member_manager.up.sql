CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_member_manager ON tk.ticket_member (manager_member_id) WHERE manager_member_id IS NOT NULL;
