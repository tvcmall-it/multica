CREATE TABLE IF NOT EXISTS tk.ticket_subscriber (
    ticket_id UUID NOT NULL,
    member_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (ticket_id, member_id)
);

INSERT INTO tk.ticket_subscriber (ticket_id, member_id)
SELECT id, reporter_member_id
FROM tk.ticket
WHERE reporter_member_id IS NOT NULL
ON CONFLICT DO NOTHING;
