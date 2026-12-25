package tickets

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/multica-ai/multica/server/internal/auth"
	"github.com/multica-ai/multica/server/internal/middleware"
)

func ticketMCPRequest(t *testing.T, handler http.Handler, userID string, scopes []string, payload any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/tickets/v1/mcp", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req = req.WithContext(middleware.WithPersonalAccessToken(req.Context(), middleware.PATAuth{
		UserID: userID,
		Scopes: scopes,
	}))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func decodeTicketMCPResult(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("MCP status = %d body=%s", rec.Code, rec.Body.String())
	}
	var envelope struct {
		Result map[string]any `json:"result"`
		Error  map[string]any `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode MCP response: %v body=%s", err, rec.Body.String())
	}
	if len(envelope.Error) > 0 {
		t.Fatalf("unexpected MCP error: %v", envelope.Error)
	}
	return envelope.Result
}

func ticketMCPToolText(t *testing.T, result map[string]any) string {
	t.Helper()
	content, ok := result["content"].([]any)
	if !ok || len(content) == 0 {
		t.Fatalf("missing tool content: %v", result)
	}
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	return text
}

func TestTicketMCPEndpoint(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "MCP ticket", Description: "ticket body", Type: "feature", Priority: "p2", Source: "business",
	})
	if err != nil {
		t.Fatal(err)
	}
	handler := NewHandler(Deps{Pool: testPool}).MCPHandler()
	readWrite := []string{auth.PATScopeMCPRead, auth.PATScopeMCPWrite}
	readOnly := []string{auth.PATScopeMCPRead}

	initRec := ticketMCPRequest(t, handler, env.userID, readWrite, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "initialize",
		"params": map[string]any{"protocolVersion": "2025-03-26"},
	})
	initResult := decodeTicketMCPResult(t, initRec)
	info, _ := initResult["serverInfo"].(map[string]any)
	if info["name"] != "multica-tickets" {
		t.Fatalf("unexpected serverInfo: %v", initResult)
	}

	listRec := ticketMCPRequest(t, handler, env.userID, readOnly, map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/list",
	})
	listResult := decodeTicketMCPResult(t, listRec)
	tools, _ := listResult["tools"].([]any)
	foundGet, foundCreate := false, false
	for _, item := range tools {
		tool, _ := item.(map[string]any)
		switch tool["name"] {
		case "ticket_get":
			foundGet = true
		case "ticket_create_task":
			foundCreate = true
		}
	}
	if !foundGet || foundCreate {
		t.Fatalf("read-only tools list mismatch: get=%v create=%v tools=%v", foundGet, foundCreate, tools)
	}

	getRec := ticketMCPRequest(t, handler, env.userID, readOnly, map[string]any{
		"jsonrpc": "2.0", "id": 3, "method": "tools/call",
		"params": map[string]any{"name": "ticket_get", "arguments": map[string]any{"ticket": ticket.TicketNumber}},
	})
	getText := ticketMCPToolText(t, decodeTicketMCPResult(t, getRec))
	if !strings.Contains(getText, "MCP ticket") || !strings.Contains(getText, ticket.TicketNumber) {
		t.Fatalf("ticket_get payload missing ticket: %s", getText)
	}

	deniedRec := ticketMCPRequest(t, handler, env.userID, readOnly, map[string]any{
		"jsonrpc": "2.0", "id": 4, "method": "tools/call",
		"params": map[string]any{"name": "ticket_add_discussion_message", "arguments": map[string]any{
			"ticket": ticket.TicketNumber, "body": "read-only should fail",
		}},
	})
	denied := decodeTicketMCPResult(t, deniedRec)
	if denied["isError"] != true {
		t.Fatalf("expected read-only write denial: %v", denied)
	}

	discussRec := ticketMCPRequest(t, handler, env.userID, readWrite, map[string]any{
		"jsonrpc": "2.0", "id": 5, "method": "tools/call",
		"params": map[string]any{"name": "ticket_add_discussion_message", "arguments": map[string]any{
			"ticket": ticket.TicketNumber, "body": "from ticket MCP",
		}},
	})
	discussResult := decodeTicketMCPResult(t, discussRec)
	if discussResult["isError"] == true {
		t.Fatalf("discussion tool failed: %v", discussResult)
	}
	state, err := env.svc.GetDiscussion(ctx, env.owner, ticket.ID)
	if err != nil || len(state.Items) != 1 || state.Items[0].Body != "from ticket MCP" {
		t.Fatalf("MCP discussion message not persisted: %+v err=%v", state, err)
	}

	outsiderRec := ticketMCPRequest(t, handler, uuid.NewString(), readWrite, map[string]any{
		"jsonrpc": "2.0", "id": 6, "method": "tools/list",
	})
	if outsiderRec.Code != http.StatusForbidden {
		t.Fatalf("non-ticket-member status = %d body=%s", outsiderRec.Code, outsiderRec.Body.String())
	}
}

func TestTicketMCPUpdateStatusAndNote(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "MCP update ticket", Description: "needs review", Type: "feature", Priority: "p2", Source: "business",
	})
	if err != nil {
		t.Fatal(err)
	}
	handler := NewHandler(Deps{Pool: testPool}).MCPHandler()
	readWrite := []string{auth.PATScopeMCPRead, auth.PATScopeMCPWrite}
	readOnly := []string{auth.PATScopeMCPRead}

	listRec := ticketMCPRequest(t, handler, env.userID, readOnly, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/list",
	})
	listResult := decodeTicketMCPResult(t, listRec)
	tools, _ := listResult["tools"].([]any)
	for _, item := range tools {
		tool, _ := item.(map[string]any)
		if tool["name"] == "ticket_update" {
			t.Fatal("read-only tools list must not expose ticket_update")
		}
	}

	deniedRec := ticketMCPRequest(t, handler, env.userID, readOnly, map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{"name": "ticket_update", "arguments": map[string]any{
			"ticket": ticket.TicketNumber, "status": "deferred", "note": "read-only should fail",
		}},
	})
	if denied := decodeTicketMCPResult(t, deniedRec); denied["isError"] != true {
		t.Fatalf("expected read-only update denial: %v", denied)
	}

	emptyRec := ticketMCPRequest(t, handler, env.userID, readWrite, map[string]any{
		"jsonrpc": "2.0", "id": 3, "method": "tools/call",
		"params": map[string]any{"name": "ticket_update", "arguments": map[string]any{
			"ticket": ticket.TicketNumber,
		}},
	})
	if empty := decodeTicketMCPResult(t, emptyRec); empty["isError"] != true {
		t.Fatalf("expected nothing_to_update error: %v", empty)
	}

	deferRec := ticketMCPRequest(t, handler, env.userID, readWrite, map[string]any{
		"jsonrpc": "2.0", "id": 4, "method": "tools/call",
		"params": map[string]any{"name": "ticket_update", "arguments": map[string]any{
			"ticket": ticket.TicketNumber, "status": "deferred", "note": "信息不足，暂不受理", "reason": "missing context",
		}},
	})
	deferText := ticketMCPToolText(t, decodeTicketMCPResult(t, deferRec))
	if !strings.Contains(deferText, `"status":"deferred"`) || !strings.Contains(deferText, "信息不足，暂不受理") {
		t.Fatalf("deferred update missing fields: %s", deferText)
	}
	got, err := env.svc.GetTicket(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != TicketStatusDeferred || got.AcceptanceFeedback != "信息不足，暂不受理" {
		t.Fatalf("deferred update not persisted: status=%s feedback=%q", got.Status, got.AcceptanceFeedback)
	}

	noteRec := ticketMCPRequest(t, handler, env.userID, readWrite, map[string]any{
		"jsonrpc": "2.0", "id": 5, "method": "tools/call",
		"params": map[string]any{"name": "ticket_update", "arguments": map[string]any{
			"ticket": ticket.TicketNumber, "note": "已补充受理备注",
		}},
	})
	noteText := ticketMCPToolText(t, decodeTicketMCPResult(t, noteRec))
	if !strings.Contains(noteText, "已补充受理备注") {
		t.Fatalf("note-only update missing feedback: %s", noteText)
	}
	got, err = env.svc.GetTicket(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != TicketStatusDeferred || got.AcceptanceFeedback != "已补充受理备注" {
		t.Fatalf("note-only update not persisted: status=%s feedback=%q", got.Status, got.AcceptanceFeedback)
	}
}
