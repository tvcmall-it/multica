"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useT, useTimeAgo } from "../../i18n";
import { ReadonlyContent } from "../../editor";
import { cn } from "@multica/ui/lib/utils";
import type { ChatQuickAction } from "@multica/core/types/chat";
import { ticketApi, subscribeTicketEvents } from "../api";
import {
  applyCollectionDelta,
  collectionErrorMessage,
  mapCollectionState,
} from "../collection";
import { InitialAvatar } from "../labels";
import { normalizeTicketTime } from "../time";
import type {
  TicketCollectionMessage,
  TicketCollectionState,
} from "../types";

const EMPTY_COLLECTION_STATE: TicketCollectionState = {
  items: [],
  configured: false,
};

export interface TicketCollectionConversation {
  state: TicketCollectionState;
  loading: boolean;
  error: string | null;
  sending: boolean;
  start: (seed?: string) => Promise<void>;
  sendMessage: (body: string) => Promise<void>;
  reset: () => Promise<void>;
  clear: () => void;
  reload: () => Promise<void>;
}

/**
 * Loads and drives the requirement-collection conversation. It uses the same
 * ticket SSE stream as discussions so streamed agent replies appear live, with
 * a polling fallback while a reply is pending.
 */
export function useTicketCollectionConversation(): TicketCollectionConversation {
  const [state, setState] = useState<TicketCollectionState>(
    EMPTY_COLLECTION_STATE,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sessionId = state.session?.id ?? "";
  const sessionIdRef = useRef("");
  sessionIdRef.current = sessionId;
  const deltaVersionRef = useRef(0);
  const latestDeltasRef = useRef(new Map<string, string>());
  const generationRef = useRef(0);

  const clear = useCallback(() => {
    generationRef.current += 1;
    deltaVersionRef.current = 0;
    latestDeltasRef.current.clear();
    setState(EMPTY_COLLECTION_STATE);
    setLoading(false);
    setError(null);
    setSending(false);
  }, []);

  const load = useCallback(async (targetId?: string) => {
    const id = targetId ?? sessionIdRef.current;
    if (!id) return;
    const generation = generationRef.current;
    const version = deltaVersionRef.current;
    try {
      const dto = await ticketApi.getCollectionSession(id);
      if (generationRef.current !== generation) return;
      const mapped = mapCollectionState(dto);
      if (deltaVersionRef.current !== version) {
        setState({
          ...mapped,
          items: mapped.items.map((item) => {
            if (item.status !== "pending") return item;
            const streamed = latestDeltasRef.current.get(item.id);
            return streamed !== undefined ? { ...item, body: streamed } : item;
          }),
        });
        return;
      }
      setState(mapped);
      setError(null);
    } catch (err) {
      if (generationRef.current !== generation) return;
      setError(collectionErrorMessage(err).message ?? "load_failed");
    }
  }, []);

  const start = useCallback(
    async (seed?: string) => {
      const generation = ++generationRef.current;
      deltaVersionRef.current = 0;
      latestDeltasRef.current.clear();
      setLoading(true);
      setError(null);
      setSending(false);
      try {
        const dto = await ticketApi.getOrCreateCollectionSession();
        if (generationRef.current !== generation) return;
        const mapped = mapCollectionState(dto);
        setState(mapped);
        setLoading(false);
        if (
          mapped.configured &&
          mapped.session &&
          mapped.session.status === "active" &&
          mapped.items.length === 0 &&
          seed &&
          seed.trim()
        ) {
          setSending(true);
          try {
            const posted = await ticketApi.postCollectionMessage(
              mapped.session.id,
              { body: seed.trim() },
            );
            if (generationRef.current !== generation) return;
            setState(mapCollectionState(posted));
          } catch {
            if (generationRef.current !== generation) return;
            try {
              await load(mapped.session.id);
            } catch {
              // The composer remains available for a manual retry.
            }
          } finally {
            if (generationRef.current === generation) setSending(false);
          }
        }
      } catch (err) {
        if (generationRef.current !== generation) return;
        setError(collectionErrorMessage(err).message ?? "load_failed");
        setState(EMPTY_COLLECTION_STATE);
        setLoading(false);
      }
    },
    [load],
  );

  const sendMessage = useCallback(async (body: string) => {
    const id = sessionIdRef.current;
    if (!id) return;
    const generation = generationRef.current;
    setSending(true);
    try {
      const dto = await ticketApi.postCollectionMessage(id, {
        body: body.trim(),
      });
      if (generationRef.current !== generation) return;
      setState(mapCollectionState(dto));
      setError(null);
    } catch (err) {
      if (generationRef.current === generation) {
        try {
          await load(id);
        } catch {
          // Keep the previous state; the caller surfaces the error toast.
        }
      }
      throw err;
    } finally {
      if (generationRef.current === generation) setSending(false);
    }
  }, [load]);

  const reset = useCallback(async () => {
    const id = sessionIdRef.current;
    if (!id) return;
    const generation = ++generationRef.current;
    deltaVersionRef.current = 0;
    latestDeltasRef.current.clear();
    const dto = await ticketApi.resetCollectionSession(id);
    if (generationRef.current !== generation) return;
    setState(mapCollectionState(dto));
    setError(null);
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    const unsubscribe = subscribeTicketEvents({
      onEvent: (event) => {
        if (event.event === "ticket_collection:delta") {
          if (event.data.session_id !== sessionId) return;
          deltaVersionRef.current += 1;
          latestDeltasRef.current.set(event.data.message_id, event.data.body);
          setState((prev) =>
            applyCollectionDelta(prev, event.data.message_id, event.data.body),
          );
          return;
        }
        if (
          event.event === "ticket_collection:updated" &&
          event.data.session_id === sessionId
        ) {
          void load(sessionId);
        }
      },
    });
    return unsubscribe;
  }, [load, sessionId]);

  const hasPending = state.items.some((item) => item.status === "pending");
  useEffect(() => {
    if (!hasPending || !sessionId) return;
    const timer = window.setInterval(() => {
      void load(sessionId);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasPending, load, sessionId]);

  return {
    state,
    loading,
    error,
    sending,
    start,
    sendMessage,
    reset,
    clear,
    reload: load,
  };
}

function collectionSetupErrorText(
  errorCode: string | undefined,
  issue: string | undefined,
  t: ReturnType<typeof useT<"tickets">>["t"],
): string {
  switch (errorCode) {
    case "requirement_collector_not_configured":
      return t(($) => $.collection.not_configured);
    case "requirement_collector_not_allowed":
    case "requirement_collector_not_found":
    case "requirement_collector_workspace_mismatch":
    case "requirement_collector_archived":
    case "requirement_collector_no_runtime":
    case "agent_invocation_not_allowed":
    case "agent_settings_invalid":
      return t(($) => $.collection.unavailable);
    default:
      return issue || t(($) => $.collection.unavailable);
  }
}

export function TicketCollectionMessages({
  state,
  loading,
  error,
  onQuickAction,
  quickActionsDisabled = false,
}: {
  state: TicketCollectionState;
  loading: boolean;
  error: string | null;
  onQuickAction?: (action: ChatQuickAction) => void | Promise<unknown>;
  quickActionsDisabled?: boolean;
}) {
  const { t } = useT("tickets");
  const listRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);

  const scrollToEnd = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    if (state.items.length === 0) return;
    if (followRef.current) scrollToEnd();
  }, [scrollToEnd, state.items]);

  const onScroll = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    followRef.current =
      list.scrollHeight - list.scrollTop - list.clientHeight < 96;
  }, []);

  const showSetupIssue = !loading && !state.configured && !state.session;
  const setupText = collectionSetupErrorText(state.errorCode, state.issue, t);
  const latestAgentMessageId = [...state.items]
    .reverse()
    .find((item) => item.authorType === "agent" && item.status === "complete")?.id;

  return (
    <div
      ref={listRef}
      data-mc="ticket-collection-chat"
      data-collection-scroll
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-y-auto bg-background p-4 [overflow-anchor:none]"
    >
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4">
        {loading && state.items.length === 0 ? (
          <p className="my-auto py-8 text-center text-label text-muted-foreground">
            {t(($) => $.collection.loading)}
          </p>
        ) : showSetupIssue ? (
          <div
            data-mc="ticket-collection-unavailable"
            className="my-auto flex flex-col items-center gap-3 rounded-xl border border-dashed border-border/70 bg-surface-raised px-4 py-8 text-center"
          >
            <p className="text-body font-medium text-foreground">
              {setupText}
            </p>
            <a
              href="/tickets/settings?tab=requirements&section=requirement-collector"
              className="rounded-md bg-brand/10 px-3 py-1.5 text-label font-medium text-brand transition-colors hover:bg-brand/15"
            >
              {t(($) => $.collection.open_settings)}
            </a>
          </div>
        ) : error && state.items.length === 0 ? (
          <p className="my-auto py-8 text-center text-label text-destructive">
            {t(($) => $.collection.load_failed)}
          </p>
        ) : state.items.length === 0 ? (
          <div
            data-mc="ticket-collection-empty"
            className="my-auto flex flex-col items-center gap-4 py-4 text-center"
          >
            <InitialAvatar
              name={state.agent?.name ?? "需求收集智能体"}
              avatarUrl={state.agent?.avatarUrl}
              size="md"
              kind="agent"
            />
            <div className="max-w-md space-y-1.5">
              <p className="text-title font-semibold tracking-tight text-foreground">
                {t(($) => $.collection.empty_title)}
              </p>
              <p className="text-label leading-relaxed text-muted-foreground">
                {t(($) => $.collection.empty)}
              </p>
            </div>
            <div className="w-full max-w-md rounded-xl border border-border/70 bg-surface-raised p-3.5 text-left">
              <p className="text-caption font-medium text-foreground">
                {t(($) => $.collection.empty_guide_title)}
              </p>
              <ul className="mt-2 space-y-1.5 text-caption leading-relaxed text-muted-foreground">
                {[
                  t(($) => $.collection.empty_guide_context),
                  t(($) => $.collection.empty_guide_value),
                  t(($) => $.collection.empty_guide_scope),
                  t(($) => $.collection.empty_guide_schedule),
                ].map((message) => (
                  <li key={message} className="flex gap-2">
                    <span
                      aria-hidden
                      className="mt-1.5 size-1 shrink-0 rounded-full bg-brand/70"
                    />
                    <span>{message}</span>
                  </li>
                ))}
              </ul>
            </div>
            <p className="w-full max-w-md rounded-lg bg-muted/50 px-3 py-2 text-left text-caption leading-relaxed text-muted-foreground">
              {t(($) => $.collection.empty_example)}
            </p>
            <p className="max-w-md text-caption leading-relaxed text-muted-foreground">
              {t(($) => $.collection.empty_note)}
            </p>
          </div>
        ) : (
          state.items.map((item) => (
            <CollectionMessageRow
              key={item.id}
              item={item}
              onQuickAction={onQuickAction}
              quickActionsDisabled={quickActionsDisabled}
              showQuickActions={item.id === latestAgentMessageId}
            />
          ))
        )}
      </div>
    </div>
  );
}

function CollectionMessageRow({
  item,
  onQuickAction,
  quickActionsDisabled,
  showQuickActions,
}: {
  item: TicketCollectionMessage;
  onQuickAction?: (action: ChatQuickAction) => void | Promise<unknown>;
  quickActionsDisabled: boolean;
  showQuickActions: boolean;
}) {
  const { t } = useT("tickets");
  const { t: tChat } = useT("chat");
  const timeAgo = useTimeAgo();
  const isAgent = item.authorType === "agent";
  const pending = item.status === "pending";
  const failed = item.status === "failed";
  const streamingBody = pending ? item.body.trim() : "";

  if (!isAgent) {
    return (
      <div
        data-collection-message
        data-author-type="member"
        data-status={item.status}
        className="flex items-start justify-end gap-3"
      >
        <div className="flex min-w-0 max-w-[85%] flex-col items-end gap-1">
          <div
            className={cn(
              "rounded-2xl px-3.5 py-2.5 text-body leading-relaxed",
              failed
                ? "bg-destructive/10 text-destructive"
                : "bg-muted/60 text-foreground",
            )}
          >
            {pending ? (
              streamingBody ? (
                <ReadonlyContent
                  content={streamingBody}
                  className="text-body leading-relaxed text-foreground"
                />
              ) : (
                <p className="animate-pulse text-body text-muted-foreground motion-reduce:animate-none">
                  {t(($) => $.collection.pending)}
                </p>
              )
            ) : failed ? (
              <p className="whitespace-pre-wrap break-words text-body text-destructive">
                {t(($) => $.collection.failed)}
                {item.error ? `：${item.error}` : ""}
              </p>
            ) : (
              <ReadonlyContent
                content={item.body}
                className="text-body leading-relaxed text-foreground"
              />
            )}
          </div>
          <span className="pr-1 text-caption text-muted-foreground">
            {timeAgo(normalizeTicketTime(item.createdAt))}
          </span>
        </div>
        <InitialAvatar
          name={item.authorName}
          avatarUrl={item.authorAvatarUrl}
          size="md"
          kind="member"
          className="mt-0.5 shrink-0"
        />
      </div>
    );
  }

  return (
    <div
      data-collection-message
      data-author-type="agent"
      data-status={item.status}
      className="flex items-start gap-3"
    >
      <InitialAvatar
        name={item.authorName}
        avatarUrl={item.authorAvatarUrl}
        size="md"
        kind="agent"
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-label font-semibold text-foreground">
            {item.authorName}
          </span>
          <span className="rounded-full bg-brand/10 px-2 py-0.5 text-micro font-medium text-brand">
            {t(($) => $.collection.agent_badge)}
          </span>
          <span className="text-caption text-muted-foreground">
            {timeAgo(normalizeTicketTime(item.createdAt))}
          </span>
        </div>
        <div
          className={cn(
            "mt-1.5 rounded-lg border px-3.5 py-3 shadow-surface",
            failed
              ? "border-destructive/30 bg-destructive/5"
              : "border-border/60 bg-surface-raised",
          )}
        >
          {pending ? (
            streamingBody ? (
              <ReadonlyContent
                content={streamingBody}
                className="text-body leading-relaxed text-foreground"
              />
            ) : (
              <p className="animate-pulse text-body text-muted-foreground motion-reduce:animate-none">
                {t(($) => $.collection.pending)}
              </p>
            )
          ) : failed ? (
            <p className="whitespace-pre-wrap break-words text-body text-destructive">
              {t(($) => $.collection.failed)}
              {item.error ? `：${item.error}` : ""}
            </p>
          ) : (
            <ReadonlyContent
              content={item.body}
              className="text-body leading-relaxed text-foreground"
            />
          )}
        </div>
        {(item.quickActions?.length ?? 0) > 0 &&
          showQuickActions &&
          onQuickAction &&
          !pending &&
          !failed && (
          <CollectionQuickActions
            actions={item.quickActions ?? []}
            disabled={quickActionsDisabled}
            onSelect={onQuickAction}
            ariaLabel={tChat(($) => $.message_list.quick_actions_aria)}
          />
        )}
      </div>
    </div>
  );
}

function CollectionQuickActions({
  actions,
  disabled,
  onSelect,
  ariaLabel,
}: {
  actions: ChatQuickAction[];
  disabled: boolean;
  onSelect: (action: ChatQuickAction) => void | Promise<unknown>;
  ariaLabel: string;
}) {
  const [submitting, setSubmitting] = useState(false);
  const blocked = disabled || submitting;

  const handleSelect = async (action: ChatQuickAction) => {
    if (blocked) return;
    setSubmitting(true);
    try {
      await onSelect({
        ...action,
        prompt: action.prompt?.trim() || action.label,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-slot="ticket-collection-follow-up-suggestions"
      className="mt-2.5 flex flex-wrap items-center gap-1.5"
      aria-label={ariaLabel}
    >
      {actions.slice(0, 3).map((action, index) => (
        <button
          key={action.label + "-" + index}
          type="button"
          data-slot="ticket-collection-follow-up-suggestion"
          disabled={blocked}
          onClick={() => void handleSelect(action)}
          className={cn(
            "group/followup inline-flex max-w-full items-center gap-1.5 rounded-button border px-2.5 py-1 text-left text-label leading-snug transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none",
            action.primary
              ? "border-brand/35 bg-brand/5 text-brand hover:border-brand/50 hover:bg-brand/10"
              : "border-border/75 bg-surface text-foreground hover:border-border hover:bg-muted",
          )}
        >
          <span className="min-w-0 truncate">{action.label}</span>
        </button>
      ))}
    </div>
  );
}
