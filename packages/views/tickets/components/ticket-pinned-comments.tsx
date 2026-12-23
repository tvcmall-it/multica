"use client";

import { Pin } from "@multica/ui/icons";
import { Card } from "@multica/ui/components/ui/card";
import { cn } from "@multica/ui/lib/utils";
import { useT, useTimeAgo } from "../../i18n";
import { InitialAvatar } from "../labels";
import { normalizeTicketTime } from "../time";
import type { TicketMessage } from "../types";

function pinnedPreview(body: string): string {
  return body
    .replace(/<[^>]*>/g, " ")
    .replace(/[#>*_`~-]+/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Ticket adaptation of Multica Issues' PinnedComments component: one row per
 * pinned comment above the activity timeline, jumping to the full comment.
 */
export function TicketPinnedComments({
  messages,
  onJump,
}: {
  messages: TicketMessage[];
  onJump: (messageId: string) => void;
}) {
  const { t } = useT("tickets");
  const timeAgo = useTimeAgo();
  if (messages.length === 0) return null;

  return (
    <Card
      role="region"
      aria-label={t(($) => $.detail.pinned_comments)}
      className="mt-4 !py-0 !gap-0 overflow-hidden"
    >
      {messages.map((message, index) => (
        <button
          key={message.id}
          type="button"
          onClick={() => onJump(message.id)}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-muted/50",
            index > 0 && "border-t border-border/50",
          )}
        >
          <Pin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <InitialAvatar name={message.authorName} size="sm" />
          <span className="shrink-0 text-body font-medium">
            {message.authorName}
          </span>
          <span className="min-w-0 flex-1 truncate text-body text-muted-foreground">
            {pinnedPreview(message.body)}
          </span>
          <span className="shrink-0 text-label text-muted-foreground">
            {timeAgo(normalizeTicketTime(message.at))}
          </span>
        </button>
      ))}
    </Card>
  );
}
