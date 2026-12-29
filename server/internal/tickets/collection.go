package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const agentRunTargetCollection = "collection"

// collectionConfirmMarker is emitted by the requirement collector when it has
// enough information to create the ticket. The backend strips it from the
// transcript and uses it to auto-create the ticket.
const collectionConfirmMarker = "[[TICKET_CONFIRMED]]"

func stripCollectionConfirmMarker(body string) string {
	body = strings.ReplaceAll(body, collectionConfirmMarker, "")
	if idx := strings.LastIndex(body, "[["); idx >= 0 {
		if strings.HasPrefix(collectionConfirmMarker, body[idx:]) {
			body = body[:idx]
		}
	}
	return strings.TrimRight(body, " \t\r\n")
}

type CollectionSession struct {
	ID            string `json:"id"`
	MemberID      string `json:"member_id"`
	AgentID       string `json:"agent_id"`
	WorkspaceID   string `json:"workspace_id"`
	ActorUserID   string `json:"actor_user_id"`
	ChatSessionID string `json:"chat_session_id"`
	Status        string `json:"status"`
	TicketID      string `json:"ticket_id,omitempty"`
	CreatedAt     string `json:"created_at"`
	UpdatedAt     string `json:"updated_at"`
}

type CollectionMessage struct {
	ID              string                     `json:"id"`
	SessionID       string                     `json:"session_id"`
	AuthorType      string                     `json:"author_type"`
	AuthorMemberID  string                     `json:"author_member_id,omitempty"`
	AuthorAgentID   string                     `json:"author_agent_id,omitempty"`
	AuthorName      string                     `json:"author_name"`
	AuthorAvatarURL string                     `json:"author_avatar_url,omitempty"`
	Body            string                     `json:"body"`
	QuickActions    []protocol.ChatQuickAction `json:"quick_actions,omitempty"`
	Status          string                     `json:"status"`
	Error           string                     `json:"error,omitempty"`
	CreatedAt       string                     `json:"created_at"`
	UpdatedAt       string                     `json:"updated_at"`
}

type CollectionRun struct {
	ID               string `json:"id"`
	SessionID        string `json:"session_id"`
	AgentID          string `json:"agent_id"`
	WorkspaceID      string `json:"workspace_id"`
	ActorUserID      string `json:"actor_user_id"`
	ChatSessionID    string `json:"chat_session_id"`
	ChatTaskID       string `json:"chat_task_id,omitempty"`
	TriggerMessageID string `json:"trigger_message_id,omitempty"`
	ReplyMessageID   string `json:"reply_message_id,omitempty"`
	Status           string `json:"status"`
	Error            string `json:"error,omitempty"`
	CreatedAt        string `json:"created_at"`
	UpdatedAt        string `json:"updated_at"`
}

type CollectionAgent struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	AvatarURL   string `json:"avatar_url,omitempty"`
}

type CollectionState struct {
	Session    *CollectionSession  `json:"session,omitempty"`
	Agent      *CollectionAgent    `json:"agent,omitempty"`
	Items      []CollectionMessage `json:"items"`
	Configured bool                `json:"configured"`
	ErrorCode  string              `json:"error_code,omitempty"`
	Issue      string              `json:"issue,omitempty"`
}

type CollectionMessageInput struct {
	Body string `json:"body"`
}

func (s *Service) prepareCollectionAgent(ctx context.Context) (db.Agent, string, AgentSettings, error) {
	settings, err := s.loadAgentSettingsRecord(ctx)
	if err != nil {
		return db.Agent{}, "", settings, err
	}
	agentID := strings.TrimSpace(settings.RequirementCollectorAgentID)
	if strings.TrimSpace(settings.WorkspaceID) == "" || agentID == "" {
		return db.Agent{}, "", settings, badRequest("requirement_collector_not_configured", "requirement collector agent is not configured")
	}
	if !looksLikeUUID(agentID) {
		return db.Agent{}, "", settings, badRequest("requirement_collector_not_configured", "requirement collector agent is not configured")
	}
	if len(settings.Allowlist) > 0 && !contains(settings.Allowlist, agentID) {
		return db.Agent{}, "", settings, forbidden("requirement_collector_not_allowed", "requirement collector agent is not allowed for tickets")
	}
	agent, err := s.queries.GetAgent(ctx, util.MustParseUUID(agentID))
	if errors.Is(err, pgx.ErrNoRows) {
		return db.Agent{}, "", settings, badRequest("requirement_collector_not_found", "requirement collector agent was not found")
	}
	if err != nil {
		return db.Agent{}, "", settings, err
	}
	if uuidOrEmpty(agent.WorkspaceID) != settings.WorkspaceID {
		return db.Agent{}, "", settings, badRequest("requirement_collector_workspace_mismatch", "requirement collector agent does not belong to the configured workspace")
	}
	if agent.ArchivedAt.Valid {
		return db.Agent{}, "", settings, badRequest("requirement_collector_archived", "requirement collector agent is archived")
	}
	if !agent.RuntimeID.Valid {
		return db.Agent{}, "", settings, badRequest("requirement_collector_no_runtime", "requirement collector agent has no runtime")
	}
	actorUserID := strings.TrimSpace(settings.ActorUserID)
	if actorUserID == "" {
		actorUserID = uuidOrEmpty(agent.OwnerID)
	}
	if actorUserID == "" || !looksLikeUUID(actorUserID) {
		return db.Agent{}, "", settings, badRequest("agent_settings_invalid", "ticket agent service account is not configured")
	}
	isMember, err := s.store.IsWorkspaceMember(ctx, settings.WorkspaceID, actorUserID)
	if err != nil {
		return db.Agent{}, "", settings, err
	}
	if !isMember {
		return db.Agent{}, "", settings, badRequest("agent_settings_invalid", "ticket agent service account is not a member of the configured workspace")
	}
	// The collector agent is selected by a ticket owner/admin in settings and
	// is only ever used for this single-purpose conversation. Treat that
	// configuration as authorization for the ticket service account instead of
	// requiring a separate Multica invocation target, which would otherwise make
	// a private or newly created agent unusable as the requirement collector.
	return agent, actorUserID, settings, nil
}

func collectionAgentInfo(agent db.Agent) *CollectionAgent {
	info := &CollectionAgent{
		ID:          uuidOrEmpty(agent.ID),
		Name:        agent.Name,
		Description: agent.Description,
	}
	if agent.AvatarUrl.Valid {
		info.AvatarURL = agent.AvatarUrl.String
	}
	return info
}

func collectionSetupErrorState(err error) (CollectionState, bool) {
	var api *APIError
	if errors.As(err, &api) {
		return CollectionState{
			Items:      []CollectionMessage{},
			Configured: false,
			ErrorCode:  api.Code,
			Issue:      api.Message,
		}, true
	}
	return CollectionState{}, false
}

func (s *Service) collectionStateForSession(ctx context.Context, session CollectionSession, agent *db.Agent, configured bool) (CollectionState, error) {
	if session.Status == "active" || session.Status == "committed" {
		if _, err := s.reconcileCollectionRuns(ctx, session.ID); err != nil {
			slog.Warn("ticket collection reconcile failed", "session_id", session.ID, "error", err)
		}
		if updated, err := s.store.GetCollectionSessionByID(ctx, session.ID); err == nil {
			session = updated
			configured = session.Status == "active" || session.Status == "committed"
		}
	}
	items, err := s.store.ListCollectionMessages(ctx, session.ID, 200)
	if err != nil {
		return CollectionState{}, err
	}
	var info *CollectionAgent
	if agent != nil {
		info = collectionAgentInfo(*agent)
	} else if loaded, err := s.queries.GetAgent(ctx, util.MustParseUUID(session.AgentID)); err == nil {
		info = collectionAgentInfo(loaded)
	} else {
		info = &CollectionAgent{ID: session.AgentID, Name: "需求收集智能体"}
	}
	sessionCopy := session
	return CollectionState{
		Session:    &sessionCopy,
		Agent:      info,
		Items:      items,
		Configured: configured,
	}, nil
}

func (s *Service) createCollectionChatSession(ctx context.Context, p Principal, agent db.Agent, workspaceID, actorUserID string) (db.ChatSession, error) {
	workspaceUUID := util.MustParseUUID(workspaceID)
	actorUUID := util.MustParseUUID(actorUserID)
	return s.queries.CreateChatSession(ctx, db.CreateChatSessionParams{
		WorkspaceID:  workspaceUUID,
		AgentID:      agent.ID,
		CreatorID:    actorUUID,
		Title:        "工单需求收集",
		IsAgentIntro: false,
		ProjectID:    pgtype.UUID{},
		ID:           dbid.NewV7(),
	})
}

func (s *Service) collectionChatSessionActive(ctx context.Context, session CollectionSession, workspaceID, agentID, actorUserID string) bool {
	if !looksLikeUUID(session.ChatSessionID) {
		return false
	}
	existing, err := s.queries.GetChatSessionInWorkspace(ctx, db.GetChatSessionInWorkspaceParams{
		ID:          util.MustParseUUID(session.ChatSessionID),
		WorkspaceID: util.MustParseUUID(workspaceID),
	})
	if err != nil || existing.Status != "active" {
		return false
	}
	return uuidOrEmpty(existing.AgentID) == agentID && uuidOrEmpty(existing.CreatorID) == actorUserID
}

func (s *Service) createCollectionSession(ctx context.Context, p Principal, agent db.Agent, workspaceID, actorUserID string) (CollectionSession, error) {
	chatSession, err := s.createCollectionChatSession(ctx, p, agent, workspaceID, actorUserID)
	if err != nil {
		return CollectionSession{}, fmt.Errorf("create collection chat session: %w", err)
	}
	session, err := s.store.CreateCollectionSession(ctx, p.Member.ID, uuidOrEmpty(agent.ID), workspaceID, actorUserID, uuidOrEmpty(chatSession.ID))
	if err != nil {
		// A concurrent request may have created the active session first.
		if existing, getErr := s.store.GetActiveCollectionSession(ctx, p.Member.ID); getErr == nil {
			return existing, nil
		}
		return CollectionSession{}, err
	}
	return session, nil
}

func (s *Service) GetOrCreateCollectionSession(ctx context.Context, p Principal) (CollectionState, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return CollectionState{}, err
	}
	agent, actorUserID, settings, err := s.prepareCollectionAgent(ctx)
	if err != nil {
		if state, ok := collectionSetupErrorState(err); ok {
			return state, nil
		}
		return CollectionState{}, err
	}
	agentID := uuidOrEmpty(agent.ID)
	session, err := s.store.GetActiveCollectionSession(ctx, p.Member.ID)
	if err == nil {
		if session.AgentID == agentID && session.WorkspaceID == settings.WorkspaceID && session.ActorUserID == actorUserID &&
			s.collectionChatSessionActive(ctx, session, settings.WorkspaceID, agentID, actorUserID) {
			return s.collectionStateForSession(ctx, session, &agent, true)
		}
		if cancelErr := s.store.CancelCollectionSession(ctx, session.ID); cancelErr != nil {
			return CollectionState{}, cancelErr
		}
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return CollectionState{}, err
	}
	session, err = s.createCollectionSession(ctx, p, agent, settings.WorkspaceID, actorUserID)
	if err != nil {
		return CollectionState{}, err
	}
	return s.collectionStateForSession(ctx, session, &agent, true)
}

func (s *Service) loadOwnedCollectionSession(ctx context.Context, p Principal, sessionID string) (CollectionSession, error) {
	sessionID = strings.TrimSpace(sessionID)
	if !looksLikeUUID(sessionID) {
		return CollectionSession{}, notFound("collection_session_not_found", "collection session not found")
	}
	session, err := s.store.GetCollectionSessionByID(ctx, sessionID)
	if errors.Is(err, pgx.ErrNoRows) {
		return CollectionSession{}, notFound("collection_session_not_found", "collection session not found")
	}
	if err != nil {
		return CollectionSession{}, err
	}
	if session.MemberID != p.Member.ID {
		return CollectionSession{}, notFound("collection_session_not_found", "collection session not found")
	}
	return session, nil
}

func (s *Service) GetTicketCollectionSession(ctx context.Context, p Principal, ref string) (CollectionState, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return CollectionState{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return CollectionState{}, err
	}
	session, err := s.store.GetCommittedCollectionSessionByTicket(ctx, t.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return CollectionState{Items: []CollectionMessage{}, Configured: true}, nil
	}
	if err != nil {
		return CollectionState{}, err
	}
	return s.collectionStateForSession(ctx, session, nil, true)
}

func (h *Handler) handleGetTicketCollectionSession(w http.ResponseWriter, r *http.Request) {
	state, err := h.svc.GetTicketCollectionSession(r.Context(), principalFrom(r.Context()), chiURLParam(r, "ref"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (s *Service) GetCollectionSession(ctx context.Context, p Principal, sessionID string) (CollectionState, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return CollectionState{}, err
	}
	session, err := s.loadOwnedCollectionSession(ctx, p, sessionID)
	if err != nil {
		return CollectionState{}, err
	}
	configured := session.Status == "active" || session.Status == "committed"
	return s.collectionStateForSession(ctx, session, nil, configured)
}

func buildCollectionPrompt(memberName string, history []CollectionMessage, latest string) string {
	var b strings.Builder
	b.WriteString("你是工单系统配置的需求收集智能体。你的唯一任务是通过对话帮助提报人把需求收集完整、澄清成一张可受理的工单，并在用户明确确认后由系统自动创建工单。\n\n")
	b.WriteString("重要规则：\n")
	b.WriteString("- 工单数据属于独立工单系统，不在当前 Multica 工作区中。不要使用 Multica CLI、工作区搜索或读取工作区文档来查找工单；你当前还没有工单编号。\n")
	b.WriteString("- 不要调用 ticket_create、ticket_create_task、ticket_update、ticket_add_discussion_message 等工单工具；工单创建由系统根据你的确认回复自动完成。\n")
	b.WriteString("- 通过少量、聚焦的问题澄清：业务背景与痛点、具体诉求、范围边界、期望结果与验收标准、影响范围/优先级、期望上线时间、现有替代方案等；不要重复询问用户已经回答过的信息。\n")
	b.WriteString("- 对话流程：\n")
	b.WriteString("  1. 信息收集完整后，先输出结构化需求摘要并询问用户是否确认创建（请用户回复「确认创建」或直接提出修改）。这一步不要输出确认标记。\n")
	b.WriteString("  2. 只有用户明确确认创建（例如回复「确认创建」「确认提交」「可以创建」等）后，才输出最终标准化工单摘要，并在摘要最后单独一行输出确认标记：[[TICKET_CONFIRMED]]。系统检测到该标记后会自动创建工单，用户不需要点击任何按钮。\n")
	b.WriteString("- 最终标准化工单摘要请使用简洁结构，第一行给出标题，例如：\n")
	b.WriteString("  标题：一句话概括工单（不超过 60 字）\n")
	b.WriteString("  所属系统：...\n  核心诉求：...\n  期望达成效果：...\n  优先级：高/中/低\n  补充备注：...\n")
	b.WriteString("- 不要在回复中提及「确认创建工单」按钮，也不要描述或引用确认标记本身；在最终确认前可以请用户回复「确认创建」。\n")
	b.WriteString("- 默认使用简体中文，用清晰、简洁的 Markdown 输出；如果用户使用其他语言则跟随用户语言。\n\n")
	b.WriteString("## 最近对话\n")
	recent := make([]CollectionMessage, 0, len(history))
	for _, m := range history {
		if m.Status == "complete" && strings.TrimSpace(m.Body) != "" {
			recent = append(recent, m)
		}
	}
	if len(recent) > 12 {
		recent = recent[len(recent)-12:]
	}
	if len(recent) == 0 {
		b.WriteString("（暂无历史消息）\n")
	}
	for _, m := range recent {
		fmt.Fprintf(&b, "- %s：%s\n", m.AuthorName, truncateText(strings.TrimSpace(m.Body), 1200))
	}
	fmt.Fprintf(&b, "\n## 提报人本次发言（%s）\n", memberName)
	b.WriteString(truncateText(strings.TrimSpace(latest), 6000))
	b.WriteString("\n\n请直接回复，系统会自动把这条回复同步到需求收集对话中。")
	return b.String()
}

// buildAutomaticCollectionPrompt lets the collector decide when the request is
// complete. The marker is emitted immediately once the required fields are
// available, so the reporter does not need to send a separate confirmation.
func buildAutomaticCollectionPrompt(memberName string, history []CollectionMessage, latest, existingTicketNumber string) string {
	var b strings.Builder
	if existingTicketNumber != "" {
		fmt.Fprintf(&b, "You are the ticket requirement collection agent. Ticket %s has already been created from this conversation; keep helping the reporter refine it. Respond in Simplified Chinese unless the reporter uses another language.\n\n", existingTicketNumber)
		b.WriteString("If the reporter asks to change the ticket, confirm the details and output the complete updated ticket summary covering these fields: 标题, 所属系统, 核心诉求, 期望达成效果, 影响范围, 优先级, 期望上线时间, 补充备注. Follow the ticket collection agent's required template: plain 标题/所属系统/优先级/期望上线时间 lines followed by Markdown sections, with no Markdown tables. Then output [[TICKET_CONFIRMED]] on its own final line. The system will update the existing ticket instead of creating a new one.\n")
		b.WriteString("If the reporter is only asking a question or adding context without changing the ticket, answer normally and do not output the summary or [[TICKET_CONFIRMED]].\n")
		b.WriteString("Never mention the marker, a confirmation button, or a required confirmation reply. Do not call ticket tools.\n\n")
	} else {
		b.WriteString("You are the ticket requirement collection agent. Help the reporter turn the request into a complete ticket. Respond in Simplified Chinese unless the reporter uses another language.\n\n")
		b.WriteString("Do not ask the reporter to confirm ticket creation. Ask focused follow-up questions only when information is missing. The minimum complete request has a clear title or core request, expected outcome or acceptance criteria, impact scope, and priority. The expected launch date may be inferred or defaulted by the system.\n")
		b.WriteString("When the minimum information is complete, output the final summary following the ticket collection agent's required template (plain 标题/所属系统/优先级/期望上线时间 lines followed by Markdown sections, with no Markdown tables) covering these fields: 标题, 所属系统, 核心诉求, 期望达成效果, 影响范围, 优先级, 期望上线时间, 补充备注. Then output [[TICKET_CONFIRMED]] on its own final line. The system will create the ticket immediately.\n")
		b.WriteString("Never mention the marker, a confirmation button, or a required confirmation reply. Do not call ticket tools.\n\n")
	}
	b.WriteString("Recent conversation:\n")
	count := 0
	for _, message := range history {
		body := strings.TrimSpace(message.Body)
		if message.Status != "complete" || body == "" {
			continue
		}
		fmt.Fprintf(&b, "- %s: %s\n", message.AuthorName, truncateText(body, 1200))
		count++
	}
	if count == 0 {
		b.WriteString("(no previous messages)\n")
	}
	fmt.Fprintf(&b, "\nReporter %s says:\n%s", memberName, truncateText(strings.TrimSpace(latest), 6000))
	return b.String()
}

func (s *Service) PostCollectionMessage(ctx context.Context, p Principal, sessionID string, in CollectionMessageInput) (CollectionState, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return CollectionState{}, err
	}
	session, err := s.loadOwnedCollectionSession(ctx, p, sessionID)
	if err != nil {
		return CollectionState{}, err
	}
	if session.Status != "active" && session.Status != "committed" {
		return CollectionState{}, conflict("collection_session_closed", "collection session is no longer active")
	}
	body := strings.TrimSpace(in.Body)
	if body == "" {
		return CollectionState{}, badRequest("body_required", "message is required")
	}
	if utf8.RuneCountInString(body) > discussionMaxBody {
		return CollectionState{}, badRequest("body_too_long", "message is too long")
	}
	agent, actorUserID, settings, err := s.prepareCollectionAgent(ctx)
	if err != nil {
		return CollectionState{}, err
	}
	if uuidOrEmpty(agent.ID) != session.AgentID {
		return CollectionState{}, conflict("collection_session_stale", "requirement collector agent changed; start a new conversation")
	}
	if !s.collectionChatSessionActive(ctx, session, settings.WorkspaceID, session.AgentID, actorUserID) {
		return CollectionState{}, conflict("collection_session_unavailable", "conversation is no longer available; start a new one")
	}
	if _, err := s.reconcileCollectionRuns(ctx, session.ID); err != nil {
		return CollectionState{}, err
	}
	pendingRuns, err := s.store.ListPendingCollectionRuns(ctx, session.ID)
	if err != nil {
		return CollectionState{}, err
	}
	if len(pendingRuns) > 0 {
		return CollectionState{}, conflict("collection_reply_pending", "wait for the current agent reply")
	}
	chatSession, err := s.queries.GetChatSessionInWorkspace(ctx, db.GetChatSessionInWorkspaceParams{
		ID:          util.MustParseUUID(session.ChatSessionID),
		WorkspaceID: util.MustParseUUID(settings.WorkspaceID),
	})
	if err != nil {
		return CollectionState{}, conflict("collection_session_unavailable", "conversation is no longer available; start a new one")
	}
	history, err := s.store.ListCollectionMessages(ctx, session.ID, 40)
	if err != nil {
		return CollectionState{}, err
	}
	existingTicketNumber := ""
	if session.Status == "committed" && session.TicketID != "" {
		if ticket, ticketErr := s.store.GetTicketByID(ctx, session.TicketID); ticketErr == nil {
			existingTicketNumber = ticket.TicketNumber
		}
	}
	prompt := buildAutomaticCollectionPrompt(p.Member.Name, history, body, existingTicketNumber)
	triggerID, err := s.store.CreateCollectionMessage(ctx, session.ID, "member", p.Member.ID, "", p.Member.Name, p.Member.AvatarURL, body, "complete", "")
	if err != nil {
		return CollectionState{}, err
	}
	agentAvatar := ""
	if agent.AvatarUrl.Valid {
		agentAvatar = agent.AvatarUrl.String
	}
	replyID, err := s.store.CreateCollectionMessage(ctx, session.ID, "agent", "", session.AgentID, agent.Name, agentAvatar, "", "pending", "")
	if err != nil {
		return CollectionState{}, err
	}
	runID, err := s.store.CreateCollectionRun(ctx, session.ID, session.AgentID, settings.WorkspaceID, actorUserID, session.ChatSessionID, triggerID, replyID)
	if err != nil {
		_ = s.store.FinishCollectionMessage(ctx, replyID, "", "failed", "无法创建智能体任务")
		return CollectionState{}, err
	}
	if s.taskSvc == nil {
		msg := "工单智能体运行时不可用"
		_ = s.store.FailCollectionRun(ctx, runID, msg)
		_ = s.store.FinishCollectionMessage(ctx, replyID, "", "failed", msg)
		s.publishCollectionUpdated(session.ID, replyID)
		return CollectionState{}, apiErr(503, "agent_unavailable", msg)
	}
	actorUUID := util.MustParseUUID(actorUserID)
	result, err := s.taskSvc.SendDirectChatMessage(
		ctx,
		chatSession,
		agent,
		actorUUID,
		prompt,
		nil,
		"member",
		actorUUID,
	)
	if err != nil {
		msg := friendlyAgentError(err)
		_ = s.store.FailCollectionRun(ctx, runID, msg)
		_ = s.store.FinishCollectionMessage(ctx, replyID, "", "failed", msg)
		s.publishCollectionUpdated(session.ID, replyID)
		return CollectionState{}, apiErr(502, "agent_start_failed", msg)
	}
	taskID := uuidOrEmpty(result.Task.ID)
	_ = s.store.UpdateCollectionRunTask(ctx, runID, taskID, "queued")
	s.registerCollectionAgentStream(taskID, runID, session.ID, replyID)
	s.publishCollectionUpdated(session.ID, replyID)
	go s.watchCollectionRun(runID)
	return s.GetCollectionSession(ctx, p, session.ID)
}

func (s *Service) ResetCollectionSession(ctx context.Context, p Principal, sessionID string) (CollectionState, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return CollectionState{}, err
	}
	session, err := s.loadOwnedCollectionSession(ctx, p, sessionID)
	if err != nil {
		return CollectionState{}, err
	}
	if session.Status == "active" {
		if err := s.store.CancelCollectionSession(ctx, session.ID); err != nil {
			return CollectionState{}, err
		}
	}
	return s.GetOrCreateCollectionSession(ctx, p)
}

func cleanCollectionSummaryValue(value string) string {
	value = strings.TrimSpace(value)
	value = strings.Trim(value, "*`_ ")
	return strings.TrimSpace(value)
}

func collectionTitleFromAgentSummary(summary string) string {
	extract := func(prefixes []string) string {
		for _, raw := range strings.Split(summary, "\n") {
			line := strings.TrimSpace(raw)
			line = strings.TrimLeft(line, "#>-*• \t`")
			for _, prefix := range prefixes {
				if strings.HasPrefix(strings.ToLower(line), strings.ToLower(prefix)) {
					value := cleanCollectionSummaryValue(line[len(prefix):])
					if value != "" {
						return truncateText(value, 80)
					}
				}
			}
		}
		return ""
	}
	if title := extract([]string{"标题：", "标题:", "title:", "title："}); title != "" {
		return title
	}
	if core := extract([]string{"核心诉求：", "核心诉求:"}); core != "" {
		return truncateText(cleanCollectionSummaryValue(core), 80)
	}
	return ""
}

func collectionTypeFromSummary(summary string) string {
	lower := strings.ToLower(summary)
	switch {
	case collectionContainsAny(lower,
		"bug", "error", "404", "500",
		"\u7f3a\u9677", "\u9519\u8bef", "\u5f02\u5e38", "\u62a5\u9519", "\u6545\u969c",
		"\u65e0\u6cd5", "\u5931\u8d25", "\u4fee\u590d", "\u5d29\u6e83",
	):
		return "bug"
	case collectionContainsAny(lower, "tech debt", "technical debt", "\u6280\u672f\u503a", "\u91cd\u6784", "\u67b6\u6784\u8c03\u6574"):
		return "tech_debt"
	case collectionContainsAny(lower, "research", "\u8c03\u7814", "\u53ef\u884c\u6027", "\u7814\u7a76", "\u8bc4\u4f30"):
		return "research"
	case collectionContainsAny(lower, "improvement", "\u4f18\u5316", "\u6539\u8fdb", "\u63d0\u5347", "\u4f53\u9a8c\u6539\u5584"):
		return "improvement"
	case collectionContainsAny(lower, "task", "\u4efb\u52a1", "\u914d\u7f6e", "\u540c\u6b65", "\u8fc1\u79fb"):
		return "task"
	default:
		return "feature"
	}
}

func collectionContainsAny(value string, terms ...string) bool {
	for _, term := range terms {
		if strings.Contains(value, term) {
			return true
		}
	}
	return false
}

func collectionPriorityFromSummary(summary string) string {
	if priority := collectionPriorityValueFromSummary(summary); priority != "" {
		return priority
	}
	return "p2"
}

func collectionPriorityValueFromSummary(summary string) string {
	for _, raw := range strings.Split(summary, "\n") {
		line := strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(raw), "#>-*• \t`"))
		for _, prefix := range []string{"优先级：", "优先级:", "priority:", "priority："} {
			if strings.HasPrefix(strings.ToLower(line), strings.ToLower(prefix)) {
				value := cleanCollectionSummaryValue(line[len(prefix):])
				switch {
				case strings.Contains(value, "紧急") || strings.Contains(strings.ToLower(value), "urgent") || strings.Contains(strings.ToLower(value), "p0"):
					return "p0"
				case strings.Contains(value, "高") || strings.Contains(strings.ToLower(value), "high") || strings.Contains(strings.ToLower(value), "p1"):
					return "p1"
				case strings.Contains(value, "低") || strings.Contains(strings.ToLower(value), "low") || strings.Contains(strings.ToLower(value), "p3"):
					return "p3"
				default:
					return "p2"
				}
			}
		}
	}
	return ""
}

// autoCommitCollectionSession creates the ticket from the collector's confirmed
// summary. It runs from reconcile after the marker-bearing final reply lands.
func (s *Service) autoCommitCollectionSession(ctx context.Context, sessionID, summary string) error {
	session, err := s.store.GetCollectionSessionByID(ctx, sessionID)
	if err != nil {
		return err
	}
	if session.Status == "committed" && session.TicketID != "" {
		return s.autoUpdateCollectionTicket(ctx, session, summary)
	}
	if session.Status != "active" {
		return nil
	}
	member, err := s.store.GetMemberByID(ctx, session.MemberID)
	if err != nil {
		return err
	}
	messages, err := s.store.ListCollectionMessages(ctx, sessionID, 200)
	if err != nil {
		return err
	}
	title := collectionTitleFromAgentSummary(summary)
	if title == "" {
		title = collectionTitleFromMessages(messages)
	}
	if title == "" {
		title = "需求收集工单"
	}
	ticketType := collectionTypeFromSummary(summary)
	expectedLaunch := collectionExpectedLaunchDate(summary, s.now())
	if expectedLaunch == "" {
		expectedLaunch = s.now().AddDate(0, 0, 14).Format("2006-01-02")
	}
	createInput := CreateTicketInput{
		Title:              title,
		Description:        collectionDescriptionFromSummary(summary),
		Type:               ticketType,
		Priority:           collectionPriorityFromSummary(summary),
		Source:             collectionSourceForType(ticketType),
		ExpectedLaunchedAt: expectedLaunch,
	}
	// Confirmed summaries identify the target system so the ticket never lands
	// unassigned. Legacy summaries without a system label keep their existing
	// behavior; when a label is present, a missing product owner blocks creation
	// rather than producing an unowned ticket.
	if systemName := collectionSystemFromSummary(summary); systemName != "" {
		owners, ownerErr := s.store.ListSystemOwners(ctx, "", systemName)
		if ownerErr != nil {
			return ownerErr
		}
		if len(owners) == 0 {
			return badRequest("system_owner_not_found", "no active product manager is assigned to the requested system")
		}
		createInput.ProjectID = owners[0].SystemID
		createInput.AssigneeType = "member"
		createInput.AssigneeMemberID = owners[0].ID
	}
	_, err = s.CommitCollectionSession(ctx, Principal{UserID: member.UserID, Member: member}, sessionID, createInput)
	return err
}

// autoUpdateCollectionTicket applies a post-creation summary from the collector
// agent to the ticket already linked to the session. Only fields present in the
// summary are updated; the ticket stays pending and editable by its reporter.
func (s *Service) autoUpdateCollectionTicket(ctx context.Context, session CollectionSession, summary string) error {
	member, err := s.store.GetMemberByID(ctx, session.MemberID)
	if err != nil {
		return err
	}
	in := UpdateTicketInput{}
	if title := collectionTitleFromAgentSummary(summary); title != "" {
		in.Title = &title
	}
	if description := collectionDescriptionFromSummary(summary); description != "" {
		in.Description = &description
	}
	if priority := collectionPriorityValueFromSummary(summary); priority != "" {
		in.Priority = &priority
	}
	if expectedLaunch := collectionExpectedLaunchDate(summary, s.now()); expectedLaunch != "" {
		in.ExpectedLaunchedAt = &expectedLaunch
	}
	if systemName := collectionSystemFromSummary(summary); systemName != "" {
		owners, ownerErr := s.store.ListSystemOwners(ctx, "", systemName)
		if ownerErr != nil {
			return ownerErr
		}
		if len(owners) == 0 {
			return badRequest("system_owner_not_found", "no active product manager is assigned to the requested system")
		}
		projectID := owners[0].SystemID
		assigneeType := "member"
		assigneeMemberID := owners[0].ID
		in.ProjectID = &projectID
		in.AssigneeType = &assigneeType
		in.AssigneeMemberID = &assigneeMemberID
	}
	_, err = s.UpdateTicket(ctx, Principal{UserID: member.UserID, Member: member}, session.TicketID, in)
	return err
}

func collectionTitleFromMessages(messages []CollectionMessage) string {
	for _, m := range messages {
		if m.AuthorType != "member" {
			continue
		}
		for _, line := range strings.Split(m.Body, "\n") {
			line = strings.TrimSpace(line)
			line = strings.TrimLeft(line, "#>*-•0123456789.、) ")
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			if utf8.RuneCountInString(line) > 80 {
				return string([]rune(line)[:80]) + "…"
			}
			return line
		}
	}
	return ""
}

func collectionTranscript(messages []CollectionMessage) string {
	var b strings.Builder
	b.WriteString("## 需求收集对话\n")
	for _, m := range messages {
		body := strings.TrimSpace(m.Body)
		if m.Status != "complete" || body == "" {
			continue
		}
		role := "提报人"
		if m.AuthorType == "agent" {
			role = "需求收集智能体"
		}
		fmt.Fprintf(&b, "\n**%s（%s）**\n\n%s\n", role, m.AuthorName, truncateText(body, 6000))
	}
	return truncateText(strings.TrimSpace(b.String()), 20000)
}

func (s *Service) CommitCollectionSession(ctx context.Context, p Principal, sessionID string, in CreateTicketInput) (Ticket, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return Ticket{}, err
	}
	session, err := s.loadOwnedCollectionSession(ctx, p, sessionID)
	if err != nil {
		return Ticket{}, err
	}
	if session.Status == "committed" && session.TicketID != "" {
		return s.GetTicket(ctx, p, session.TicketID)
	}
	if session.Status != "active" {
		return Ticket{}, conflict("collection_session_closed", "collection session is no longer active")
	}
	if _, err := s.reconcileCollectionRuns(ctx, session.ID); err != nil {
		return Ticket{}, err
	}
	pendingRuns, err := s.store.ListPendingCollectionRuns(ctx, session.ID)
	if err != nil {
		return Ticket{}, err
	}
	if len(pendingRuns) > 0 {
		return Ticket{}, conflict("collection_reply_pending", "wait for the current agent reply before creating the ticket")
	}
	messages, err := s.store.ListCollectionMessages(ctx, session.ID, 200)
	if err != nil {
		return Ticket{}, err
	}
	hasMemberMessage := false
	for _, m := range messages {
		if m.AuthorType == "member" && strings.TrimSpace(m.Body) != "" {
			hasMemberMessage = true
			break
		}
	}
	if !hasMemberMessage {
		return Ticket{}, badRequest("collection_empty", "add at least one message before creating the ticket")
	}
	s.collectionMu.Lock()
	defer s.collectionMu.Unlock()
	// Re-read inside the lock so a double click cannot create two tickets.
	session, err = s.loadOwnedCollectionSession(ctx, p, sessionID)
	if err != nil {
		return Ticket{}, err
	}
	if session.Status == "committed" && session.TicketID != "" {
		return s.GetTicket(ctx, p, session.TicketID)
	}
	if session.Status != "active" {
		return Ticket{}, conflict("collection_session_closed", "collection session is no longer active")
	}
	in.Title = strings.TrimSpace(in.Title)
	if in.Title == "" {
		in.Title = collectionTitleFromMessages(messages)
	}
	if in.Title == "" {
		return Ticket{}, badRequest("title_required", "ticket title is required")
	}
	if strings.TrimSpace(in.Description) == "" {
		in.Description = collectionDescriptionFromSummary(collectionTranscript(messages))
	} else {
		in.Description = collectionDescriptionFromSummary(in.Description)
	}
	if attachmentMarkup := collectionAttachmentMarkup(messages); attachmentMarkup != "" {
		in.Description = strings.TrimSpace(in.Description + "\n\n" + attachmentMarkup)
	}
	if in.Type == "" {
		in.Type = "feature"
	}
	if in.Priority == "" {
		in.Priority = "p2"
	}
	if in.Source == "" {
		in.Source = "business"
	}
	ticket, err := s.CreateTicket(ctx, p, in)
	if err != nil {
		return Ticket{}, err
	}
	for _, attachmentID := range collectionAttachmentIDs(messages) {
		if attachErr := s.store.AttachTicketAttachment(ctx, attachmentID, ticket.ID); attachErr != nil {
			slog.Warn("ticket collection attachment link failed", "ticket_id", ticket.ID, "attachment_id", attachmentID, "error", attachErr)
		}
	}
	if err := s.store.CommitCollectionSession(ctx, session.ID, ticket.ID); err != nil {
		slog.Warn("ticket collection session commit state failed", "session_id", session.ID, "ticket_id", ticket.ID, "error", err)
	}
	return ticket, nil
}

func (s *Service) publishCollectionUpdated(sessionID string, messageID ...string) {
	if s.hub == nil || sessionID == "" {
		return
	}
	data := map[string]any{
		"session_id": sessionID,
		"emitted_at": s.now().UTC().Format(time.RFC3339),
	}
	if len(messageID) > 0 && messageID[0] != "" {
		data["message_id"] = messageID[0]
	}
	payload, err := json.Marshal(data)
	if err != nil {
		return
	}
	s.hub.publish(sseMessage{Event: "ticket_collection:updated", CollectionSessionID: sessionID, Data: payload})
}

func (s *Service) publishCollectionDelta(sessionID, messageID, body string) {
	if s.hub == nil || sessionID == "" || messageID == "" {
		return
	}
	payload, err := json.Marshal(map[string]any{
		"session_id": sessionID,
		"message_id": messageID,
		"body":       body,
		"emitted_at": s.now().UTC().Format(time.RFC3339),
	})
	if err != nil {
		return
	}
	s.hub.publish(sseMessage{Event: "ticket_collection:delta", CollectionSessionID: sessionID, Data: payload})
}

func (s *Service) handleCollectionQuickActions(payload protocol.ChatQuickActionsPayload) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	run, err := s.store.GetCollectionRunByTask(ctx, payload.TaskID)
	if err != nil || run.SessionID == "" || run.ReplyMessageID == "" {
		return
	}
	s.publishCollectionUpdated(run.SessionID, run.ReplyMessageID)
}

func (s *Service) registerCollectionAgentStream(taskID, runID, sessionID, replyMessageID string) {
	if taskID == "" || replyMessageID == "" {
		return
	}
	s.streamMu.Lock()
	defer s.streamMu.Unlock()
	if s.agentStreams == nil {
		s.agentStreams = map[string]*agentStreamState{}
	}
	if _, exists := s.agentStreams[taskID]; exists {
		return
	}
	s.agentStreams[taskID] = &agentStreamState{
		runID:               runID,
		collectionSessionID: sessionID,
		replyMessageID:      replyMessageID,
		target:              agentRunTargetCollection,
	}
}

func (s *Service) watchCollectionRun(runID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	ticker := time.NewTicker(1500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run, err := s.store.GetCollectionRun(ctx, runID)
			if err != nil {
				return
			}
			if run.Status != "queued" && run.Status != "running" {
				return
			}
			_, _ = s.reconcileCollectionRuns(ctx, run.SessionID)
		}
	}
}

func (s *Service) reconcileCollectionRuns(ctx context.Context, sessionID string) (bool, error) {
	runs, err := s.store.ListPendingCollectionRuns(ctx, sessionID)
	if err != nil {
		return false, err
	}
	changed := false
	notifyMessageID := ""
	for _, run := range runs {
		if run.ChatTaskID == "" {
			continue
		}
		s.registerCollectionAgentStream(run.ChatTaskID, run.ID, run.SessionID, run.ReplyMessageID)
		taskID, parseErr := util.ParseUUID(run.ChatTaskID)
		if parseErr != nil {
			continue
		}
		task, getErr := s.queries.GetAgentTask(ctx, taskID)
		if errors.Is(getErr, pgx.ErrNoRows) {
			continue
		}
		if getErr != nil {
			return changed, getErr
		}
		switch task.Status {
		case "dispatched", "running":
			if run.Status != "running" {
				_ = s.store.UpdateCollectionRunTask(ctx, run.ID, run.ChatTaskID, "running")
				changed = true
			}
		case "completed":
			assistant, msgErr := s.queries.GetChatMessageByTaskAssistant(ctx, taskID)
			rawContent := ""
			if msgErr == nil {
				rawContent = strings.TrimSpace(assistant.Content)
			}
			confirmed := strings.Contains(rawContent, collectionConfirmMarker)
			content := strings.TrimSpace(stripCollectionConfirmMarker(rawContent))
			s.unregisterAgentStream(run.ChatTaskID)
			if content == "" {
				errMsg := "智能体未返回内容"
				_ = s.store.FailCollectionRun(ctx, run.ID, errMsg)
				_ = s.store.FinishCollectionMessage(ctx, run.ReplyMessageID, "", "failed", errMsg)
			} else {
				_ = s.store.FinishCollectionMessage(ctx, run.ReplyMessageID, content, "complete", "")
				_ = s.store.CompleteCollectionRun(ctx, run.ID)
				if confirmed {
					if commitErr := s.autoCommitCollectionSession(ctx, run.SessionID, content); commitErr != nil {
						errMsg := truncateText("自动创建工单失败："+commitErr.Error(), 500)
						_ = s.store.FailCollectionRun(ctx, run.ID, errMsg)
						_ = s.store.FinishCollectionMessage(ctx, run.ReplyMessageID, content, "failed", errMsg)
					}
				}
			}
			changed = true
			notifyMessageID = run.ReplyMessageID
		case "failed", "cancelled":
			s.unregisterAgentStream(run.ChatTaskID)
			errMsg := strings.TrimSpace(task.Error.String)
			if errMsg == "" {
				errMsg = strings.TrimSpace(task.FailureReason.String)
			}
			if errMsg == "" {
				if task.Status == "cancelled" {
					errMsg = "智能体运行已取消"
				} else {
					errMsg = "智能体运行失败"
				}
			}
			errMsg = truncateText(errMsg, 500)
			_ = s.store.FailCollectionRun(ctx, run.ID, errMsg)
			_ = s.store.FinishCollectionMessage(ctx, run.ReplyMessageID, "", "failed", errMsg)
			changed = true
			notifyMessageID = run.ReplyMessageID
		}
	}
	if changed {
		s.publishCollectionUpdated(sessionID, notifyMessageID)
	}
	return changed, nil
}

// Handlers for the requirement-collection conversation endpoints.
func (h *Handler) handleGetOrCreateCollectionSession(w http.ResponseWriter, r *http.Request) {
	state, err := h.svc.GetOrCreateCollectionSession(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) handleGetCollectionSession(w http.ResponseWriter, r *http.Request) {
	state, err := h.svc.GetCollectionSession(r.Context(), principalFrom(r.Context()), chiURLParam(r, "id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) handlePostCollectionMessage(w http.ResponseWriter, r *http.Request) {
	var in CollectionMessageInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	state, err := h.svc.PostCollectionMessage(r.Context(), principalFrom(r.Context()), chiURLParam(r, "id"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) handleResetCollectionSession(w http.ResponseWriter, r *http.Request) {
	state, err := h.svc.ResetCollectionSession(r.Context(), principalFrom(r.Context()), chiURLParam(r, "id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) handleCommitCollectionSession(w http.ResponseWriter, r *http.Request) {
	var in CreateTicketInput
	if err := decodeBody(r, &in); err != nil {
		writeAPIError(w, err)
		return
	}
	ticket, err := h.svc.CommitCollectionSession(r.Context(), principalFrom(r.Context()), chiURLParam(r, "id"), in)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, ticket)
}

func chiURLParam(r *http.Request, key string) string {
	return strings.TrimSpace(chi.URLParam(r, key))
}
