CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_plan_item_order ON tk.ticket_plan_item (plan_id, priority_order, added_at);
