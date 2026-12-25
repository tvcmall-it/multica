package tickets

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
)

func (h *Handler) handleUploadAttachment(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, MaxTicketAttachmentBytes+(1<<20))
	if err := r.ParseMultipartForm(MaxTicketAttachmentBytes); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) || strings.Contains(strings.ToLower(err.Error()), "request body too large") {
			writeAPIError(w, apiErr(http.StatusRequestEntityTooLarge, "file_too_large", "file is too large"))
			return
		}
		writeAPIError(w, badRequest("invalid_multipart", "invalid multipart form"))
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeAPIError(w, badRequest("missing_file", "missing file field"))
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, MaxTicketAttachmentBytes+1))
	if err != nil {
		writeAPIError(w, badRequest("invalid_file", "failed to read file"))
		return
	}
	if len(data) > MaxTicketAttachmentBytes {
		writeAPIError(w, apiErr(http.StatusRequestEntityTooLarge, "file_too_large", "file is too large"))
		return
	}
	contentType := http.DetectContentType(data)
	if contentType == "application/octet-stream" && header.Header.Get("Content-Type") != "" {
		contentType = header.Header.Get("Content-Type")
	}
	upload, err := h.svc.UploadTicketAttachment(
		r.Context(),
		principalFrom(r.Context()),
		header.Filename,
		contentType,
		data,
	)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, upload)
}

func (h *Handler) handleGetAttachmentContent(w http.ResponseWriter, r *http.Request) {
	filename, contentType, data, err := h.svc.GetTicketAttachmentContent(
		r.Context(),
		principalFrom(r.Context()),
		chi.URLParam(r, "id"),
	)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	disposition := mime.FormatMediaType("inline", map[string]string{"filename": filename})
	if disposition == "" {
		disposition = "inline"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Content-Disposition", disposition)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
