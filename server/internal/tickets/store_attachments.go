package tickets

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

func (s *Store) CreateTicketAttachment(
	ctx context.Context,
	id, filename, contentType, url string,
	sizeBytes int64,
	data []byte,
	uploaderMemberID string,
) (TicketAttachmentUpload, error) {
	var createdAt string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_attachment (
			id, file_name, content_type, size_bytes, storage_key, url, uploaded_by_member_id, data
		) VALUES (
			$1::uuid, $2, $3, $4, $5, $6, NULLIF($7, '')::uuid, $8
		) RETURNING to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
		id, filename, contentType, sizeBytes, "ticket-attachments/"+id, url, uploaderMemberID, data,
	).Scan(&createdAt)
	if err != nil {
		return TicketAttachmentUpload{}, err
	}
	return TicketAttachmentUpload{
		ID:          id,
		Filename:    filename,
		ContentType: contentType,
		SizeBytes:   sizeBytes,
		URL:         url,
		DownloadURL: url,
		MarkdownURL: url,
		CreatedAt:   createdAt,
	}, nil
}

func (s *Store) GetTicketAttachmentContent(ctx context.Context, id string) (string, string, []byte, error) {
	var filename, contentType string
	var data []byte
	err := s.q.QueryRow(ctx, `SELECT file_name, content_type, data
		FROM tk.ticket_attachment WHERE id = $1::uuid`, id).Scan(&filename, &contentType, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", nil, err
	}
	return filename, contentType, data, err
}

func (s *Store) AttachTicketAttachment(ctx context.Context, attachmentID, ticketID string) error {
	_, err := s.q.Exec(ctx, `UPDATE tk.ticket_attachment
		SET ticket_id = $2::uuid
		WHERE id = $1::uuid AND ticket_id IS NULL`, attachmentID, ticketID)
	return err
}
