CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_ticket_assignee_member ON tk.ticket (assignee_member_id) WHERE assignee_member_id IS NOT NULL;
