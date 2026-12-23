ALTER TABLE tk.ticket
    ADD COLUMN IF NOT EXISTS assignee_agent_id UUID;
