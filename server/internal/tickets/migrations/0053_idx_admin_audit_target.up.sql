CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_audit_target ON tk.ticket_admin_audit (target_type, target_id, created_at DESC);
