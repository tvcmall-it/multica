CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ticket_release_version_number_env_uidx ON tk.ticket_release (version_id, release_number, environment);
