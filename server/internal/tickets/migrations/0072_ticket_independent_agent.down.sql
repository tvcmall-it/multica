UPDATE tk.ticket
SET assignee_type = 'agent',
    assignee_agent_id = agent_id,
    assignee_name = agent_name
WHERE agent_id IS NOT NULL;

ALTER TABLE tk.ticket DROP COLUMN IF EXISTS agent_name;
ALTER TABLE tk.ticket DROP COLUMN IF EXISTS agent_id;
