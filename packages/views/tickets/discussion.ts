import type { DiscussionStateDTO } from "./api";
import type { TicketDiscussionMessage, TicketDiscussionState } from "./types";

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
      authorAvatarUrl: message.author_avatar_url || undefined,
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
    defaultAgentId: dto.default_agent_id || undefined,
    configured: Boolean(dto.configured),
  };
}

/**
 * Applies a live streaming delta to the pending agent reply. Unchanged rows
 * keep their object identity so memoized message rows skip re-rendering.
 */
export function applyDiscussionDelta(
  state: TicketDiscussionState,
  messageId: string,
  body: string,
): TicketDiscussionState {
  let changed = false;
  const items = state.items.map((item) => {
    if (item.id !== messageId || item.body === body) return item;
    changed = true;
    return { ...item, body };
  });
  return changed ? { ...state, items } : state;
}

export interface TicketDiscussionTurn {
  /** Message id used as the turn's anchor in the thread list. */
  id: string;
  /** Index of the anchor message inside the discussion items array. */
  itemIndex: number;
  /** 1-based human turn number. */
  turnNumber: number;
  /** Human prompt markdown that opened this turn. */
  prompt: string;
  /** Latest agent reply markdown in this turn, when one exists. */
  replySnippet?: string;
  /** True while the agent reply is still streaming or pending. */
  isStreaming?: boolean;
  /** True when the agent reply failed. */
  isFailed?: boolean;
}

/**
 * Groups shared discussion messages into user-initiated turns for the outline
 * minimap. Every human message opens a turn and subsequent agent messages are
 * folded into that turn's reply preview. A leading agent message (no human
 * prompt yet) still becomes its own turn so the outline can reach it.
 */
export function buildDiscussionTurns(
  items: readonly TicketDiscussionMessage[],
): TicketDiscussionTurn[] {
  const turns: TicketDiscussionTurn[] = [];
  for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
    const item = items[itemIndex]!;
    if (item.authorType === "system") continue;
    if (item.authorType === "member") {
      turns.push({
        id: item.id,
        itemIndex,
        turnNumber: turns.length + 1,
        prompt: item.body,
      });
      continue;
    }
    const current = turns[turns.length - 1];
    if (current) {
      if (item.body.trim()) current.replySnippet = item.body;
      current.isStreaming = item.status === "pending";
      current.isFailed = item.status === "failed";
      continue;
    }
    turns.push({
      id: item.id,
      itemIndex,
      turnNumber: turns.length + 1,
      prompt: item.body,
      isStreaming: item.status === "pending",
      isFailed: item.status === "failed",
    });
  }
  return turns;
}
