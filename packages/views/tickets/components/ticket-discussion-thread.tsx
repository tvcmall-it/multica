"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { Send } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { isImeComposing } from "@multica/core/utils";
import { ReadonlyContent } from "../../editor";
import { useT, useTimeAgo } from "../../i18n";
import { ticketApi, subscribeTicketEvents } from "../api";
import { mapDiscussionState } from "../discussion";
import { InitialAvatar } from "../labels";
import { normalizeTicketTime } from "../time";
import type { TicketDiscussionMessage, TicketDiscussionState } from "../types";

const EMPTY_STATE: TicketDiscussionState = {
  items: [],
  agents: [],
  configured: false,
};

/**
 * Ticket-scoped shared discussion thread. Human messages live in tk and every
 * viewer of the ticket can read them; inviting an agent starts a ticket-scoped
 * Chat task in the fixed workspace configured under Settings.
 */
export function TicketDiscussionThread({
  ticketId,
  ticketRef,
}: {
  /** Backend ticket UUID (or mock id) used to match SSE ticket_id. */
  ticketId: string;
  /** Human-readable ticket reference used for REST calls. */
  ticketRef: string;
}) {
  const { t } = useT("tickets");
  const timeAgo = useTimeAgo();
  const [state, setState] = useState<TicketDiscussionState>(EMPTY_STATE);
  const [body, setBody] = useState("");
  const [agentId, setAgentId] = useState("");
  const [sending, setSending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const dto = await ticketApi.getDiscussion(ticketRef);
      setState(mapDiscussionState(dto));
      setLoadFailed(false);
      setLoaded(true);
    } catch {
      setLoadFailed(true);
      setLoaded(true);
    }
  }, [ticketRef]);

  useEffect(() => {
    setState(EMPTY_STATE);
    setLoaded(false);
    setLoadFailed(false);
    setAgentId("");
    void load();
  }, [load]);

  useEffect(() => {
    const unsubscribe = subscribeTicketEvents({
      onEvent: (event) => {
        if (
          event.event === "ticket_discussion:updated" &&
          event.data.ticket_id === ticketId
        ) {
          void load();
        }
      },
    });
    return unsubscribe;
  }, [load, ticketId]);

  const hasPending = state.items.some((item) => item.status === "pending");
  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      void load();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasPending, load]);

  const submit = async () => {
    const trimmed = body.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      const dto = await ticketApi.postDiscussionMessage(ticketRef, {
        body: trimmed,
        ...(agentId ? { agent_id: agentId } : {}),
      });
      setState(mapDiscussionState(dto));
      setBody("");
    } catch {
      toast.error(t(($) => $.discussion.send_failed));
      void load();
    } finally {
      setSending(false);
    }
  };

  return (
    <section data-mc="ticket-discussion" className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-title-sm font-semibold">
            {t(($) => $.discussion.title)}
          </h2>
          <p className="mt-1 text-caption text-muted-foreground">
            {t(($) => $.discussion.description)}
          </p>
        </div>
      </div>

      <div className="mt-3 overflow-hidden rounded-lg border border-border bg-card/30">
        <div className="flex max-h-96 flex-col gap-3 overflow-y-auto p-3">
          {state.items.length === 0 ? (
            <p className="py-4 text-center text-label text-muted-foreground">
              {loadFailed
                ? t(($) => $.discussion.load_failed)
                : loaded
                  ? t(($) => $.discussion.empty)
                  : t(($) => $.discussion.loading)}
            </p>
          ) : (
            state.items.map((item) => (
              <DiscussionMessageRow key={item.id} item={item} timeAgo={timeAgo} />
            ))
          )}
        </div>

        <div className="border-t border-border p-2.5">
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder={t(($) => $.discussion.placeholder)}
            aria-label={t(($) => $.discussion.placeholder)}
            rows={2}
            disabled={sending}
            onKeyDown={(event) => {
              if (isImeComposing(event)) return;
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit();
              }
            }}
            className="min-h-14 w-full resize-none bg-transparent px-1 py-1 text-body leading-relaxed text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60"
          />
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <select
                value={agentId}
                onChange={(event) => setAgentId(event.target.value)}
                aria-label={t(($) => $.discussion.agent_label)}
                disabled={sending || state.agents.length === 0}
                className="h-8 max-w-56 rounded-md border border-border bg-background px-2 text-caption text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-60"
              >
                <option value="">{t(($) => $.discussion.agent_none)}</option>
                {state.agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>
              <span className="hidden truncate text-caption text-muted-foreground sm:inline">
                {state.configured && state.agents.length > 0
                  ? t(($) => $.discussion.agent_hint)
                  : t(($) => $.discussion.agent_not_configured)}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => void submit()}
              disabled={!body.trim() || sending}
              className="shrink-0"
            >
              <Send className="size-3.5" />
              {sending
                ? t(($) => $.discussion.sending)
                : t(($) => $.discussion.send)}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function DiscussionMessageRow({
  item,
  timeAgo,
}: {
  item: TicketDiscussionMessage;
  timeAgo: (value: string) => string;
}) {
  const { t } = useT("tickets");
  const isAgent = item.authorType === "agent";
  const pending = item.status === "pending";
  const failed = item.status === "failed";

  return (
    <div
      data-discussion-message
      data-author-type={item.authorType}
      data-status={item.status}
      className="flex items-start gap-2.5"
    >
      <InitialAvatar
        name={item.authorName}
        size="sm"
        kind={isAgent ? "agent" : "member"}
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-label font-medium text-foreground">
            {item.authorName}
          </span>
          {isAgent && (
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">
              {t(($) => $.discussion.agent_badge)}
            </span>
          )}
          <span className="text-caption text-muted-foreground">
            {timeAgo(normalizeTicketTime(item.createdAt))}
          </span>
        </div>
        {pending ? (
          <p className="mt-1 animate-pulse text-body text-muted-foreground">
            {t(($) => $.discussion.pending)}
          </p>
        ) : failed ? (
          <p
            className={cn(
              "mt-1 whitespace-pre-wrap break-words text-body text-destructive",
            )}
          >
            {t(($) => $.discussion.failed)}
            {item.error ? `：${item.error}` : ""}
          </p>
        ) : (
          <ReadonlyContent
            content={item.body}
            className="mt-1 text-body leading-relaxed text-foreground"
          />
        )}
      </div>
    </div>
  );
}
