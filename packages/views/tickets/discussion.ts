import type { DiscussionStateDTO } from "./api";
import type { TicketDiscussionState } from "./types";

export function mapDiscussionState(dto: DiscussionStateDTO): TicketDiscussionState {
  return {
    items: (dto.items ?? []).map((message) => ({
      id: message.id,
      ticketId: message.ticket_id,
      authorType:
        message.author_type === "agent"
          ? "agent"
          : message.author_type === "system"
            ? "system"
            : "member",
      authorMemberId: message.author_member_id || undefined,
      authorAgentId: message.author_agent_id || undefined,
      authorName: message.author_name || "成员",
      body: message.body,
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
    agents: (dto.agents ?? []).map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.description || undefined,
    })),
    configured: Boolean(dto.configured),
  };
}
