CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_release_version_created ON tk.ticket_release (version_id, created_at DESC);
