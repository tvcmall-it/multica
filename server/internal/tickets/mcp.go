package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/multica-ai/multica/server/internal/auth"
	"github.com/multica-ai/multica/server/internal/middleware"
)

const (
	ticketMCPMaxBodyBytes   = 1 << 20
	ticketMCPMaxResultBytes = 60000
	ticketMCPDefaultVersion = "2025-03-26"
)

type ticketRPCRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type ticketRPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type ticketRPCResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *ticketRPCError `json:"error,omitempty"`
}

type ticketMCPTool struct {
	name        string
	write       bool
	description string
	inputSchema map[string]any
}

type ticketMCPServer struct {
	svc *Service
}

// MCPHandler returns the ticket module's dedicated Streamable HTTP MCP endpoint
// handler. Mount it under the existing MCP auth middleware so PAT/OAuth tokens
// are resolved before tool calls.
func (h *Handler) MCPHandler() http.Handler {
	return &ticketMCPServer{svc: h.svc}
}

func ticketMCPTools() []ticketMCPTool {
	str := func(desc string) map[string]any {
		return map[string]any{"type": "string", "description": desc}
	}
	intProp := func(desc string) map[string]any {
		return map[string]any{"type": "integer", "description": desc}
	}
	obj := func(props map[string]any, required ...string) map[string]any {
		schema := map[string]any{"type": "object", "properties": props}
		if len(required) > 0 {
			schema["required"] = required
		}
		return schema
	}
	return []ticketMCPTool{
		{
			name:        "ticket_list",
			description: "List tickets visible to the current ticket member, with optional filters.",
			inputSchema: obj(map[string]any{
				"query":      str("Search ticket title or ticket number."),
				"status":     str("Filter by status: pending, accepted, scheduled, in_progress, launched, deferred."),
				"priority":   str("Filter by priority: p0, p1, p2, p3."),
				"source":     str("Filter by source: business, product, developer, customer, system."),
				"project_id": str("Filter by linked Multica project UUID."),
				"scope":      str("mine or submitted."),
				"limit":      intProp("Maximum results (default 20, max 50)."),
				"offset":     intProp("Pagination offset."),
			}),
		},
		{
			name:        "ticket_get",
			description: "Get a ticket by ticket number (e.g. TKT-101) or UUID, including its linked tasks.",
			inputSchema: obj(map[string]any{
				"ticket": str("Ticket number or UUID."),
			}, "ticket"),
		},
		{
			name:        "ticket_get_timeline",
			description: "Get comments and/or activities for a ticket.",
			inputSchema: obj(map[string]any{
				"ticket": str("Ticket number or UUID."),
				"kind":   str("all, comments, or activity (default all)."),
			}, "ticket"),
		},
		{
			name:        "ticket_get_discussion",
			description: "Get the ticket's shared discussion thread and available agents.",
			inputSchema: obj(map[string]any{
				"ticket": str("Ticket number or UUID."),
			}, "ticket"),
		},
		{
			name:        "ticket_list_tasks",
			description: "List tasks linked to a ticket.",
			inputSchema: obj(map[string]any{
				"ticket": str("Ticket number or UUID."),
			}, "ticket"),
		},
		{
			name:        "ticket_list_projects",
			description: "List Multica projects visible to the current ticket member (useful for creating ticket tasks).",
			inputSchema: obj(map[string]any{}),
		},
		{
			name:        "ticket_list_system_owners",
			description: "List the single responsible active product manager for each active project. When several product managers are bound to a project, the one whose responsible-project order ranks the project first wins (falling back to the next order). Optionally filter by system_id or exact system_name.",
			inputSchema: obj(map[string]any{
				"system_id":   str("Optional Multica project UUID identifying the system."),
				"system_name": str("Optional exact Multica project title identifying the system."),
			}),
		},
		{
			name: "ticket_update",
			description: "Update a ticket's status and/or acceptance note (受理反馈/备注). " +
				"Provide `status` to transition through the ticket workflow (inspect ticket_get available_transitions first), " +
				"`note` to save an acceptance feedback remark (required when moving to deferred, and can be set without a status change), " +
				"and `actual_launched_at` (YYYY-MM-DD) when moving to launched. ",
			write: true,
			inputSchema: obj(map[string]any{
				"ticket":             str("Ticket number or UUID."),
				"status":             str("Target status: accepted, scheduled, in_progress, launched, or deferred."),
				"note":               str("Acceptance note / feedback remark (受理反馈/备注, Markdown supported; required when status is deferred; may be set alone)."),
				"actual_launched_at": str("Actual launch date in YYYY-MM-DD; required when status is launched."),
				"reason":             str("Optional reason recorded on the status-change activity; for deferred it is also saved as acceptance feedback when note is omitted."),
			}, "ticket"),
		},
		{
			name:        "ticket_add_comment",
			description: "Add a formal comment to a ticket as the token owner's ticket identity.",
			write:       true,
			inputSchema: obj(map[string]any{
				"ticket": str("Ticket number or UUID."),
				"body":   str("Comment body (Markdown)."),
			}, "ticket", "body"),
		},
		{
			name:        "ticket_add_discussion_message",
			description: "Post a message into the ticket's shared discussion thread as the token owner's ticket identity. Do not use this to reply to a discussion message delivered to you — return that answer as your final reply; the platform syncs final replies into the discussion automatically.",
			write:       true,
			inputSchema: obj(map[string]any{
				"ticket": str("Ticket number or UUID."),
				"body":   str("Discussion message body (Markdown)."),
			}, "ticket", "body"),
		},
		{
			name:        "ticket_create_task",
			description: "Create a Multica issue in the selected project and link it to the ticket as a task.",
			write:       true,
			inputSchema: obj(map[string]any{
				"ticket":          str("Ticket number or UUID."),
				"project_id":      str("Multica project UUID visible to the ticket member."),
				"title":           str("Task title."),
				"description":     str("Task description (Markdown)."),
				"priority":        str("Issue priority: urgent, high, medium, low, none."),
				"due_date":        str("Due date in YYYY-MM-DD."),
				"assignee_type":   str("member, agent, or squad."),
				"assignee_id":     str("Assignee UUID matching assignee_type."),
				"idempotency_key": str("Optional idempotency key for safe retries."),
			}, "ticket", "project_id", "title"),
		},
	}
}

func (m *ticketMCPServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method_not_allowed"})
		return
	}
	pat, ok := middleware.PersonalAccessTokenFromContext(r.Context())
	if !ok || pat.UserID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}
	if !auth.PATAllowsMCPRead(pat.Scopes) {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "token_scope_denied"})
		return
	}
	ctx := r.Context()
	principal, err := m.svc.Authenticate(ctx, pat.UserID)
	if err != nil {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "ticket_member_required"})
		return
	}

	body, err := io.ReadAll(io.LimitReader(r.Body, ticketMCPMaxBodyBytes+1))
	if err != nil {
		writeTicketRPC(w, ticketRPCResponse{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &ticketRPCError{Code: -32700, Message: "failed to read request body"}})
		return
	}
	if len(body) > ticketMCPMaxBodyBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": "request_too_large"})
		return
	}
	trimmed := strings.TrimSpace(string(body))
	if trimmed == "" {
		writeTicketRPC(w, ticketRPCResponse{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &ticketRPCError{Code: -32700, Message: "parse error"}})
		return
	}
	var requests []ticketRPCRequest
	batch := strings.HasPrefix(trimmed, "[")
	if batch {
		if err := json.Unmarshal(body, &requests); err != nil || len(requests) == 0 {
			writeTicketRPC(w, ticketRPCResponse{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &ticketRPCError{Code: -32700, Message: "parse error"}})
			return
		}
	} else {
		var one ticketRPCRequest
		if err := json.Unmarshal(body, &one); err != nil {
			writeTicketRPC(w, ticketRPCResponse{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &ticketRPCError{Code: -32700, Message: "parse error"}})
			return
		}
		requests = []ticketRPCRequest{one}
	}
	client := middleware.MCPClientLabelFromContext(ctx)
	if client == "" {
		client = pat.ClientName
	}
	resp := make([]ticketRPCResponse, 0, len(requests))
	for _, req := range requests {
		if out, notify := m.dispatch(ctx, principal, pat, client, req); !notify {
			resp = append(resp, out)
		}
	}
	if len(resp) == 0 {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	if batch {
		writeJSON(w, http.StatusOK, resp)
		return
	}
	writeTicketRPC(w, resp[0])
}

func writeTicketRPC(w http.ResponseWriter, resp ticketRPCResponse) {
	writeJSON(w, http.StatusOK, resp)
}

func (m *ticketMCPServer) dispatch(
	ctx context.Context,
	p Principal,
	pat middleware.PATAuth,
	client string,
	req ticketRPCRequest,
) (ticketRPCResponse, bool) {
	resp := ticketRPCResponse{JSONRPC: "2.0", ID: req.ID}
	notify := len(req.ID) == 0 || string(req.ID) == "null"
	switch req.Method {
	case "initialize":
		var params struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(req.Params, &params)
		version := ticketMCPDefaultVersion
		switch strings.TrimSpace(params.ProtocolVersion) {
		case "2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25":
			version = strings.TrimSpace(params.ProtocolVersion)
		}
		resp.Result = map[string]any{
			"protocolVersion": version,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "multica-tickets", "version": "1.0.0"},
			"instructions": "These tools operate on the Multica ticket system (separate from Multica workspace issues). " +
				"Use ticket_get/ticket_list to read tickets, ticket_get_discussion for discussion threads, ticket_update to change status or acceptance notes, and ticket_create_task to turn agreed work into a linked Multica issue. " +
				"All calls run with the token owner's ticket membership and permissions.",
		}
	case "ping":
		resp.Result = map[string]any{}
	case "tools/list":
		tools := make([]map[string]any, 0)
		for _, tool := range ticketMCPTools() {
			if tool.write && !auth.PATAllowsMCPWrite(pat.Scopes) {
				continue
			}
			tools = append(tools, map[string]any{
				"name":        tool.name,
				"description": tool.description,
				"inputSchema": tool.inputSchema,
				"annotations": map[string]any{
					"readOnlyHint":    !tool.write,
					"destructiveHint": false,
					"idempotentHint":  !tool.write,
					"openWorldHint":   false,
				},
			})
		}
		resp.Result = map[string]any{"tools": tools}
	case "tools/call":
		var params struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &params); err != nil || strings.TrimSpace(params.Name) == "" {
			resp.Error = &ticketRPCError{Code: -32602, Message: "invalid params: tool name is required"}
			break
		}
		if params.Arguments == nil {
			params.Arguments = map[string]any{}
		}
		resp.Result = m.executeTool(ctx, p, pat, client, params.Name, params.Arguments)
	default:
		if strings.HasPrefix(req.Method, "notifications/") {
			return resp, true
		}
		resp.Error = &ticketRPCError{Code: -32601, Message: fmt.Sprintf("method not found: %s", req.Method)}
	}
	return resp, notify
}

func (m *ticketMCPServer) executeTool(
	ctx context.Context,
	p Principal,
	pat middleware.PATAuth,
	client, name string,
	args map[string]any,
) map[string]any {
	var spec *ticketMCPTool
	for _, tool := range ticketMCPTools() {
		if tool.name == name {
			t := tool
			spec = &t
			break
		}
	}
	if spec == nil {
		return ticketMCPToolError(fmt.Sprintf("unknown tool: %s", name))
	}
	if spec.write && !auth.PATAllowsMCPWrite(pat.Scopes) {
		slog.WarnContext(ctx, "tickets mcp: write tool denied by scope",
			"user_id", pat.UserID, "tool", name, "client", client)
		return ticketMCPToolError(fmt.Sprintf("tool %q requires mcp:write scope; this token is read-only", name))
	}
	payload, err := m.callTool(ctx, p, name, args)
	if err != nil {
		var apiErr *APIError
		msg := err.Error()
		if errors.As(err, &apiErr) {
			msg = apiErr.Message
		}
		slog.InfoContext(ctx, "tickets mcp: tool call failed",
			"user_id", pat.UserID, "member_id", p.Member.ID, "tool", name, "client", client, "error", msg)
		return ticketMCPToolError(msg)
	}
	slog.InfoContext(ctx, "tickets mcp: tool call",
		"user_id", pat.UserID, "member_id", p.Member.ID, "tool", name, "client", client)
	encoded, marshalErr := json.Marshal(payload)
	if marshalErr != nil {
		return ticketMCPToolError("failed to encode tool result")
	}
	if len(encoded) > ticketMCPMaxResultBytes {
		return ticketMCPToolError("result exceeds the MCP text budget; narrow the request")
	}
	return map[string]any{
		"content": []map[string]any{{"type": "text", "text": string(encoded)}},
	}
}

func ticketMCPToolError(msg string) map[string]any {
	return map[string]any{
		"content": []map[string]any{{"type": "text", "text": msg}},
		"isError": true,
	}
}

func (m *ticketMCPServer) callTool(ctx context.Context, p Principal, name string, args map[string]any) (any, error) {
	strArg := func(key string) string {
		v, _ := args[key].(string)
		return strings.TrimSpace(v)
	}
	intArg := func(key string, fallback int) int {
		switch v := args[key].(type) {
		case float64:
			return int(v)
		case int:
			return v
		default:
			return fallback
		}
	}
	switch name {
	case "ticket_list":
		limit := intArg("limit", 20)
		if limit <= 0 || limit > 50 {
			limit = 20
		}
		items, total, err := m.svc.ListTickets(ctx, p, TicketFilters{
			Status:    strArg("status"),
			Priority:  strArg("priority"),
			Source:    strArg("source"),
			ProjectID: strArg("project_id"),
			Query:     strArg("query"),
			Scope:     strArg("scope"),
			Limit:     limit,
			Offset:    intArg("offset", 0),
		})
		if err != nil {
			return nil, err
		}
		return map[string]any{"items": items, "total": total}, nil
	case "ticket_get":
		return m.svc.GetTicket(ctx, p, strArg("ticket"))
	case "ticket_get_timeline":
		messages, activities, err := m.svc.Timeline(ctx, p, strArg("ticket"), strArg("kind"))
		if err != nil {
			return nil, err
		}
		return map[string]any{"messages": messages, "activities": activities}, nil
	case "ticket_get_discussion":
		return m.svc.GetDiscussion(ctx, p, strArg("ticket"))
	case "ticket_list_tasks":
		tasks, err := m.svc.ListTasks(ctx, p, strArg("ticket"))
		if err != nil {
			return nil, err
		}
		return map[string]any{"items": tasks}, nil
	case "ticket_list_projects":
		projects, err := m.svc.ListProjects(ctx, p)
		if err != nil {
			return nil, err
		}
		return map[string]any{"items": projects}, nil
	case "ticket_list_system_owners":
		return m.svc.ListSystemOwners(ctx, p, strArg("system_id"), strArg("system_name"))
	case "ticket_update":
		ref := strArg("ticket")
		status := strArg("status")
		note := strArg("note")
		if note == "" {
			note = strArg("acceptance_feedback")
		}
		if note == "" {
			note = strArg("remark")
		}
		if status == "" && note == "" {
			return nil, badRequest("nothing_to_update", "provide status and/or note to update")
		}
		if status != "" {
			ticket, err := m.svc.TransitionTicket(ctx, p, ref, TransitionInput{
				To:                 status,
				AcceptanceFeedback: note,
				ActualLaunchedAt:   strArg("actual_launched_at"),
				Reason:             strArg("reason"),
			})
			if err != nil {
				return nil, err
			}
			return map[string]any{"ticket": ticket}, nil
		}
		feedback := note
		ticket, err := m.svc.UpdateTicket(ctx, p, ref, UpdateTicketInput{AcceptanceFeedback: &feedback})
		if err != nil {
			return nil, err
		}
		return map[string]any{"ticket": ticket}, nil
	case "ticket_add_comment":
		msg, err := m.svc.CreateMessage(ctx, p, strArg("ticket"), MessageInput{Body: strArg("body")})
		if err != nil {
			return nil, err
		}
		return map[string]any{"message": msg}, nil
	case "ticket_add_discussion_message":
		state, err := m.svc.PostDiscussionMessage(ctx, p, strArg("ticket"), DiscussionPostInput{Body: strArg("body")})
		if err != nil {
			return nil, err
		}
		return state, nil
	case "ticket_create_task":
		ref := strArg("ticket")
		idem := strArg("idempotency_key")
		if idem == "" {
			idem = uuid.NewString()
		}
		task, err := m.svc.AddTaskFromNewIssue(ctx, p, ref, NewIssueTaskInput{
			ProjectID:    strArg("project_id"),
			Title:        strArg("title"),
			Description:  strArg("description"),
			Priority:     strArg("priority"),
			AssigneeType: strArg("assignee_type"),
			AssigneeID:   strArg("assignee_id"),
			DueDate:      strArg("due_date"),
		}, idem)
		if err != nil {
			return nil, err
		}
		return map[string]any{"task": task}, nil
	default:
		return nil, fmt.Errorf("unknown tool: %s", name)
	}
}
