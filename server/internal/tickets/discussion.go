package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
)

const (
	discussionRoleMember = "member"
	discussionRoleAgent  = "agent"
	discussionMaxBody    = 8000
)

type DiscussionAgent struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
}

type DiscussionState struct {
	Items      []DiscussionMessage `json:"items"`
	Agents     []DiscussionAgent   `json:"agents"`
	Configured bool                `json:"configured"`
}

type DiscussionPostInput struct {
	Body    string `json:"body"`
	AgentID string `json:"agent_id"`
}

func (s *Service) loadAgentSettingsRecord(ctx context.Context) (AgentSettings, error) {
	settings := AgentSettings{Allowlist: []string{}}
	raw, err := s.store.GetTicketSettings(ctx)
	if err != nil {
		return settings, err
	}
	if value, ok := raw[SettingAgentWorkspaceID]; ok {
		_ = json.Unmarshal(value, &settings.WorkspaceID)
	}
	if value, ok := raw[SettingAgentActorUserID]; ok {
		_ = json.Unmarshal(value, &settings.ActorUserID)
	}
	if value, ok := raw[SettingAgentAllowlist]; ok {
		_ = json.Unmarshal(value, &settings.Allowlist)
	}
	if settings.Allowlist == nil {
		settings.Allowlist = []string{}
	}
	return settings, nil
}

func (s *Service) discussionAgents(ctx context.Context) ([]DiscussionAgent, bool, error) {
	settings, err := s.loadAgentSettingsRecord(ctx)
	if err != nil {
		return nil, false, err
	}
	if strings.TrimSpace(settings.WorkspaceID) == "" {
		return []DiscussionAgent{}, false, nil
	}
	agents, err := s.store.ListWorkspaceAgentSettingAgents(ctx, settings.WorkspaceID)
	if err != nil {
		return nil, true, err
	}
	allowed := map[string]bool{}
	for _, id := range settings.Allowlist {
		allowed[id] = true
	}
	out := make([]DiscussionAgent, 0, len(agents))
	for _, agent := range agents {
		if len(allowed) > 0 && !allowed[agent.ID] {
			continue
		}
		out = append(out, DiscussionAgent{ID: agent.ID, Name: agent.Name, Description: agent.Description})
	}
	return out, true, nil
}

func (s *Service) GetDiscussion(ctx context.Context, p Principal, ref string) (DiscussionState, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return DiscussionState{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return DiscussionState{}, err
	}
	if _, err := s.reconcileTicketAgentRuns(ctx, t.ID); err != nil {
		slog.Warn("ticket discussion reconcile failed", "ticket_id", t.ID, "error", err)
	}
	items, err := s.store.ListDiscussionMessages(ctx, t.ID, 200)
	if err != nil {
		return DiscussionState{}, err
	}
	agents, configured, err := s.discussionAgents(ctx)
	if err != nil {
		return DiscussionState{}, err
	}
	return DiscussionState{Items: items, Agents: agents, Configured: configured}, nil
}

func (s *Service) PostDiscussionMessage(ctx context.Context, p Principal, ref string, in DiscussionPostInput) (DiscussionState, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return DiscussionState{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return DiscussionState{}, err
	}
	body := strings.TrimSpace(in.Body)
	if body == "" {
		return DiscussionState{}, badRequest("body_required", "discussion message is required")
	}
	if utf8.RuneCountInString(body) > discussionMaxBody {
		return DiscussionState{}, badRequest("body_too_long", "discussion message is too long")
	}
	agentID := strings.TrimSpace(in.AgentID)
	if agentID == "" {
		if _, err := s.store.CreateDiscussionMessage(ctx, t.ID, discussionRoleMember, p.Member.ID, "", p.Member.Name, body, "complete", ""); err != nil {
			return DiscussionState{}, err
		}
		s.publishDiscussionUpdated(t.ID)
		return s.GetDiscussion(ctx, p, ref)
	}

	agent, session, actorUserID, err := s.prepareDiscussionAgent(ctx, t, agentID)
	if err != nil {
		return DiscussionState{}, err
	}
	history, err := s.store.ListDiscussionMessages(ctx, t.ID, 40)
	if err != nil {
		return DiscussionState{}, err
	}
	prompt := buildDiscussionPrompt(t, history, body)

	triggerID, err := s.store.CreateDiscussionMessage(ctx, t.ID, discussionRoleMember, p.Member.ID, "", p.Member.Name, body, "complete", "")
	if err != nil {
		return DiscussionState{}, err
	}
	replyID, err := s.store.CreateDiscussionMessage(ctx, t.ID, discussionRoleAgent, "", agentID, agent.Name, "", "pending", "")
	if err != nil {
		return DiscussionState{}, err
	}
	runID, err := s.store.CreateTicketAgentRun(ctx, t.ID, agentID, uuidOrEmpty(agent.WorkspaceID), actorUserID, uuidOrEmpty(session.ID), triggerID, replyID)
	if err != nil {
		_ = s.store.FinishDiscussionMessage(ctx, replyID, "", "failed", "无法创建智能体任务")
		return DiscussionState{}, err
	}
	if s.taskSvc == nil {
		msg := "工单智能体运行时不可用"
		_ = s.store.FailTicketAgentRun(ctx, runID, msg)
		_ = s.store.FinishDiscussionMessage(ctx, replyID, "", "failed", msg)
		s.publishDiscussionUpdated(t.ID)
		return DiscussionState{}, apiErr(503, "agent_unavailable", msg)
	}
	actorUUID := util.MustParseUUID(actorUserID)
	result, err := s.taskSvc.SendDirectChatMessage(
		ctx,
		session,
		agent,
		actorUUID,
		prompt,
		nil,
		"member",
		actorUUID,
	)
	if err != nil {
		msg := friendlyAgentError(err)
		_ = s.store.FailTicketAgentRun(ctx, runID, msg)
		_ = s.store.FinishDiscussionMessage(ctx, replyID, "", "failed", msg)
		s.publishDiscussionUpdated(t.ID)
		return DiscussionState{}, apiErr(502, "agent_start_failed", msg)
	}
	taskID := uuidOrEmpty(result.Task.ID)
	_ = s.store.UpdateTicketAgentRunTask(ctx, runID, taskID, "queued")
	s.publishDiscussionUpdated(t.ID)
	go s.watchTicketAgentRun(runID)
	return s.GetDiscussion(ctx, p, ref)
}

func (s *Service) prepareDiscussionAgent(ctx context.Context, t Ticket, agentID string) (db.Agent, db.ChatSession, string, error) {
	if !looksLikeUUID(agentID) {
		return db.Agent{}, db.ChatSession{}, "", badRequest("invalid_agent_id", "agent_id must be a UUID")
	}
	settings, err := s.loadAgentSettingsRecord(ctx)
	if err != nil {
		return db.Agent{}, db.ChatSession{}, "", err
	}
	if strings.TrimSpace(settings.WorkspaceID) == "" {
		return db.Agent{}, db.ChatSession{}, "", badRequest("agent_not_configured", "ticket agent workspace is not configured")
	}
	if len(settings.Allowlist) > 0 {
		allowed := false
		for _, id := range settings.Allowlist {
			if id == agentID {
				allowed = true
				break
			}
		}
		if !allowed {
			return db.Agent{}, db.ChatSession{}, "", forbidden("agent_not_allowed", "agent is not allowed for ticket discussions")
		}
	}
	agent, err := s.queries.GetAgent(ctx, util.MustParseUUID(agentID))
	if errors.Is(err, pgx.ErrNoRows) {
		return db.Agent{}, db.ChatSession{}, "", badRequest("agent_not_found", "agent not found")
	}
	if err != nil {
		return db.Agent{}, db.ChatSession{}, "", err
	}
	if uuidOrEmpty(agent.WorkspaceID) != settings.WorkspaceID {
		return db.Agent{}, db.ChatSession{}, "", badRequest("agent_workspace_mismatch", "agent does not belong to the configured workspace")
	}
	if agent.ArchivedAt.Valid {
		return db.Agent{}, db.ChatSession{}, "", badRequest("agent_archived", "agent is archived")
	}
	if !agent.RuntimeID.Valid {
		return db.Agent{}, db.ChatSession{}, "", badRequest("agent_no_runtime", "agent has no runtime")
	}
	actorUserID := strings.TrimSpace(settings.ActorUserID)
	if actorUserID == "" {
		actorUserID = uuidOrEmpty(agent.OwnerID)
	}
	if actorUserID == "" {
		return db.Agent{}, db.ChatSession{}, "", badRequest("agent_settings_invalid", "ticket agent service account is not configured")
	}
	if !looksLikeUUID(actorUserID) {
		return db.Agent{}, db.ChatSession{}, "", badRequest("agent_settings_invalid", "ticket agent service account is invalid")
	}
	isMember, err := s.store.IsWorkspaceMember(ctx, settings.WorkspaceID, actorUserID)
	if err != nil {
		return db.Agent{}, db.ChatSession{}, "", err
	}
	if !isMember {
		return db.Agent{}, db.ChatSession{}, "", badRequest("agent_settings_invalid", "ticket agent service account is not a member of the configured workspace")
	}
	if actorUserID != uuidOrEmpty(agent.OwnerID) {
		if agent.PermissionMode != "public_to" {
			return db.Agent{}, db.ChatSession{}, "", forbidden("agent_invocation_not_allowed", "agent cannot be invoked by the ticket service account")
		}
		allowed, err := s.store.AgentInvocationAllowed(ctx, settings.WorkspaceID, agentID, actorUserID)
		if err != nil {
			return db.Agent{}, db.ChatSession{}, "", err
		}
		if !allowed {
			return db.Agent{}, db.ChatSession{}, "", forbidden("agent_invocation_not_allowed", "agent cannot be invoked by the ticket service account")
		}
	}

	workspaceUUID := util.MustParseUUID(settings.WorkspaceID)
	actorUUID := util.MustParseUUID(actorUserID)
	var session db.ChatSession
	stored, err := s.store.GetTicketAgentSession(ctx, t.ID, agentID)
	if err == nil && stored.ChatSessionID != "" {
		if existing, getErr := s.queries.GetChatSessionInWorkspace(ctx, db.GetChatSessionInWorkspaceParams{
			ID:          util.MustParseUUID(stored.ChatSessionID),
			WorkspaceID: workspaceUUID,
		}); getErr == nil && existing.Status == "active" && uuidOrEmpty(existing.AgentID) == agentID && uuidOrEmpty(existing.CreatorID) == actorUserID {
			session = existing
		}
	} else if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return db.Agent{}, db.ChatSession{}, "", err
	}
	if !session.ID.Valid {
		created, createErr := s.queries.CreateChatSession(ctx, db.CreateChatSessionParams{
			WorkspaceID:  workspaceUUID,
			AgentID:      agent.ID,
			CreatorID:    actorUUID,
			Title:        fmt.Sprintf("%s 工单讨论", t.TicketNumber),
			IsAgentIntro: false,
			ProjectID:    pgtype.UUID{},
			ID:           dbid.NewV7(),
		})
		if createErr != nil {
			return db.Agent{}, db.ChatSession{}, "", fmt.Errorf("create ticket chat session: %w", createErr)
		}
		session = created
		if err := s.store.UpsertTicketAgentSession(ctx, t.ID, agentID, settings.WorkspaceID, actorUserID, uuidOrEmpty(session.ID)); err != nil {
			return db.Agent{}, db.ChatSession{}, "", err
		}
	}
	return agent, session, actorUserID, nil
}

func buildDiscussionPrompt(t Ticket, history []DiscussionMessage, latest string) string {
	var b strings.Builder
	b.WriteString("你正在参与一张工单系统工单的团队讨论。请结合工单信息和讨论上下文，直接、清晰地回答用户的问题；如需更多信息请提出具体问题。\n\n")
	b.WriteString("重要上下文规则：\n")
	b.WriteString("- 下面的「工单信息」就是这张工单的全部已知内容；工单数据属于独立工单系统，不在当前 Multica 工作区中，也不对应任何 Multica Issue 或文档。\n")
	b.WriteString("- 不要使用 Multica CLI、工作区搜索或读取工作区文档等方式查找该工单编号（例如 TKT-xxx），也不要声称没有找到工单；请直接基于下面提供的工单信息和讨论上下文回答。如果当前环境提供了工单 MCP 工具（ticket_get、ticket_list_tasks、ticket_get_discussion 等），可以直接调用这些工具读取或更新工单。\n")
	b.WriteString("- 信息不足时直接向用户提出具体澄清问题，并列出待确认项。\n")
	b.WriteString("- 默认使用简体中文，用清晰、简洁的 Markdown 输出（标题、列表、加粗）；如果用户使用其他语言则跟随用户语言。\n\n")
	b.WriteString("## 工单信息\n")
	fmt.Fprintf(&b, "- 编号：%s\n- 标题：%s\n- 状态：%s\n- 类型：%s\n- 优先级：%s\n- 来源：%s\n",
		t.TicketNumber, t.Title, t.Status, t.Type, t.Priority, t.Source)
	if strings.TrimSpace(t.Description) != "" {
		fmt.Fprintf(&b, "- 描述：%s\n", truncateText(strings.TrimSpace(t.Description), 3000))
	}
	if strings.TrimSpace(t.BusinessImpact) != "" {
		fmt.Fprintf(&b, "- 业务影响：%s\n", truncateText(strings.TrimSpace(t.BusinessImpact), 1000))
	}
	if strings.TrimSpace(t.ExpectedOutcome) != "" {
		fmt.Fprintf(&b, "- 期望结果：%s\n", truncateText(strings.TrimSpace(t.ExpectedOutcome), 1000))
	}
	var recent []DiscussionMessage
	for _, m := range history {
		if m.Status == "complete" && strings.TrimSpace(m.Body) != "" {
			recent = append(recent, m)
		}
	}
	if len(recent) > 12 {
		recent = recent[len(recent)-12:]
	}
	if len(recent) > 0 {
		b.WriteString("\n## 最近讨论\n")
		for _, m := range recent {
			fmt.Fprintf(&b, "- %s：%s\n", m.AuthorName, truncateText(strings.TrimSpace(m.Body), 1200))
		}
	}
	b.WriteString("\n## 用户本次发言\n")
	b.WriteString(truncateText(strings.TrimSpace(latest), 4000))
	b.WriteString("\n\n请直接回复在工单讨论中。")
	return b.String()
}

func truncateText(value string, maxRunes int) string {
	if utf8.RuneCountInString(value) <= maxRunes {
		return value
	}
	runes := []rune(value)
	return string(runes[:maxRunes]) + "…"
}

func friendlyAgentError(err error) string {
	if err == nil {
		return ""
	}
	return "启动智能体失败：" + truncateText(err.Error(), 200)
}

func uuidOrEmpty(u pgtype.UUID) string {
	if !u.Valid {
		return ""
	}
	return util.UUIDToString(u)
}

func (s *Service) publishDiscussionUpdated(ticketID string) {
	if s.hub == nil || ticketID == "" {
		return
	}
	payload, err := json.Marshal(map[string]any{
		"ticket_id":  ticketID,
		"emitted_at": s.now().UTC().Format(time.RFC3339),
	})
	if err != nil {
		return
	}
	s.hub.publish(sseMessage{Event: "ticket_discussion:updated", TicketID: ticketID, Data: payload})
}

func (s *Service) watchTicketAgentRun(runID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	ticker := time.NewTicker(1500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run, err := s.store.GetTicketAgentRun(ctx, runID)
			if err != nil {
				return
			}
			if run.Status != "queued" && run.Status != "running" {
				return
			}
			_, _ = s.reconcileTicketAgentRuns(ctx, run.TicketID)
		}
	}
}

func (s *Service) reconcileTicketAgentRuns(ctx context.Context, ticketID string) (bool, error) {
	runs, err := s.store.ListPendingTicketAgentRuns(ctx, ticketID)
	if err != nil {
		return false, err
	}
	changed := false
	for _, run := range runs {
		if run.ChatTaskID == "" {
			continue
		}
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
				_ = s.store.UpdateTicketAgentRunTask(ctx, run.ID, run.ChatTaskID, "running")
				changed = true
			}
		case "completed":
			assistant, msgErr := s.queries.GetChatMessageByTaskAssistant(ctx, taskID)
			content := ""
			if msgErr == nil {
				content = strings.TrimSpace(assistant.Content)
			}
			if content == "" {
				errMsg := "智能体未返回内容"
				_ = s.store.FinishDiscussionMessage(ctx, run.ReplyMessageID, "", "failed", errMsg)
				_ = s.store.FailTicketAgentRun(ctx, run.ID, errMsg)
				changed = true
				continue
			}
			_ = s.store.FinishDiscussionMessage(ctx, run.ReplyMessageID, content, "complete", "")
			_ = s.store.CompleteTicketAgentRun(ctx, run.ID)
			changed = true
		case "failed", "cancelled":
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
			_ = s.store.FinishDiscussionMessage(ctx, run.ReplyMessageID, "", "failed", errMsg)
			_ = s.store.FailTicketAgentRun(ctx, run.ID, errMsg)
			changed = true
		}
	}
	if changed {
		s.publishDiscussionUpdated(ticketID)
	}
	return changed, nil
}
