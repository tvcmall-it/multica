"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import { cn } from "@multica/ui/lib/utils";
import { Button } from "@multica/ui/components/ui/button";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { Maximize2, MessageCircle, Minimize2, X } from "@multica/ui/icons";
import { UI_EASE_IN, UI_EASE_OUT, UI_MOTION_DURATION } from "@multica/ui/lib/motion";
import { useT } from "../../i18n";
import { subscribeTicketEvents } from "../api";
import type { TicketStatus } from "../types";
import { TicketCollectionDockThread } from "./ticket-collection-dock-thread";
import { TicketDiscussionThread } from "./ticket-discussion-thread";

/**
 * Floating chat entry for a ticket. Mirrors the main app's chat launcher so the
 * conversation lives in an overlay instead of an inline section at the bottom
 * of the ticket body. The window opens large enough to read long agent replies
 * comfortably and can expand to fill the ticket content pane.
 */
export function TicketChatDock({
  ticketId,
  ticketRef,
  ticketTitle,
  ticketStatus,
  canReplyToCollection = false,
  defaultAgentId,
}: {
  /** Backend ticket UUID (or mock id) used to match SSE ticket_id. */
  ticketId: string;
  /** Human-readable ticket reference used for REST calls. */
  ticketRef: string;
  /** Ticket title shown in the chat header above the reference. */
  ticketTitle?: string;
  /** Pending tickets show their requirement-collection conversation here. */
  ticketStatus?: TicketStatus;
  /** Whether the current viewer can continue the collection conversation. */
  canReplyToCollection?: boolean;
  /** Ticket assignee agent preselected in the chat composer. */
  defaultAgentId?: string;
}) {
  const { t } = useT("tickets");
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const reduceMotion = useReducedMotion();
  const streamingMessageIdRef = useRef<string | null>(null);
  const dismissedMessageIdRef = useRef<string | null>(null);

  const close = useCallback(() => {
    if (streamingMessageIdRef.current) {
      dismissedMessageIdRef.current = streamingMessageIdRef.current;
    }
    streamingMessageIdRef.current = null;
    setOpen(false);
    setExpanded(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, close]);

  useEffect(() => {
    if (open) return;
    const unsubscribe = subscribeTicketEvents({
      onEvent: (event) => {
        if (
          event.event !== "ticket_discussion:delta" &&
          event.event !== "ticket_discussion:updated"
        ) {
          return;
        }
        if (event.data.ticket_id !== ticketId) return;
        const messageId = event.data.message_id;
        if (!messageId) return;
        if (dismissedMessageIdRef.current === messageId) return;
        streamingMessageIdRef.current = messageId;
        setOpen(true);
      },
    });
    return unsubscribe;
  }, [open, ticketId]);

  useEffect(() => {
    streamingMessageIdRef.current = null;
    dismissedMessageIdRef.current = null;
    setOpen(false);
    setExpanded(true);
  }, [ticketId]);

  const expandLabel = expanded
    ? t(($) => $.discussion.restore_chat)
    : t(($) => $.discussion.expand_chat);

  return (
    <>
      {!open && (
        <TooltipHint label={t(($) => $.discussion.open_chat)} side="left">
          <button
            type="button"
            data-mc="ticket-chat-launcher"
            aria-label={t(($) => $.discussion.open_chat)}
            aria-expanded={open}
            onClick={() => {
              setExpanded(true);
              setOpen(true);
            }}
            // eslint-disable-next-line no-restricted-syntax -- floating chat launcher
            className="absolute right-[calc(var(--chat-launcher-inset)+1.5rem)] bottom-[calc(var(--chat-launcher-inset)+2.25rem)] z-30 flex size-[var(--chat-launcher-size)] touch-manipulation items-center justify-center rounded-full bg-surface-raised text-muted-foreground shadow-floating ring-1 ring-surface-border outline-none transition-[background-color,color,box-shadow] hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring active:bg-surface-hover"
          >
            <MessageCircle className="size-5" />
          </button>
        </TooltipHint>
      )}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="ticket-chat-window"
            data-mc="ticket-chat-window"
            data-expanded={expanded ? "true" : "false"}
            role="region"
            aria-label={t(($) => $.discussion.panel_title)}
            layout={!reduceMotion}
            initial={reduceMotion ? false : { opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    scale: 0.97,
                    y: 8,
                    transition: {
                      duration: UI_MOTION_DURATION.micro,
                      ease: UI_EASE_IN,
                    },
                  }
            }
            transition={
              reduceMotion
                ? { duration: 0, layout: { duration: 0 } }
                : {
                    duration: UI_MOTION_DURATION.fast,
                    ease: UI_EASE_OUT,
                    layout: {
                      duration: UI_MOTION_DURATION.standard,
                      ease: UI_EASE_OUT,
                    },
                  }
            }
            className={cn(
              "absolute z-40 flex origin-bottom-right flex-col overflow-hidden rounded-xl bg-surface-raised shadow-floating ring-1 ring-floating-border",
              expanded
                ? "inset-3"
                : "right-[calc(var(--chat-launcher-inset)+1.5rem)] bottom-[calc(var(--chat-launcher-clearance)+2.25rem)] h-[min(46rem,calc(100%-var(--chat-launcher-clearance)-1.5rem))] w-[min(38rem,calc(100%-1rem))]",
            )}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                  <MessageCircle className="size-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-body font-semibold text-foreground">
                    {ticketTitle || t(($) => $.discussion.panel_title)}
                  </h2>
                  <p className="truncate text-caption text-muted-foreground">
                    {ticketRef}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <TooltipHint label={expandLabel} side="bottom">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={expandLabel}
                    aria-pressed={expanded}
                    onClick={() => setExpanded((value) => !value)}
                    className="text-muted-foreground"
                  >
                    {expanded ? <Minimize2 /> : <Maximize2 />}
                  </Button>
                </TooltipHint>
                <TooltipHint label={t(($) => $.discussion.close_chat)} side="bottom">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t(($) => $.discussion.close_chat)}
                    onClick={close}
                    className="text-muted-foreground"
                  >
                    <X />
                  </Button>
                </TooltipHint>
              </div>
            </div>
            {ticketStatus === "pending" ? (
              <TicketCollectionDockThread
                ticketRef={ticketRef}
                canReply={canReplyToCollection}
                fallback={
                  <TicketDiscussionThread
                    ticketId={ticketId}
                    ticketRef={ticketRef}
                    defaultAgentId={defaultAgentId}
                    onStreamingMessageId={(messageId) => {
                      streamingMessageIdRef.current = messageId;
                    }}
                  />
                }
              />
            ) : (
              <TicketDiscussionThread
                ticketId={ticketId}
                ticketRef={ticketRef}
                defaultAgentId={defaultAgentId}
                onStreamingMessageId={(messageId) => {
                  streamingMessageIdRef.current = messageId;
                }}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
