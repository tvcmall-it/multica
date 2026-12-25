ALTER TABLE tk.ticket ADD COLUMN IF NOT EXISTS agent_id UUID;
ALTER TABLE tk.ticket ADD COLUMN IF NOT EXISTS agent_name TEXT NOT NULL DEFAULT '';

UPDATE tk.ticket
SET agent_id = assignee_agent_id,
    agent_name = assignee_name
WHERE assignee_type = 'agent' AND assignee_agent_id IS NOT NULL;

UPDATE tk.ticket
SET assignee_type = 'none',
    assignee_agent_id = NULL,
    assignee_name = ''
WHERE assignee_type = 'agent';
