CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_idempotency_expires ON tk.ticket_idempotency (expires_at);
