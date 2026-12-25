package tickets

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const MaxTicketAttachmentBytes = 10 << 20

func (s *Service) UploadTicketAttachment(
	ctx context.Context,
	p Principal,
	filename, contentType string,
	data []byte,
) (TicketAttachmentUpload, error) {
	filename = strings.TrimSpace(filename)
	if filename == "" {
		filename = "attachment"
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	if len(data) == 0 {
		return TicketAttachmentUpload{}, badRequest("empty_file", "file is empty")
	}
	if len(data) > MaxTicketAttachmentBytes {
		return TicketAttachmentUpload{}, apiErr(http.StatusRequestEntityTooLarge, "file_too_large", "file is too large")
	}
	id := uuid.NewString()
	url := "/api/tickets/v1/attachments/" + id + "/content"
	return s.store.CreateTicketAttachment(
		ctx, id, filename, contentType, url, int64(len(data)), data, p.Member.ID,
	)
}

func (s *Service) GetTicketAttachmentContent(
	ctx context.Context,
	p Principal,
	id string,
) (string, string, []byte, error) {
	if !looksLikeUUID(strings.TrimSpace(id)) {
		return "", "", nil, notFound("attachment_not_found", "attachment not found")
	}
	filename, contentType, data, err := s.store.GetTicketAttachmentContent(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", nil, notFound("attachment_not_found", "attachment not found")
	}
	if err != nil {
		return "", "", nil, err
	}
	return filename, contentType, data, nil
}
