"use client";

import { useMemo } from "react";
import type { TimelineEntry } from "@multica/core/types";
import {
  ThreadMinimap,
  type ThreadMinimapActorApi,
  type ThreadMinimapThread,
} from "../../issues/components/thread-minimap";
import { listMembers } from "../permissions-data";
import { normalizeTicketTime } from "../time";
import type { Ticket, TicketMessage } from "../types";

// Ticket entries carry their own actor name/avatar, so the shared minimap never
// needs the workspace actor directory (which is unavailable outside a workspace route).
const TICKET_MINIMAP_ACTORS: ThreadMinimapActorApi = {
  getActorName: (_type, id) => id,
  getActorInitials: (_type, _id, nameOverride) => {
    const name = nameOverride ?? "";
    return (
      name
        .split(" ")
        .map((word) => word[0])
        .join("")
        .toUpperCase()
        .slice(0, 2) || "?"
    );
  },
  getActorAvatarUrl: () => null,
};

/**
 * Right-edge quick-jump outline for a ticket, mirroring the Issues detail
 * thread minimap: description → tasks → comment threads and their replies.
 */
export function TicketThreadMinimap({
  ticket,
  scrollContainerEl,
  onJumpComment,
  tasks,
  className,
}: {
  ticket: Ticket;
  scrollContainerEl: HTMLElement | null;
  onJumpComment: (commentId: string) => void;
  tasks?: { done: number; total: number; label: string; onJump: () => void };
  className?: string;
}) {
  const threads = useMemo<ThreadMinimapThread[]>(() => {
    const members = listMembers();
    const findMember = (name: string) =>
      members.find(
        (member) =>
          member.name === name ||
          member.email === name ||
          member.id === name ||
          member.userId === name,
      );

    const entryFor = (message: TicketMessage): TimelineEntry => {
      const isAgent = message.author === "agent";
      const member = isAgent ? undefined : findMember(message.authorName);
      return {
        type: "comment",
        id: message.id,
        actor_type: isAgent ? "agent" : "member",
        actor_id:
          (isAgent ? message.authorAgentId : member?.userId || member?.id) ||
          message.authorName,
        actor_name: message.authorName,
        actor_avatar_url: message.authorAvatarUrl || member?.avatarUrl || undefined,
        created_at: normalizeTicketTime(message.at),
        content: message.body,
        parent_id: message.parentId ?? null,
      };
    };

    const live = ticket.messages.filter((message) => !message.deletedAt);
    const repliesByParent = new Map<string, TicketMessage[]>();
    for (const message of live) {
      if (!message.parentId) continue;
      const replies = repliesByParent.get(message.parentId);
      if (replies) replies.push(message);
      else repliesByParent.set(message.parentId, [message]);
    }

    return live
      .filter((message) => !message.parentId)
      .map((root) => {
        const replies = repliesByParent.get(root.id) ?? [];
        const rootEntry = entryFor(root);
        const replyEntries = replies.map(entryFor);
        const seen = new Set<string>();
        const participants: TimelineEntry[] = [];
        for (const entry of [rootEntry, ...replyEntries]) {
          const key = `${entry.actor_type}:${entry.actor_id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          participants.push(entry);
        }
        const resolvedReply = replies.find((message) => message.resolved);
        return {
          id: root.id,
          entry: rootEntry,
          resolved: Boolean(root.resolved) || Boolean(resolvedReply),
          participants,
          replies: replyEntries,
          resolutionReplyId: resolvedReply?.id ?? null,
        };
      });
  }, [ticket.messages]);

  const description = useMemo(
    () => ({
      targetId: "ticket-description-section",
      title: ticket.title,
      onJump: () => {
        if (scrollContainerEl) scrollContainerEl.scrollTop = 0;
      },
    }),
    [scrollContainerEl, ticket.title],
  );

  const subIssues = tasks
    ? {
        targetId: "ticket-tasks-section",
        done: tasks.done,
        total: tasks.total,
        onJump: tasks.onJump,
      }
    : undefined;

  return (
    <ThreadMinimap
      description={description}
      subIssues={subIssues}
      threads={threads}
      scrollContainerEl={scrollContainerEl}
      onJump={onJumpComment}
      actors={TICKET_MINIMAP_ACTORS}
      subIssuesLabel={tasks?.label}
      className={className}
    />
  );
}
