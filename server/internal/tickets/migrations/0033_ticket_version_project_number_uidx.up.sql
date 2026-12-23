CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ticket_version_project_number_uidx ON tk.ticket_version (project_id, version_number);
