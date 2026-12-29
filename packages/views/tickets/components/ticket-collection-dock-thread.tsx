"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Send } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { ContentEditor, type ContentEditorRef } from "../../editor";
import { useT } from "../../i18n";
import { ticketApi, subscribeTicketEvents } from "../api";
import {
  applyCollectionDelta,
  collectionErrorMessage,
  mapCollectionState,
} from "../collection";
import type { TicketCollectionState } from "../types";
import { uploadTicketEditorFile } from "./ticket-editor-upload";
import { TicketCollectionMessages } from "./ticket-collection-chat";

const EMPTY_STATE: TicketCollectionState = {
  items: [],
  configured: true,
};

/**
 * Ticket-detail chat dock for a pending ticket: shows the requirement
 * collection conversation that created this ticket instead of the generic
 * discussion thread. When no collection session exists (e.g. a manually
 * created ticket), renders the provided fallback.
 */
export function TicketCollectionDockThread({
  ticketRef,
  canReply = false,
  fallback,
}: {
  ticketRef: string;
  canReply?: boolean;
  fallback: ReactNode;
}) {
  const { t } = useT("tickets");
  const [state, setState] = useState<TicketCollectionState>(EMPTY_STATE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [body, setBody] = useState("");
  const editorRef = useRef<ContentEditorRef>(null);
  const deltaVersionRef = useRef(0);
  const latestDeltasRef = useRef(new Map<string, string>());
  const sessionId = state.session?.id ?? "";

  const load = useCallback(async () => {
    const version = deltaVersionRef.current;
    try {
      const dto = await ticketApi.getTicketCollectionSession(ticketRef);
      const mapped = mapCollectionState(dto);
      if (deltaVersionRef.current !== version) {
        setState((prev) => ({
          ...prev,
          ...mapped,
          items: mapped.items.map((item) => {
            if (item.status !== "pending") return item;
            const streamed = latestDeltasRef.current.get(item.id);
            return streamed !== undefined ? { ...item, body: streamed } : item;
          }),
        }));
      } else {
        setState(mapped);
      }
      setError(null);
    } catch (err) {
      setError(collectionErrorMessage(err).message ?? "load_failed");
    } finally {
      setLoading(false);
    }
  }, [ticketRef]);

  useEffect(() => {
    deltaVersionRef.current = 0;
    latestDeltasRef.current.clear();
    setState(EMPTY_STATE);
    setLoading(true);
    setError(null);
    setBody("");
    editorRef.current?.clearContent();
    void load();
  }, [load]);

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
          void load();
        }
      },
    });
    return unsubscribe;
  }, [load, sessionId]);

  const hasPending = state.items.some((item) => item.status === "pending");
  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      void load();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasPending, load]);

  const send = async () => {
    if (!sessionId || sending || hasPending) return;
    const pending = editorRef.current?.flushPendingUpdate?.();
    const markdown = (pending ?? editorRef.current?.getMarkdown() ?? body).trim();
    if (!markdown) return;
    setSending(true);
    try {
      const dto = await ticketApi.postCollectionMessage(sessionId, {
        body: markdown,
      });
      setState(mapCollectionState(dto));
      setError(null);
      editorRef.current?.clearContent();
      setBody("");
    } catch (err) {
      const { code } = collectionErrorMessage(err);
      toast.error(
        code === "collection_reply_pending"
          ? t(($) => $.collection.pending)
          : t(($) => $.collection.send_failed),
      );
      void load();
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-label text-muted-foreground">
        {t(($) => $.collection.loading)}
      </div>
    );
  }

  if (error && !state.session) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-label text-destructive">
        {t(($) => $.collection.load_failed)}
      </div>
    );
  }

  if (!state.session) {
    return <>{fallback}</>;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TicketCollectionMessages
        state={state}
        loading={loading}
        error={error}
        quickActionsDisabled
      />
      {canReply && (
        <div className="shrink-0 border-t border-border/60 bg-surface-raised p-3">
          <div
            data-mc="ticket-collection-dock-composer"
            className="mx-auto w-full max-w-3xl rounded-xl border border-border/70 bg-background/70 px-3 pt-2.5 pb-2 transition-colors focus-within:border-foreground/20"
          >
            <div
              className={cn(
                "max-h-[32vh] overflow-y-auto",
                (sending || hasPending) && "pointer-events-none opacity-60",
              )}
            >
              <ContentEditor
                ref={editorRef}
                defaultValue=""
                placeholder={t(($) => $.collection.placeholder)}
                ariaLabel={t(($) => $.collection.placeholder)}
                onUpdate={setBody}
                onSubmit={() => void send()}
                onEnter={() => void send()}
                onUploadFile={uploadTicketEditorFile}
                disableMentions
                debounceMs={100}
                className="min-h-14 text-body leading-relaxed text-foreground"
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-caption text-muted-foreground">
                {(hasPending || sending) && t(($) => $.collection.pending)}
              </span>
              <Button
                type="button"
                size="sm"
                onClick={() => void send()}
                disabled={!body.trim() || sending || hasPending}
                className="shrink-0"
              >
                <Send className="size-3.5" />
                {t(($) => $.collection.send)}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
