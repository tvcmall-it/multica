package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

type Deps struct {
	Pool         *pgxpool.Pool
	IssueService *service.IssueService
	TaskService  *service.TaskService
	Now          func() time.Time
}

type Handler struct {
	svc              *Service
	hub              *sseHub
	syncQueue        chan syncEvent
	agentStreamQueue chan protocol.TaskMessagePayload
	syncOnce         sync.Once
}

func NewHandler(deps Deps) *Handler {
	h := &Handler{
		svc:              NewService(deps.Pool),
		hub:              newSSEHub(),
		syncQueue:        make(chan syncEvent, ticketSyncQueueSize),
		agentStreamQueue: make(chan protocol.TaskMessagePayload, 2048),
	}
	h.svc.issueSvc = deps.IssueService
	h.svc.taskSvc = deps.TaskService
	h.svc.hub = h.hub
	if deps.Now != nil {
		h.svc.now = deps.Now
		h.svc.survey.now = deps.Now
	}
	h.svc.survey.start()
	return h
}

type principalKey struct{}

func principalFrom(ctx context.Context) Principal {
	p, _ := ctx.Value(principalKey{}).(Principal)
	return p
}

// authMiddleware resolves X-User-ID (set by the core Auth middleware) into an
// active ticket member. Machine credentials are rejected by default.
func (h *Handler) authMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if source := strings.TrimSpace(r.Header.Get("X-Actor-Source")); source == "task_token" || source == "mcp" {
			writeAPIError(w, forbidden("machine_credentials_forbidden", "machine credentials cannot access the ticket API"))
			return
		}
		userID := strings.TrimSpace(r.Header.Get("X-User-ID"))
		p, err := h.svc.Authenticate(r.Context(), userID)
		if err != nil {
			writeAPIError(w, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), principalKey{}, p)))
	})
}

func RegisterRoutes(r chi.Router, h *Handler) {
	RegisterPublicSurveyRoutes(r, h)
	RegisterAuthenticatedRoutes(r, h)
}

// RegisterPublicSurveyRoutes mounts token-authenticated survey endpoints
// outside the browser session middleware. The token itself authenticates the
// reporter's link, so a DingTalk recipient can open it without logging in.
func RegisterPublicSurveyRoutes(r chi.Router, h *Handler) {
	// Survey links are token-authenticated and intentionally public so the
	// reporter can answer without opening the ticket workbench first.
	r.Get("/api/tickets/v1/surveys/{token}", h.handleSurvey)
	r.Post("/api/tickets/v1/surveys/{token}/responses", h.handleSurveyResponse)
}

func RegisterAuthenticatedRoutes(r chi.Router, h *Handler) {
	r.Route("/api/tickets/v1", func(r chi.Router) {
		r.Use(h.authMiddleware)
		r.Get("/me", h.handleMe)

		r.Get("/departments", h.handleListDepartments)
		r.Post("/departments", h.handleCreateDepartment)
		r.Patch("/departments/{id}", h.handleUpdateDepartment)
		r.Delete("/departments/{id}", h.handleArchiveDepartment)

		r.Get("/members", h.handleListMembers)
		r.Post("/members", h.handleCreateMember)
		r.Patch("/members/{id}", h.handleUpdateMember)
		r.Delete("/members/{id}", h.handleDeleteMember)

		r.Get("/permissions/matrix", h.handleGetPermissions)
		r.Put("/permissions/matrix", h.handlePutPermissions)
		r.Post("/permissions/reset", h.handleResetPermissions)

		r.Get("/projects", h.handleListProjects)
		r.Get("/surveys", h.handleListSurveys)
		r.Get("/survey-records", h.handleListSurveyRecords)
		r.Post("/survey-records/{id}/archive", h.handleArchiveSurveyRecord)

		r.Get("/settings/agent", h.handleGetAgentSettings)
		r.Put("/settings/agent", h.handleUpdateAgentSettings)
		r.Get("/settings/agent/options", h.handleGetAgentSettingOptions)
		r.Get("/view-preferences", h.handleGetTicketViewPreference)
		r.Put("/view-preferences", h.handlePutTicketViewPreference)

		r.Post("/attachments", h.handleUploadAttachment)
		r.Get("/attachments/{id}/content", h.handleGetAttachmentContent)

		r.Get("/tickets", h.handleListTickets)
		r.Get("/tickets/summary", h.handleGetTicketSummary)
		r.Post("/tickets", h.handleCreateTicket)
		r.Get("/tickets/{ref}", h.handleGetTicket)
		r.Patch("/tickets/{ref}", h.handleUpdateTicket)
		r.Post("/tickets/{ref}/transitions", h.handleTransitionTicket)
		r.Post("/tickets/{ref}/archive", h.handleArchiveTicket)
		r.Post("/tickets/{ref}/unarchive", h.handleUnarchiveTicket)
		r.Get("/tickets/{ref}/timeline", h.handleTimeline)
		r.Get("/tickets/{ref}/survey-record", h.handleGetTicketSurveyRecord)
		r.Get("/tickets/{ref}/discussion", h.handleGetDiscussion)
		r.Get("/tickets/{ref}/collection-session", h.handleGetTicketCollectionSession)
		r.Post("/tickets/{ref}/discussion/messages", h.handlePostDiscussionMessage)
		r.Put("/tickets/{ref}/subscription", h.handleSetSubscription)
		r.Post("/tickets/{ref}/messages", h.handleCreateMessage)
		r.Patch("/messages/{id}", h.handleUpdateMessage)
		r.Put("/messages/{id}/reactions", h.handleSetMessageReaction)
		r.Delete("/messages/{id}", h.handleDeleteMessage)
		r.Get("/tickets/{ref}/tasks", h.handleListTasks)
		r.Post("/tickets/{ref}/tasks/from-issues", h.handleAddTasks)
		r.Post("/tickets/{ref}/tasks/from-new-issue", h.handleAddTaskFromNewIssue)
		r.Get("/tasks/{id}", h.handleGetTask)
		r.Delete("/tasks/{id}", h.handleDeleteTask)

		r.Get("/plans", h.handleListPlans)
		r.Post("/plans", h.handleCreatePlan)
		r.Get("/plans/{id}", h.handleGetPlan)
		r.Patch("/plans/{id}", h.handleUpdatePlan)
		r.Post("/plans/{id}/transitions", h.handleTransitionPlan)
		r.Post("/plans/{id}/items", h.handleUpsertPlanItem)
		r.Delete("/plans/{id}/items/{ticketId}", h.handleDeletePlanItem)

		r.Get("/versions", h.handleListVersions)
		r.Post("/versions", h.handleCreateVersion)
		r.Get("/versions/{id}", h.handleGetVersion)
		r.Patch("/versions/{id}", h.handleUpdateVersion)
		r.Post("/versions/{id}/transitions", h.handleTransitionVersion)
		r.Put("/versions/{id}/tickets", h.handleReplaceVersionTickets)
		r.Get("/versions/{id}/releases", h.handleListReleases)
		r.Post("/versions/{id}/releases", h.handleCreateRelease)
		r.Post("/releases/{id}/transitions", h.handleTransitionRelease)

		r.Get("/dashboard", h.handleDashboard)
		r.Post("/collection/sessions", h.handleGetOrCreateCollectionSession)
		r.Get("/collection/sessions/{id}", h.handleGetCollectionSession)
		r.Post("/collection/sessions/{id}/messages", h.handlePostCollectionMessage)
		r.Post("/collection/sessions/{id}/reset", h.handleResetCollectionSession)
		r.Post("/collection/sessions/{id}/commit", h.handleCommitCollectionSession)
		r.Get("/events", h.handleEvents)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if v != nil {
		_ = json.NewEncoder(w).Encode(v)
	}
}

func writeAPIError(w http.ResponseWriter, err error) {
	var api *APIError
	switch {
	case errors.As(err, &api):
		writeJSON(w, api.Status, map[string]any{"error": api.Message, "code": api.Code})
	case errors.Is(err, pgx.ErrNoRows):
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "not found", "code": "not_found"})
	default:
		slog.Error("ticket api request failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "internal server error", "code": "internal_error"})
	}
}

func decodeBody(r *http.Request, dest any) error {
	defer r.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return badRequest("invalid_request", "failed to read request body")
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return badRequest("invalid_request", "request body is required")
	}
	if err := json.Unmarshal(raw, dest); err != nil {
		return badRequest("invalid_request", "invalid JSON request body")
	}
	return nil
}

func (h *Handler) handleMe(w http.ResponseWriter, r *http.Request) {
	p := principalFrom(r.Context())
	matrix, err := h.svc.GetPermissionMatrix(r.Context(), p, "")
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"member":      p.Member,
		"data_scope":  RoleDataScope[p.Member.Role],
		"permissions": matrix[p.Member.Role],
	})
}

func (h *Handler) handleListDepartments(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListDepartments(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) handleCreateDepartment(w http.ResponseWriter, r *http.Request) {
	var in DepartmentInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	d, err := h.svc.CreateDepartment(r.Context(), principalFrom(r.Context()), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, d)
}

func (h *Handler) handleUpdateDepartment(w http.ResponseWriter, r *http.Request) {
	var in DepartmentInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	d, err := h.svc.UpdateDepartment(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func (h *Handler) handleArchiveDepartment(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.ArchiveDepartment(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id")); err != nil {
		writeAPIError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) handleListMembers(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListMembers(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) handleCreateMember(w http.ResponseWriter, r *http.Request) {
	var in MemberInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	m, err := h.svc.CreateMember(r.Context(), principalFrom(r.Context()), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, m)
}

func (h *Handler) handleUpdateMember(w http.ResponseWriter, r *http.Request) {
	var in MemberPatch
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	m, err := h.svc.UpdateMember(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (h *Handler) handleDeleteMember(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteMember(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id")); err != nil {
		writeAPIError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) handleGetPermissions(w http.ResponseWriter, r *http.Request) {
	projectID := strings.TrimSpace(r.URL.Query().Get("project_id"))
	matrix, err := h.svc.GetPermissionMatrix(r.Context(), principalFrom(r.Context()), projectID)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"project_id":  projectID,
		"roles":       PermissionRoles,
		"permissions": PermissionIDs,
		"matrix":      matrix,
	})
}

type permissionPutRequest struct {
	ProjectID  string             `json:"project_id"`
	Role       string             `json:"role"`
	Permission string             `json:"permission"`
	Enabled    bool               `json:"enabled"`
	Updates    []PermissionUpdate `json:"updates"`
}

func (h *Handler) handlePutPermissions(w http.ResponseWriter, r *http.Request) {
	var req permissionPutRequest
	if err := decodeBody(r, &req); err != nil {
		writeAPIError(w, err)
		return
	}
	p := principalFrom(r.Context())
	updates := req.Updates
	if len(updates) == 0 {
		updates = []PermissionUpdate{{Role: req.Role, Permission: req.Permission, Enabled: req.Enabled, ProjectID: req.ProjectID}}
	}
	for i := range updates {
		if updates[i].ProjectID == "" {
			updates[i].ProjectID = req.ProjectID
		}
	}
	matrix, err := h.svc.SetPermission(r.Context(), p, updates[0])
	if err != nil {
		writeAPIError(w, err)
		return
	}
	for _, u := range updates[1:] {
		matrix, err = h.svc.SetPermission(r.Context(), p, u)
		if err != nil {
			writeAPIError(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"matrix": matrix})
}

func (h *Handler) handleResetPermissions(w http.ResponseWriter, r *http.Request) {
	projectID := strings.TrimSpace(r.URL.Query().Get("project_id"))
	matrix, err := h.svc.ResetPermissions(r.Context(), principalFrom(r.Context()), projectID)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"project_id": projectID, "matrix": matrix})
}

func (h *Handler) handleListProjects(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListProjects(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) handleGetAgentSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := h.svc.GetAgentSettings(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

func (h *Handler) handleUpdateAgentSettings(w http.ResponseWriter, r *http.Request) {
	var in AgentSettingsInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	settings, err := h.svc.UpdateAgentSettings(r.Context(), principalFrom(r.Context()), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

func (h *Handler) handleGetAgentSettingOptions(w http.ResponseWriter, r *http.Request) {
	options, err := h.svc.GetAgentSettingOptions(
		r.Context(),
		principalFrom(r.Context()),
		r.URL.Query().Get("workspace_id"),
	)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, options)
}

func (h *Handler) handleGetTicketViewPreference(w http.ResponseWriter, r *http.Request) {
	pref, err := h.svc.GetTicketViewPreference(r.Context(), principalFrom(r.Context()), r.URL.Query().Get("context"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, pref)
}

func (h *Handler) handlePutTicketViewPreference(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Context string         `json:"context"`
		Prefs   map[string]any `json:"prefs"`
	}
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	pref, err := h.svc.PutTicketViewPreference(r.Context(), principalFrom(r.Context()), in.Context, in.Prefs)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, pref)
}

func (h *Handler) handleListTickets(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	items, total, err := h.svc.ListTickets(r.Context(), principalFrom(r.Context()), TicketFilters{
		Status: q.Get("status"), Priority: q.Get("priority"), Source: q.Get("source"),
		ProjectID: q.Get("project_id"), Query: q.Get("q"), Scope: q.Get("scope"),
		Archived: q.Get("archived"),
		Limit:    limit, Offset: offset, Sort: q.Get("sort"), Dir: q.Get("dir"),
	})
	if err != nil {
		writeAPIError(w, err)
		return
	}
	next := ""
	if offset+len(items) < int(total) {
		next = strconv.Itoa(offset + len(items))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "next_cursor": next})
}

func (h *Handler) handleGetTicketSummary(w http.ResponseWriter, r *http.Request) {
	summary, err := h.svc.GetTicketSummary(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

func (h *Handler) handleCreateTicket(w http.ResponseWriter, r *http.Request) {
	var in CreateTicketInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	t, err := h.svc.CreateTicket(r.Context(), principalFrom(r.Context()), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, t)
}

func (h *Handler) handleGetTicket(w http.ResponseWriter, r *http.Request) {
	t, err := h.svc.GetTicket(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (h *Handler) handleUpdateTicket(w http.ResponseWriter, r *http.Request) {
	var in UpdateTicketInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	t, err := h.svc.UpdateTicket(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (h *Handler) handleTransitionTicket(w http.ResponseWriter, r *http.Request) {
	var in TransitionInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	t, err := h.svc.TransitionTicket(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (h *Handler) handleArchiveTicket(w http.ResponseWriter, r *http.Request) {
	t, err := h.svc.ArchiveTicket(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), true)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (h *Handler) handleUnarchiveTicket(w http.ResponseWriter, r *http.Request) {
	t, err := h.svc.ArchiveTicket(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), false)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (h *Handler) handleTimeline(w http.ResponseWriter, r *http.Request) {
	messages, activities, err := h.svc.Timeline(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), r.URL.Query().Get("kind"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": messages, "activities": activities})
}

func (h *Handler) handleGetDiscussion(w http.ResponseWriter, r *http.Request) {
	state, err := h.svc.GetDiscussion(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) handlePostDiscussionMessage(w http.ResponseWriter, r *http.Request) {
	var in DiscussionPostInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	state, err := h.svc.PostDiscussionMessage(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, state)
}

func (h *Handler) handleSetSubscription(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Subscribed bool   `json:"subscribed"`
		MemberID   string `json:"member_id"`
	}
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	state, err := h.svc.SetSubscription(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), in.MemberID, in.Subscribed)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) handleCreateMessage(w http.ResponseWriter, r *http.Request) {
	var in MessageInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	m, err := h.svc.CreateMessage(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, m)
}

func (h *Handler) handleUpdateMessage(w http.ResponseWriter, r *http.Request) {
	var in UpdateMessageInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	m, err := h.svc.UpdateMessage(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (h *Handler) handleSetMessageReaction(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Emoji   string `json:"emoji"`
		Reacted bool   `json:"reacted"`
	}
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	reactions, err := h.svc.SetMessageReaction(
		r.Context(),
		principalFrom(r.Context()),
		chi.URLParam(r, "id"),
		in.Emoji,
		in.Reacted,
	)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"reactions": reactions})
}

func (h *Handler) handleDeleteMessage(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteMessage(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id")); err != nil {
		writeAPIError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) handleListTasks(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListTasks(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) handleGetTask(w http.ResponseWriter, r *http.Request) {
	detail, err := h.svc.GetTaskDetail(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (h *Handler) handleAddTasks(w http.ResponseWriter, r *http.Request) {
	var in AddTasksInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	items, err := h.svc.AddTasksFromIssues(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"items": items})
}

func (h *Handler) handleDeleteTask(w http.ResponseWriter, r *http.Request) {
	task, err := h.svc.DeleteTask(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, task)
}

type statusTransitionRequest struct {
	To string `json:"to"`
}

func (h *Handler) handleListPlans(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListPlans(r.Context(), principalFrom(r.Context()), r.URL.Query().Get("project_id"), r.URL.Query().Get("status"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) handleCreatePlan(w http.ResponseWriter, r *http.Request) {
	var in PlanInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	p, err := h.svc.CreatePlan(r.Context(), principalFrom(r.Context()), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, p)
}

func (h *Handler) handleGetPlan(w http.ResponseWriter, r *http.Request) {
	plan, items, err := h.svc.GetPlan(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"plan": plan, "items": items})
}

func (h *Handler) handleUpdatePlan(w http.ResponseWriter, r *http.Request) {
	var in PlanPatch
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	p, err := h.svc.UpdatePlan(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (h *Handler) handleTransitionPlan(w http.ResponseWriter, r *http.Request) {
	var in statusTransitionRequest
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	p, err := h.svc.TransitionPlan(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in.To)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (h *Handler) handleUpsertPlanItem(w http.ResponseWriter, r *http.Request) {
	var in PlanItemInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	item, err := h.svc.UpsertPlanItem(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (h *Handler) handleDeletePlanItem(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeletePlanItem(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), chi.URLParam(r, "ticketId")); err != nil {
		writeAPIError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) handleListVersions(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListVersions(r.Context(), principalFrom(r.Context()), r.URL.Query().Get("project_id"), r.URL.Query().Get("status"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) handleCreateVersion(w http.ResponseWriter, r *http.Request) {
	var in VersionInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	v, err := h.svc.CreateVersion(r.Context(), principalFrom(r.Context()), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, v)
}

func (h *Handler) handleGetVersion(w http.ResponseWriter, r *http.Request) {
	v, ticketIDs, err := h.svc.GetVersion(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"version": v, "ticket_ids": ticketIDs})
}

func (h *Handler) handleUpdateVersion(w http.ResponseWriter, r *http.Request) {
	var in VersionPatch
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	v, err := h.svc.UpdateVersion(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (h *Handler) handleTransitionVersion(w http.ResponseWriter, r *http.Request) {
	var in statusTransitionRequest
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	v, err := h.svc.TransitionVersion(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in.To)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

type versionTicketsRequest struct {
	TicketIDs []string `json:"ticket_ids"`
}

func (h *Handler) handleReplaceVersionTickets(w http.ResponseWriter, r *http.Request) {
	var in versionTicketsRequest
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	ids, err := h.svc.ReplaceVersionTickets(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in.TicketIDs)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ticket_ids": ids})
}

func (h *Handler) handleListReleases(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListReleases(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) handleCreateRelease(w http.ResponseWriter, r *http.Request) {
	var in ReleaseInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	if in.VersionID == "" {
		in.VersionID = chi.URLParam(r, "id")
	}
	rel, err := h.svc.CreateRelease(r.Context(), principalFrom(r.Context()), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, rel)
}

func (h *Handler) handleTransitionRelease(w http.ResponseWriter, r *http.Request) {
	var in statusTransitionRequest
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	rel, err := h.svc.TransitionRelease(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id"), in.To)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rel)
}

func (h *Handler) handleDashboard(w http.ResponseWriter, r *http.Request) {
	summary, err := h.svc.Dashboard(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

func (h *Handler) handleAddTaskFromNewIssue(w http.ResponseWriter, r *http.Request) {
	var in NewIssueTaskInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	task, err := h.svc.AddTaskFromNewIssue(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"), in, r.Header.Get("Idempotency-Key"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, task)
}
