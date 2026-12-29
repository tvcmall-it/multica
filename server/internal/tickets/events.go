package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const (
	ticketSnapshotTTL     = 30 * time.Second
	ticketSweeperInterval = 2 * time.Minute
	ticketSyncQueueSize   = 4096
)

type syncEvent struct {
	Kind        string // "updated" | "deleted"
	WorkspaceID string
	IssueID     string
}

type sseMessage struct {
	Event               string
	TicketID            string
	CollectionSessionID string
	Data                []byte
}

type sseClient struct {
	ch        chan sseMessage
	principal Principal
}

type sseHub struct {
	mu      sync.Mutex
	clients map[*sseClient]struct{}
}

func newSSEHub() *sseHub { return &sseHub{clients: make(map[*sseClient]struct{})} }

func (h *sseHub) add(c *sseClient) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clients[c] = struct{}{}
}

func (h *sseHub) remove(c *sseClient) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.clients, c)
}

func (h *sseHub) publish(msg sseMessage) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		select {
		case c.ch <- msg:
		default:
			// Slow client: drop it; SSE clients reconnect and refetch.
			delete(h.clients, c)
			close(c.ch)
		}
	}
}

func (h *sseHub) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

func (h *Handler) enqueue(e syncEvent) {
	if e.WorkspaceID == "" || e.IssueID == "" {
		return
	}
	select {
	case h.syncQueue <- e:
	default:
		slog.Warn("ticket sync queue full; dropping event", "kind", e.Kind, "issue_id", e.IssueID)
	}
}

func parseIssueEventPayload(e events.Event) (workspaceID, issueID string) {
	workspaceID = e.WorkspaceID
	raw, err := json.Marshal(e.Payload)
	if err != nil {
		return workspaceID, ""
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		return workspaceID, ""
	}
	if issue, ok := m["issue"].(map[string]any); ok {
		if id, _ := issue["id"].(string); id != "" {
			issueID = id
		}
		if workspaceID == "" {
			if ws, _ := issue["workspace_id"].(string); ws != "" {
				workspaceID = ws
			}
		}
	}
	if issueID == "" {
		if id, _ := m["issue_id"].(string); id != "" {
			issueID = id
		}
	}
	return workspaceID, issueID
}

// RegisterEventListeners subscribes the ticket module to core issue lifecycle
// events. Callback execution only enqueues; all DB writes happen on workers.
func RegisterEventListeners(bus *events.Bus, h *Handler) {
	if bus == nil || h == nil {
		return
	}
	bus.Subscribe(protocol.EventIssueUpdated, func(e events.Event) {
		ws, id := parseIssueEventPayload(e)
		h.enqueue(syncEvent{Kind: "updated", WorkspaceID: ws, IssueID: id})
	})
	bus.Subscribe(protocol.EventIssueDeleted, func(e events.Event) {
		ws, id := parseIssueEventPayload(e)
		h.enqueue(syncEvent{Kind: "deleted", WorkspaceID: ws, IssueID: id})
	})
	// Live ticket agent replies stream from the daemon's task transcript. Only
	// tasks with an active ticket agent run are enqueued; the worker persists
	// the partial body and broadcasts SSE deltas.
	bus.Subscribe(protocol.EventTaskMessage, func(e events.Event) {
		payload, ok := e.Payload.(protocol.TaskMessagePayload)
		if !ok || payload.TaskID == "" || !h.svc.isAgentStreamTracked(payload.TaskID) {
			return
		}
		h.enqueueAgentStream(payload)
	})
	// Quick actions are generated asynchronously after an assistant reply. The
	// collection message reads them from the core chat row, so refresh the
	// ticket SSE client when the supplement lands.
	bus.Subscribe(protocol.EventChatQuickActions, func(e events.Event) {
		payload, ok := e.Payload.(protocol.ChatQuickActionsPayload)
		if !ok || payload.TaskID == "" {
			return
		}
		go h.svc.handleCollectionQuickActions(payload)
	})
	h.startSync()
}

func (h *Handler) enqueueAgentStream(payload protocol.TaskMessagePayload) {
	select {
	case h.agentStreamQueue <- payload:
	default:
		slog.Warn("ticket agent stream queue full; dropping task message", "task_id", payload.TaskID)
	}
}

func (h *Handler) runAgentStreamWorker() {
	for payload := range h.agentStreamQueue {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		h.svc.handleAgentTaskMessage(ctx, payload)
		cancel()
	}
}

func (h *Handler) startSync() {
	h.syncOnce.Do(func() {
		go func() {
			for i := 0; i < 2; i++ {
				go h.runSyncWorker()
			}
			go h.runAgentStreamWorker()
			go h.runSweeper()
		}()
	})
}

func (h *Handler) runSyncWorker() {
	for ev := range h.syncQueue {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		switch ev.Kind {
		case "updated":
			if _, err := h.svc.syncTaskFromIssue(ctx, ev.WorkspaceID, ev.IssueID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
				slog.Warn("ticket task snapshot sync failed", "issue_id", ev.IssueID, "error", err)
			}
		case "deleted":
			if err := h.svc.markTaskIssueDeleted(ctx, ev.WorkspaceID, ev.IssueID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
				slog.Warn("ticket task issue-deleted sync failed", "issue_id", ev.IssueID, "error", err)
			}
		}
		cancel()
	}
}

func (h *Handler) runSweeper() {
	ticker := time.NewTicker(ticketSweeperInterval)
	defer ticker.Stop()
	for range ticker.C {
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		h.svc.sweepStaleTasks(ctx)
		cancel()
	}
}

func (s *Service) sweepStaleTasks(ctx context.Context) {
	cutoff := s.now().Add(-ticketSweeperInterval).UTC().Format(time.RFC3339)
	tasks, err := s.store.ListStaleTasks(ctx, cutoff, 100)
	if err != nil {
		slog.Warn("ticket sweeper list stale tasks failed", "error", err)
		return
	}
	for _, task := range tasks {
		if _, err := s.syncTaskFromIssue(ctx, task.WorkspaceID, task.IssueID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			slog.Warn("ticket sweeper refresh failed", "task_id", task.ID, "error", err)
		}
	}
}

// publishTicketUpdated broadcasts ticket-level changes (status transitions,
// field updates) so open detail and list views can refresh without a reload.
func (s *Service) publishTicketUpdated(ticketID string, changed []string) {
	if s.hub == nil || ticketID == "" {
		return
	}
	payload := map[string]any{
		"ticket_id":  ticketID,
		"changed":    changed,
		"emitted_at": s.now().UTC().Format(time.RFC3339),
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	s.hub.publish(sseMessage{Event: "ticket:updated", TicketID: ticketID, Data: raw})
}

// publishTaskCreated broadcasts a newly linked/created ticket task so viewers
// refresh the ticket timeline without waiting for a manual reload.
func (s *Service) publishTaskCreated(task Task) {
	if s.hub == nil || task.TicketID == "" {
		return
	}
	payload := map[string]any{
		"ticket_id":        task.TicketID,
		"task_id":          task.ID,
		"issue_id":         task.IssueID,
		"workspace_id":     task.WorkspaceID,
		"workspace_slug":   task.WorkspaceSlug,
		"changed":          []string{"created"},
		"activity_created": true,
		"task":             task,
		"emitted_at":       s.now().UTC().Format(time.RFC3339),
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	s.hub.publish(sseMessage{Event: "ticket_task:updated", TicketID: task.TicketID, Data: raw})
}

// syncTaskFromIssue refreshes one ticket_task snapshot from the canonical core
// issue row, writes a status-change activity when needed, and broadcasts SSE.
func (s *Service) syncTaskFromIssue(ctx context.Context, workspaceID, issueID string) (Task, error) {
	var out Task
	activityCreated := false
	changed := []string{}
	err := s.withTx(ctx, func(st *Store) error {
		existing, err := st.GetTaskByIssue(ctx, workspaceID, issueID)
		if err != nil {
			return err
		}
		snap, err := st.LookupIssueSnapshot(ctx, workspaceID, issueID)
		if err != nil {
			return err
		}
		if existing.UpdatedAt != "" && snap.UpdatedAt != "" && snap.UpdatedAt < existing.UpdatedAt {
			out = existing
			return nil
		}
		if existing.Title != snap.Title {
			changed = append(changed, "title")
		}
		if existing.Description != snap.Description {
			changed = append(changed, "description")
		}
		if existing.Status != snap.Status || existing.StatusCategory != snap.StatusCode {
			changed = append(changed, "status")
		}
		if existing.Priority != snap.Priority {
			changed = append(changed, "priority")
		}
		if existing.AssigneeID != snap.AssigneeID || existing.AssigneeName != snap.AssigneeName {
			changed = append(changed, "assignee")
		}
		statusChanged := existing.Status != snap.Status || existing.StatusCategory != snap.StatusCode
		updated, err := st.UpdateTaskSnapshot(ctx, workspaceID, issueID, snap)
		if err != nil {
			return err
		}
		if statusChanged {
			activityCreated = true
			payload := map[string]any{
				"task_id": updated.ID, "issue_id": updated.IssueID, "issue_identifier": updated.IssueIdentifier,
				"workspace_slug": updated.WorkspaceSlug, "from_status": existing.Status, "to_status": updated.Status,
				"from_category": existing.StatusCategory, "to_category": updated.StatusCategory,
			}
			if err := st.InsertTicketActivity(ctx, updated.TicketID, "system", "", "", "Multica", "task_status_changed", payload); err != nil {
				return err
			}
		}
		out = updated
		return nil
	})
	if err != nil {
		return Task{}, err
	}
	if s.hub != nil && (len(changed) > 0 || activityCreated) {
		payload := map[string]any{
			"ticket_id": out.TicketID, "task_id": out.ID, "issue_id": out.IssueID,
			"workspace_id": out.WorkspaceID, "workspace_slug": out.WorkspaceSlug,
			"changed": changed, "activity_created": activityCreated, "task": out,
			"emitted_at": s.now().UTC().Format(time.RFC3339),
		}
		if raw, merr := json.Marshal(payload); merr == nil {
			s.hub.publish(sseMessage{Event: "ticket_task:updated", TicketID: out.TicketID, Data: raw})
		}
	}
	return out, nil
}

func (s *Service) markTaskIssueDeleted(ctx context.Context, workspaceID, issueID string) error {
	var out Task
	err := s.withTx(ctx, func(st *Store) error {
		task, err := st.MarkTaskIssueDeleted(ctx, workspaceID, issueID)
		if err != nil {
			return err
		}
		payload := map[string]any{"task_id": task.ID, "issue_id": task.IssueID, "issue_identifier": task.IssueIdentifier, "workspace_slug": task.WorkspaceSlug}
		if err := st.InsertTicketActivity(ctx, task.TicketID, "system", "", "", "Multica", "task_issue_deleted", payload); err != nil {
			return err
		}
		out = task
		return nil
	})
	if err != nil {
		return err
	}
	if s.hub != nil {
		payload := map[string]any{"ticket_id": out.TicketID, "task_id": out.ID, "issue_id": out.IssueID, "workspace_id": out.WorkspaceID, "emitted_at": s.now().UTC().Format(time.RFC3339)}
		if raw, merr := json.Marshal(payload); merr == nil {
			s.hub.publish(sseMessage{Event: "ticket_task:issue_deleted", TicketID: out.TicketID, Data: raw})
		}
	}
	return nil
}

func (s *Service) reconcileTicketTasks(ctx context.Context, ticketID string) {
	tasks, err := s.store.ListTasks(ctx, ticketID)
	if err != nil {
		return
	}
	cutoff := s.now().Add(-ticketSnapshotTTL)
	for _, task := range tasks {
		if task.SyncStatus != "synced" || task.LastSyncedAt == "" {
			continue
		}
		t, err := time.Parse(time.RFC3339, task.LastSyncedAt)
		if err == nil && t.After(cutoff) {
			continue
		}
		if _, err := s.syncTaskFromIssue(ctx, task.WorkspaceID, task.IssueID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			slog.Warn("ticket read reconciliation failed", "task_id", task.ID, "error", err)
		}
	}
}

func (h *Handler) handleEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeAPIError(w, apiErr(http.StatusInternalServerError, "sse_unsupported", "streaming is not supported"))
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	p := principalFrom(r.Context())
	client := &sseClient{ch: make(chan sseMessage, 64), principal: p}
	h.hub.add(client)
	defer h.hub.remove(client)
	fmt.Fprint(w, "event: connected\ndata: {\"status\":\"connected\"}\n\n")
	flusher.Flush()
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		case msg, ok := <-client.ch:
			if !ok {
				return
			}
			if msg.CollectionSessionID != "" {
				session, err := h.svc.store.GetCollectionSessionByID(r.Context(), msg.CollectionSessionID)
				if err != nil || session.MemberID != p.Member.ID {
					continue
				}
				fmt.Fprintf(w, "event: %s\ndata: %s\n\n", msg.Event, string(msg.Data))
				flusher.Flush()
				continue
			}
			t, err := h.svc.store.GetTicketByID(r.Context(), msg.TicketID)
			if err != nil {
				continue
			}
			allowed, err := h.svc.canViewTicket(r.Context(), p, t)
			if err != nil || !allowed {
				continue
			}
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", msg.Event, string(msg.Data))
			flusher.Flush()
		}
	}
}

var _ = chi.URLParam
