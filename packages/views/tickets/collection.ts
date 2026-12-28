import type { CollectionStateDTO } from "./api";
import type { TicketCollectionMessage, TicketCollectionState } from "./types";

export function mapCollectionState(dto: CollectionStateDTO): TicketCollectionState {
  const session = dto.session
    ? {
        id: dto.session.id,
        memberId: dto.session.member_id,
        agentId: dto.session.agent_id,
        workspaceId: dto.session.workspace_id,
        actorUserId: dto.session.actor_user_id,
        chatSessionId: dto.session.chat_session_id,
        status:
          dto.session.status === "committed"
            ? ("committed" as const)
            : dto.session.status === "cancelled"
              ? ("cancelled" as const)
              : ("active" as const),
        ticketId: dto.session.ticket_id || undefined,
        createdAt: dto.session.created_at,
        updatedAt: dto.session.updated_at,
      }
    : undefined;
  const agent = dto.agent
    ? {
        id: dto.agent.id,
        name: dto.agent.name,
        description: dto.agent.description || undefined,
        avatarUrl: dto.agent.avatar_url || undefined,
      }
    : undefined;
  return {
    session,
    agent,
    items: (dto.items ?? []).map((message) => ({
      id: message.id,
      sessionId: message.session_id,
      authorType: message.author_type === "agent" ? "agent" : "member",
      authorMemberId: message.author_member_id || undefined,
      authorAgentId: message.author_agent_id || undefined,
      authorName: message.author_name || (message.author_type === "agent" ? "智能体" : "成员"),
      authorAvatarUrl: message.author_avatar_url || undefined,
      body: message.body,
      quickActions: (message.quick_actions ?? [])
        .filter((action) => action && action.label.trim())
        .slice(0, 3)
        .map((action) => ({
          label: action.label,
          prompt: action.prompt?.trim() || action.label,
          ...(action.primary ? { primary: true } : {}),
        })),
      status:
        message.status === "pending"
          ? "pending"
          : message.status === "failed"
            ? "failed"
            : "complete",
      error: message.error || undefined,
      createdAt: message.created_at,
      updatedAt: message.updated_at,
    })),
    configured: Boolean(dto.configured),
    errorCode: dto.error_code || undefined,
    issue: dto.issue || undefined,
  };
}

export function applyCollectionDelta(
  state: TicketCollectionState,
  messageId: string,
  body: string,
): TicketCollectionState {
  let changed = false;
  const items = state.items.map((item) => {
    if (item.id !== messageId || item.body === body) return item;
    changed = true;
    return { ...item, body };
  });
  return changed ? { ...state, items } : state;
}

export function collectionErrorMessage(error: unknown): {
  code?: string;
  message?: string;
} {
  if (!error || typeof error !== "object") return {};
  const record = error as {
    message?: unknown;
    body?: { code?: unknown; error?: unknown };
  };
  return {
    code: typeof record.body?.code === "string" ? record.body.code : undefined,
    message:
      typeof record.body?.error === "string"
        ? record.body.error
        : typeof record.message === "string"
          ? record.message
          : undefined,
  };
}

export function deriveCollectionTitle(items: readonly TicketCollectionMessage[]): string {
  for (const item of items) {
    if (item.authorType !== "member") continue;
    for (const rawLine of item.body.split("\n")) {
      const line = rawLine
        .trim()
        .replace(/^[#>*\-•\d.、)\s]+/u, "")
        .trim();
      if (!line) continue;
      return line.length > 80 ? `${line.slice(0, 80)}…` : line;
    }
  }
  return "";
}

export function buildCollectionDescription(
  items: readonly TicketCollectionMessage[],
): string {
  const blocks: string[] = [];
  for (const item of items) {
    const body = item.body.trim();
    if (item.status !== "complete" || !body) continue;
    const role = item.authorType === "agent" ? "需求收集智能体" : "提报人";
    blocks.push(`**${role}（${item.authorName}）**\n\n${body}`);
  }
  if (blocks.length === 0) return "";
  return `## 需求收集对话\n\n${blocks.join("\n\n")}`;
}
