"use client";

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { useReducedMotion } from "@multica/core/appearance";
import { Button } from "@multica/ui/components/ui/button";
import { Send } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ContentEditor, ReadonlyContent, type ContentEditorRef } from "../../editor";
import { useT, useTimeAgo } from "../../i18n";
import { LINE_SCROLL_PX } from "../../common/task-transcript/transcript-follow";
import {
  ChatTurnMinimap,
  type ChatTurnMinimapItem,
} from "../../chat/components/chat-turn-minimap";
import {
  createChatBottomFollow,
  type ChatBottomFollow,
} from "../../chat/components/stick-to-bottom";
import { ticketApi, subscribeTicketEvents } from "../api";
import {
  applyDiscussionDelta,
  buildDiscussionTurns,
  mapDiscussionState,
} from "../discussion";
import { InitialAvatar } from "../labels";
import { normalizeTicketTime } from "../time";
import type { TicketDiscussionMessage, TicketDiscussionState } from "../types";
import { uploadTicketEditorFile } from "./ticket-editor-upload";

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
  defaultAgentId,
  className,
  onStreamingMessageId,
}: {
  /** Backend ticket UUID (or mock id) used to match SSE ticket_id. */
  ticketId: string;
  /** Human-readable ticket reference used for REST calls. */
  ticketRef: string;
  /** Agent assigned to the ticket, preselected once when it is allowed. */
  defaultAgentId?: string;
  className?: string;
  /** Reports the message currently receiving live deltas to the host dock. */
  onStreamingMessageId?: (messageId: string) => void;
}) {
  const { t } = useT("tickets");
  const [state, setState] = useState<TicketDiscussionState>(EMPTY_STATE);
  const [body, setBody] = useState("");
  const [agentId, setAgentId] = useState("");
  const [sending, setSending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const agentTouchedRef = useRef(false);
  const preferredAgentRef = useRef(defaultAgentId);
  preferredAgentRef.current = defaultAgentId;
  const messageListRef = useRef<HTMLDivElement>(null);
  const messageContentRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ContentEditorRef>(null);
  const [scrollContainerEl, setScrollContainerEl] = useState<HTMLDivElement | null>(null);
  const followRef = useRef<ChatBottomFollow | null>(null);
  if (followRef.current === null) {
    followRef.current = createChatBottomFollow({ initialFollowing: true });
  }
  const follow = followRef.current;
  follow.setActive(true);
  const reduceMotion = useReducedMotion();
  const attachMessageList = useCallback((node: HTMLDivElement | null) => {
    messageListRef.current = node;
    setScrollContainerEl(node);
  }, []);
  const pinToBottom = useCallback(() => {
    const list = messageListRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, []);
  const deltaVersionRef = useRef(0);
  const latestDeltasRef = useRef(new Map<string, string>());
  const onStreamingMessageIdRef = useRef(onStreamingMessageId);
  onStreamingMessageIdRef.current = onStreamingMessageId;

  const applyLoadedState = useCallback((mapped: TicketDiscussionState) => {
    setState(mapped);
    setLoadFailed(false);
    setLoaded(true);
    if (!agentTouchedRef.current) {
      const preferred = preferredAgentRef.current;
      if (preferred && mapped.agents.some((agent) => agent.id === preferred)) {
        setAgentId(preferred);
      }
    }
  }, []);

  const load = useCallback(async () => {
    const version = deltaVersionRef.current;
    try {
      const dto = await ticketApi.getDiscussion(ticketRef);
      const mapped = mapDiscussionState(dto);
      // A live delta landed while this snapshot was in flight; keep the newer
      // streamed body for pending replies instead of regressing to the snapshot.
      if (deltaVersionRef.current !== version) {
        applyLoadedState({
          ...mapped,
          items: mapped.items.map((item) => {
            if (item.status !== "pending") return item;
            const streamed = latestDeltasRef.current.get(item.id);
            return streamed !== undefined ? { ...item, body: streamed } : item;
          }),
        });
        return;
      }
      applyLoadedState(mapped);
    } catch {
      setLoadFailed(true);
      setLoaded(true);
    }
  }, [applyLoadedState, ticketRef]);

  useEffect(() => {
    agentTouchedRef.current = false;
    follow.reset();
    deltaVersionRef.current = 0;
    latestDeltasRef.current.clear();
    setState(EMPTY_STATE);
    setLoaded(false);
    setLoadFailed(false);
    setAgentId("");
    setBody("");
    editorRef.current?.clearContent();
    void load();
  }, [follow, load]);

  // Pin to the latest message when the thread first loads (or while the user
  // is already reading the live end), matching the main Chat list. Layout
  // effect keeps the first painted frame at the bottom instead of flashing
  // the oldest message.
  useLayoutEffect(() => {
    if (state.items.length === 0 || !follow.isFollowing()) return;
    pinToBottom();
  }, [follow, pinToBottom, state.items]);

  // Reuse the Chat list's bottom-stick latch (reader intent from wheel/touch/
  // keyboard/drag input, resize pinning, and unattributed layout-shift
  // recovery) so the ticket conversation follows streaming replies exactly
  // like the main chat surface.
  useEffect(() => {
    const list = scrollContainerEl;
    const content = messageContentRef.current;
    if (!list) return;
    const metrics = () => ({
      scrollTop: list.scrollTop,
      scrollHeight: list.scrollHeight,
      clientHeight: list.clientHeight,
    });
    follow.onResize(metrics());

    const onResize = () => {
      if (follow.onResize(metrics())) pinToBottom();
    };
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
    observer?.observe(list);
    if (content) observer?.observe(content);

    let inputFrame: number | null = null;
    const cancelInputFrame = () => {
      if (inputFrame !== null) {
        cancelAnimationFrame(inputFrame);
        inputFrame = null;
      }
    };
    const stageInput = (delta: number) => {
      follow.input(delta);
      cancelInputFrame();
      inputFrame = requestAnimationFrame(() => {
        inputFrame = null;
        follow.endInputFrame();
      });
    };
    const stageKeyInput = (delta: number) => {
      cancelInputFrame();
      follow.input(delta);
    };

    const onScroll = () => {
      if (follow.onScroll(metrics())) pinToBottom();
    };
    const onWheel = (event: WheelEvent) => {
      const scale =
        event.deltaMode === 1
          ? LINE_SCROLL_PX
          : event.deltaMode === 2
            ? list.clientHeight
            : 1;
      stageInput(-event.deltaY * scale);
    };
    let touchId: number | null = null;
    let lastTouchY: number | null = null;
    const trackedTouch = (touches: TouchList) =>
      Array.from(touches).find((touch) => touch.identifier === touchId);
    const onTouchStart = (event: TouchEvent) => {
      if (touchId !== null) return;
      const touch = event.changedTouches[0] ?? event.touches[0];
      if (!touch) return;
      touchId = touch.identifier;
      lastTouchY = touch.clientY;
      follow.touchStart();
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = trackedTouch(event.touches);
      if (!touch) return;
      if (lastTouchY !== null) stageInput(touch.clientY - lastTouchY);
      lastTouchY = touch.clientY;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (touchId === null || trackedTouch(event.touches)) return;
      touchId = null;
      lastTouchY = null;
      follow.touchEnd();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        event.key === " " &&
        !event.shiftKey &&
        target &&
        (target.tagName === "BUTTON" ||
          target.tagName === "A" ||
          target.tagName === "SUMMARY")
      ) {
        return;
      }
      if (event.key === "ArrowUp") stageKeyInput(LINE_SCROLL_PX);
      else if (event.key === "ArrowDown") stageKeyInput(-LINE_SCROLL_PX);
      else if (event.key === "PageUp") stageKeyInput(list.clientHeight);
      else if (event.key === "PageDown") stageKeyInput(-list.clientHeight);
      else if (event.key === " ")
        stageKeyInput(event.shiftKey ? list.clientHeight : -list.clientHeight);
      else if (event.key === "Home") stageKeyInput(list.scrollHeight);
      else if (event.key === "End") stageKeyInput(-list.scrollHeight);
    };
    const onMouseDown = (event: MouseEvent) => {
      follow.pointerDown(event.target === list);
    };
    const onMouseUp = () => {
      follow.pointerUp();
    };

    list.addEventListener("scroll", onScroll, { passive: true });
    list.addEventListener("wheel", onWheel, { passive: true });
    list.addEventListener("touchstart", onTouchStart, { passive: true });
    list.addEventListener("touchmove", onTouchMove, { passive: true });
    list.addEventListener("touchend", onTouchEnd, { passive: true });
    list.addEventListener("touchcancel", onTouchEnd, { passive: true });
    list.addEventListener("keydown", onKeyDown);
    list.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp, { capture: true });
    return () => {
      cancelInputFrame();
      follow.endInputFrame();
      observer?.disconnect();
      list.removeEventListener("scroll", onScroll);
      list.removeEventListener("wheel", onWheel);
      list.removeEventListener("touchstart", onTouchStart);
      list.removeEventListener("touchmove", onTouchMove);
      list.removeEventListener("touchend", onTouchEnd);
      list.removeEventListener("touchcancel", onTouchEnd);
      list.removeEventListener("keydown", onKeyDown);
      list.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp, { capture: true });
    };
  }, [follow, pinToBottom, scrollContainerEl]);

  const scrollListTo = useCallback(
    (list: HTMLDivElement, top: number, smooth: boolean) => {
      if (smooth && typeof list.scrollTo === "function") {
        try {
          list.scrollTo({ top, behavior: "smooth" });
          return;
        } catch {
          // Fall through for environments without scrollTo support.
        }
      }
      list.scrollTop = top;
    },
    [],
  );

  const turns = useMemo(() => buildDiscussionTurns(state.items), [state.items]);
  const minimapTurns = useMemo<ChatTurnMinimapItem[]>(
    () =>
      turns.map((turn) => ({
        id: turn.id,
        renderIndex: turn.itemIndex,
        turnNumber: turn.turnNumber,
        prompt: turn.prompt,
        replySnippet: turn.replySnippet,
        isStreaming: turn.isStreaming,
        isFailed: turn.isFailed,
      })),
    [turns],
  );
  const turnAnchorIds = useMemo(
    () => new Set(turns.map((turn) => turn.id)),
    [turns],
  );
  const showMinimap = minimapTurns.length >= 3;

  const handleJumpToTurn = useCallback(
    (itemIndex: number) => {
      const list = messageListRef.current;
      if (!list) return;
      const target = list.querySelector<HTMLElement>(
        `[data-discussion-index="${itemIndex}"]`,
      );
      if (!target) return;
      follow.disengage();
      const listRect = list.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const top = list.scrollTop + targetRect.top - listRect.top - 12;
      scrollListTo(list, Math.max(0, top), !reduceMotion);
    },
    [follow, reduceMotion, scrollListTo],
  );

  const handleJumpToTop = useCallback(() => {
    const list = messageListRef.current;
    if (!list) return;
    follow.disengage();
    scrollListTo(list, 0, !reduceMotion);
  }, [follow, reduceMotion, scrollListTo]);

  const handleJumpToBottom = useCallback(() => {
    const list = messageListRef.current;
    if (!list) return;
    follow.reset();
    scrollListTo(list, list.scrollHeight, false);
  }, [follow, scrollListTo]);

  useEffect(() => {
    const unsubscribe = subscribeTicketEvents({
      onEvent: (event) => {
        if (
          event.event !== "ticket_discussion:delta" &&
          event.event !== "ticket_discussion:updated"
        ) {
          return;
        }
        if (event.data.ticket_id !== ticketId) return;
        if (event.event === "ticket_discussion:delta") {
          deltaVersionRef.current += 1;
          latestDeltasRef.current.set(event.data.message_id, event.data.body);
          onStreamingMessageIdRef.current?.(event.data.message_id);
          setState((prev) =>
            applyDiscussionDelta(prev, event.data.message_id, event.data.body),
          );
          return;
        }
        if (event.event === "ticket_discussion:updated") {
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
    const pending = editorRef.current?.flushPendingUpdate?.();
    const markdown = (
      pending ??
      editorRef.current?.getMarkdown() ??
      body
    ).trim();
    if (!markdown || sending) return;
    setSending(true);
    try {
      const dto = await ticketApi.postDiscussionMessage(ticketRef, {
        body: markdown,
        ...(agentId ? { agent_id: agentId } : {}),
      });
      follow.reset();
      setState(mapDiscussionState(dto));
      editorRef.current?.clearContent();
      setBody("");
    } catch {
      toast.error(t(($) => $.discussion.send_failed));
      void load();
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      data-mc="ticket-discussion"
      className={cn("flex min-h-0 flex-1 flex-col", className)}
    >
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={attachMessageList}
          data-discussion-scroll
          className={cn(
            "min-h-0 flex-1 overflow-y-auto bg-background p-4 [overflow-anchor:none]",
            showMinimap && "pr-9",
          )}
        >
          <div
            ref={messageContentRef}
            className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4"
          >
            {state.items.length === 0 ? (
              <p className="my-auto py-8 text-center text-label text-muted-foreground">
                {loadFailed
                  ? t(($) => $.discussion.load_failed)
                  : loaded
                    ? t(($) => $.discussion.empty)
                    : t(($) => $.discussion.loading)}
              </p>
            ) : (
              state.items.map((item, index) => (
                <DiscussionMessageRow
                  key={item.id}
                  item={item}
                  index={index}
                  turnAnchor={turnAnchorIds.has(item.id) ? item.id : undefined}
                />
              ))
            )}
          </div>
        </div>
        {showMinimap && (
          <ChatTurnMinimap
            turns={minimapTurns}
            scrollContainerEl={scrollContainerEl}
            onJumpToTurn={handleJumpToTurn}
            onJumpToTop={handleJumpToTop}
            onJumpToBottom={handleJumpToBottom}
            alwaysVisible
          />
        )}
      </div>

      <div className="shrink-0 border-t border-border/60 bg-surface-raised p-3">
        <div
          data-mc="ticket-discussion-composer"
          className="mx-auto w-full max-w-3xl rounded-xl border border-border/70 bg-background/70 px-3 pt-2.5 pb-2 transition-colors focus-within:border-foreground/20"
        >
          <div
            className={cn(
              "max-h-[32vh] overflow-y-auto",
              sending && "pointer-events-none opacity-60",
            )}
          >
            <ContentEditor
              ref={editorRef}
              defaultValue=""
              placeholder={t(($) => $.discussion.placeholder)}
              ariaLabel={t(($) => $.discussion.placeholder)}
              onUpdate={setBody}
              onSubmit={() => void submit()}
              onEnter={() => void submit()}
              onUploadFile={uploadTicketEditorFile}
              disableMentions
              debounceMs={100}
              className="min-h-14 text-body leading-relaxed text-foreground"
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <select
                value={agentId}
                onChange={(event) => {
                  agentTouchedRef.current = true;
                  setAgentId(event.target.value);
                }}
                aria-label={t(($) => $.discussion.agent_label)}
                disabled={sending || state.agents.length === 0}
                className="h-8 max-w-56 rounded-md border border-border bg-surface px-2 text-caption text-foreground outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60"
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
    </div>
  );
}

const DiscussionMessageRow = memo(function DiscussionMessageRow({
  item,
  index,
  turnAnchor,
}: {
  item: TicketDiscussionMessage;
  index: number;
  turnAnchor?: string;
}) {
  const { t } = useT("tickets");
  const timeAgo = useTimeAgo();
  const isAgent = item.authorType === "agent";
  const pending = item.status === "pending";
  const failed = item.status === "failed";
  const streamingBody = pending ? item.body.trim() : "";

  return (
    <div
      data-discussion-message
      data-discussion-index={index}
      data-turn-anchor={turnAnchor}
      data-author-type={item.authorType}
      data-status={item.status}
      className="flex items-start gap-3"
    >
      <InitialAvatar
        name={item.authorName}
        size="md"
        kind={isAgent ? "agent" : "member"}
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-label font-semibold text-foreground">
            {item.authorName}
          </span>
          {isAgent && (
            <span className="rounded-full bg-brand/10 px-2 py-0.5 text-micro font-medium text-brand">
              {t(($) => $.discussion.agent_badge)}
            </span>
          )}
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
                {t(($) => $.discussion.pending)}
              </p>
            )
          ) : failed ? (
            <p className="whitespace-pre-wrap break-words text-body text-destructive">
              {t(($) => $.discussion.failed)}
              {item.error ? `：${item.error}` : ""}
            </p>
          ) : (
            <ReadonlyContent
              content={item.body}
              className="text-body leading-relaxed text-foreground"
            />
          )}
        </div>
      </div>
    </div>
  );
});
