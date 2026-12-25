package tickets

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/multica-ai/multica/server/internal/util"
)

// triggerCommentAgentMentions starts a ticket agent reply for every agent (or
// squad leader) mentioned in a newly created ticket comment. It mirrors the
// Issues comment-mention behavior: the agent answers inside the comment thread
// as a nested reply under the mentioning comment.
func (s *Service) triggerCommentAgentMentions(ctx context.Context, t Ticket, trigger Message) {
	mentions := util.ParseMentions(trigger.Body)
	if len(mentions) == 0 {
		return
	}
	settings, err := s.loadAgentSettingsRecord(ctx)
	if err != nil {
		slog.Warn("ticket comment mention settings load failed", "ticket_id", t.ID, "error", err)
		return
	}
	if strings.TrimSpace(settings.WorkspaceID) == "" {
		return
	}
	agentIDs := s.resolveMentionedAgentIDs(ctx, mentions, settings.WorkspaceID)
	if len(agentIDs) == 0 {
		return
	}
	rootID := trigger.ID
	if trigger.ParentID != "" {
		rootID = trigger.ParentID
	}
	for _, agentID := range agentIDs {
		s.startCommentAgentReply(ctx, t, trigger, rootID, agentID)
	}
}

// resolveMentionedAgentIDs maps agent and squad mentions to the agent that
// should answer. Squads route to their leader, matching Issues behavior.
func (s *Service) resolveMentionedAgentIDs(ctx context.Context, mentions []util.Mention, workspaceID string) []string {
	seen := map[string]bool{}
	var out []string
	add := func(agentID string) {
		if agentID == "" || !looksLikeUUID(agentID) || seen[agentID] {
			return
		}
		seen[agentID] = true
		out = append(out, agentID)
	}
	for _, mention := range mentions {
		switch mention.Type {
		case "agent":
			add(mention.ID)
		case "squad":
			if !looksLikeUUID(mention.ID) {
				continue
			}
			squad, err := s.queries.GetSquad(ctx, util.MustParseUUID(mention.ID))
			if err != nil {
				if !errors.Is(err, pgx.ErrNoRows) {
					slog.Warn("ticket comment squad mention lookup failed", "squad_id", mention.ID, "error", err)
				}
				continue
			}
			if uuidOrEmpty(squad.WorkspaceID) != workspaceID || squad.ArchivedAt.Valid {
				continue
			}
			add(uuidOrEmpty(squad.LeaderID))
		}
	}
	return out
}

func (s *Service) startCommentAgentReply(ctx context.Context, t Ticket, trigger Message, rootID, agentID string) {
	agent, session, actorUserID, err := s.prepareDiscussionAgent(ctx, t, agentID)
	if err != nil {
		s.recordCommentAgentFailure(ctx, t, rootID, agentID, err)
		return
	}
	history, err := s.store.ListMessages(ctx, t.ID, 40)
	if err != nil {
		slog.Warn("ticket comment mention history load failed", "ticket_id", t.ID, "error", err)
		return
	}
	prompt := buildCommentMentionPrompt(t, history, trigger)
	reply, err := s.store.CreateAgentMessage(ctx, t.ID, rootID, agentID, agent.Name, "", "pending", "")
	if err != nil {
		slog.Warn("ticket comment agent reply create failed", "ticket_id", t.ID, "error", err)
		return
	}
	runID, err := s.store.CreateTicketAgentRun(ctx, t.ID, agentID, uuidOrEmpty(agent.WorkspaceID), actorUserID, uuidOrEmpty(session.ID), trigger.ID, reply.ID, agentRunTargetComment)
	if err != nil {
		_ = s.store.FinishAgentMessage(ctx, reply.ID, "", "failed", "无法创建智能体任务")
		s.publishCommentUpdated(t.ID, reply.ID)
		return
	}
	if s.taskSvc == nil {
		msg := "工单智能体运行时不可用"
		_ = s.store.FailTicketAgentRun(ctx, runID, msg)
		_ = s.store.FinishAgentMessage(ctx, reply.ID, "", "failed", msg)
		s.publishCommentUpdated(t.ID, reply.ID)
		return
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
		_ = s.store.FinishAgentMessage(ctx, reply.ID, "", "failed", msg)
		s.publishCommentUpdated(t.ID, reply.ID)
		return
	}
	taskID := uuidOrEmpty(result.Task.ID)
	_ = s.store.UpdateTicketAgentRunTask(ctx, runID, taskID, "queued")
	s.registerAgentStream(taskID, runID, t.ID, reply.ID, agentRunTargetComment)
	s.publishCommentUpdated(t.ID, reply.ID)
	go s.watchTicketAgentRun(runID)
}

func (s *Service) recordCommentAgentFailure(ctx context.Context, t Ticket, rootID, agentID string, cause error) {
	slog.Warn("ticket comment agent mention rejected", "ticket_id", t.ID, "agent_id", agentID, "error", cause)
	name := "智能体"
	authorAgentID := ""
	if looksLikeUUID(agentID) {
		authorAgentID = agentID
		if agent, err := s.queries.GetAgent(ctx, util.MustParseUUID(agentID)); err == nil {
			if strings.TrimSpace(agent.Name) != "" {
				name = agent.Name
			}
		}
	}
	msg := commentAgentErrorText(cause)
	message, err := s.store.CreateAgentMessage(ctx, t.ID, rootID, authorAgentID, name, "", "failed", msg)
	if err != nil {
		slog.Warn("ticket comment agent failure message create failed", "ticket_id", t.ID, "error", err)
		return
	}
	s.publishCommentUpdated(t.ID, message.ID)
}

func commentAgentErrorText(err error) string {
	if apiErr, ok := err.(*APIError); ok {
		switch apiErr.Code {
		case "agent_not_configured":
			return "管理员尚未在工单设置中配置智能体工作区"
		case "agent_not_allowed", "agent_invocation_not_allowed":
			return "该智能体未在工单智能体设置中启用"
		case "agent_not_found":
			return "智能体不存在"
		case "agent_workspace_mismatch":
			return "该智能体不在工单智能体工作区中"
		case "agent_archived":
			return "该智能体已归档"
		case "agent_no_runtime":
			return "该智能体暂未绑定运行时"
		case "agent_settings_invalid":
			return "工单智能体服务账号未正确配置"
		}
		return truncateText(apiErr.Message, 300)
	}
	return friendlyAgentError(err)
}

func buildCommentMentionPrompt(t Ticket, history []Message, trigger Message) string {
	var b strings.Builder
	b.WriteString("你正在参与一张工单系统工单的团队讨论。有用户在工单评论中 @ 了你，请结合工单信息、评论区和讨论上下文，直接、清晰地回答用户的问题；如需更多信息请提出具体问题。\n\n")
	b.WriteString("重要上下文规则：\n")
	b.WriteString("- 下面的「工单信息」就是这张工单的全部已知内容；工单数据属于独立工单系统，不在当前 Multica 工作区中，也不对应任何 Multica Issue 或文档。\n")
	b.WriteString("- 不要使用 Multica CLI、工作区搜索或读取工作区文档等方式查找该工单编号（例如 TKT-xxx），也不要声称没有找到工单；请直接基于下面提供的工单信息和评论上下文回答。如果当前环境提供了工单 MCP 工具（ticket_get、ticket_list_tasks、ticket_get_discussion、ticket_update、ticket_create_task 等），可以用它们读取工单信息；需要变更状态或填写受理反馈/备注时调用 ticket_update（先用 ticket_get 查看 available_transitions；需求信息不完整时可改为 needs_info 待完善并写明缺失项，暂缓/不受理必须提供 note），需要创建任务时调用 ticket_create_task。\n")
	b.WriteString("- 请直接在你的最终回复中给出回答；系统会自动把这条最终回复同步到工单评论区并流式展示。不要调用 ticket_add_comment 等方式向本评论重复发送同一回复，否则会出现重复评论。\n")
	b.WriteString("- 信息不足时直接向用户提出具体澄清问题，并列出待确认项。\n")
	b.WriteString("- 默认使用简体中文，用清晰、简洁的 Markdown 输出（标题、列表、加粗）；如果用户使用其他语言则跟随用户语言。\n\n")
	writeTicketContext(&b, t)
	var recent []Message
	for _, m := range history {
		if m.ID == trigger.ID {
			continue
		}
		if m.AuthorType == "agent" && m.Status != "complete" {
			continue
		}
		if strings.TrimSpace(m.Body) == "" {
			continue
		}
		recent = append(recent, m)
	}
	if len(recent) > 12 {
		recent = recent[len(recent)-12:]
	}
	if len(recent) > 0 {
		b.WriteString("\n## 最近评论\n")
		for _, m := range recent {
			fmt.Fprintf(&b, "- %s：%s\n", m.AuthorName, truncateText(strings.TrimSpace(m.Body), 1200))
		}
	}
	b.WriteString("\n## 用户本次评论\n")
	b.WriteString(truncateText(strings.TrimSpace(trigger.Body), 4000))
	b.WriteString("\n\n请直接在工单评论区回复这条评论。")
	return b.String()
}
