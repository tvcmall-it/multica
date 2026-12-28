"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "@multica/ui/components/ui/button";
import { SubmitButton } from "@multica/ui/components/common/submit-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { Switch } from "@multica/ui/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@multica/ui/components/ui/tooltip";
import { FileUploadButton } from "@multica/ui/components/common/file-upload-button";
import {
  ArrowLeftRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Maximize2,
  Minimize2,
  RotateCcw,
  X,
  type IconComponent,
} from "@multica/ui/icons";
import { addDaysDateOnly, formatDateOnly, todayDateOnly } from "@multica/core/issues/date";
import { DateOnlyPicker as SharedDateOnlyPicker } from "../../common/date-only-picker";
import { cn } from "@multica/ui/lib/utils";
import { useAuthStore } from "@multica/core/auth";
import { createShortcutChord } from "@multica/core/shortcuts";
import {
  ContentEditor,
  type ContentEditorRef,
  type TitleEditorRef,
} from "../../editor";
import { useLocale, useT } from "../../i18n";
import { ShortcutKeycaps } from "../../common/shortcut-keycaps";
import { PriorityIcon, useTicketLabels } from "../labels";
import { toast } from "sonner";
import { ticketApi } from "../api";
import { importCreatedTicket } from "../api-sync";
import {
  buildCollectionDescription,
  collectionErrorMessage,
  deriveCollectionTitle,
} from "../collection";
import {
  addTicket,
  findMockTicket,
  getTicketAgentSettings,
  MOCK_CURRENT_USER,
} from "../mock-data";
import {
  defaultTicketTypeForSource,
  isTicketTypeAllowedForSource,
  ticketTypesForSource,
} from "../ticket-type-rules";
import type {
  Ticket,
  TicketPriority,
  TicketSource,
  TicketType,
} from "../types";
import { PillButton } from "./pill-button";
import { SearchablePicker } from "./searchable-picker";
import {
  TicketAssigneePicker,
  type TicketAssigneeValue,
} from "./ticket-assignee-picker";
import { TicketSourceIcon, TicketTypeIcon } from "./ticket-icons";
import {
  TicketCollectionMessages,
  useTicketCollectionConversation,
} from "./ticket-collection-chat";
import { MemoTitleEditor } from "./stable-editors";
import { uploadTicketEditorFile } from "./ticket-editor-upload";
import { ChatAddMenu } from "../../chat/components/chat-add-menu";
import type { ChatQuickAction } from "@multica/core/types/chat";

export interface CreateTicketDialogDefaults {
  title?: string;
  type?: TicketType;
  description?: string;
  relatedTicketId?: string;
}

type CreateMode = "agent" | "manual";

const WORKBENCH_SOURCES: TicketSource[] = ["business", "product", "developer"];

const SEND_SHORTCUT = createShortcutChord("Enter", { primary: true });

type CollectionQuickReply = {
  label: string;
  action: "send" | "form";
};

const COLLECTION_QUICK_REPLIES: CollectionQuickReply[] = [
  { label: "确认创建", action: "form" },
  { label: "确认", action: "send" },
  { label: "跳过", action: "send" },
  { label: "修改之前信息", action: "form" },
];

function collectionSummaryLine(summary: string, prefixes: string[]): string {
  for (const raw of summary.split("\n")) {
    const line = raw
      .trim()
      .replace(/^[#>*\-•\d.、)\s`]+/u, "")
      .trim();
    for (const prefix of prefixes) {
      if (line.toLowerCase().startsWith(prefix.toLowerCase())) {
        return line
          .slice(prefix.length)
          .replace(/[*`_]/g, "")
          .trim();
      }
    }
  }
  return "";
}

function collectionFormPriority(summary: string): TicketPriority | undefined {
  const value = collectionSummaryLine(summary, ["优先级：", "优先级:", "priority:", "priority："]);
  if (!value) return undefined;
  const lower = value.toLowerCase();
  if (value.includes("紧急") || lower.includes("urgent") || lower.includes("p0")) return "p0";
  if (value.includes("高") || lower.includes("high") || lower.includes("p1")) return "p1";
  if (value.includes("低") || lower.includes("low") || lower.includes("p3")) return "p3";
  return "p2";
}

function parseCollectionFormType(summary: string): TicketType | undefined {
  if (!summary) return undefined;
  if (summary.includes("缺陷") || summary.toLowerCase().includes("bug")) return "bug";
  return "feature";
}

export function CreateTicketDialog({
  open,
  onOpenChange,
  onCreated,
  defaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (ticket: Ticket) => void;
  defaults?: CreateTicketDialogDefaults;
}) {
  const { t } = useT("tickets");
  const { t: tModals } = useT("modals");
  const labels = useTicketLabels();
  const locale = useLocale();
  const user = useAuthStore((state) => state.user);

  const [mode, setMode] = useState<CreateMode>("manual");
  const [expanded, setExpanded] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);
  const {
    state: collectionState,
    loading: collectionLoading,
    error: collectionError,
    sending: collectionSending,
    start: startCollection,
    sendMessage: sendCollectionMessage,
    reset: resetCollection,
    clear: clearCollection,
    reload: reloadCollection,
  } = useTicketCollectionConversation();
  const [collectionBody, setCollectionBody] = useState("");
  const [collectionEditorKey, setCollectionEditorKey] = useState(0);
  const [collectionCreatedTicket, setCollectionCreatedTicket] = useState<{
    id: string;
    ticketNumber: string;
  } | null>(null);
  const [collectionFormOpen, setCollectionFormOpen] = useState(false);
  const [collectionFormSubmitting, setCollectionFormSubmitting] = useState(false);
  const [collectionFormTitle, setCollectionFormTitle] = useState("");
  const [collectionFormDescription, setCollectionFormDescription] = useState("");
  const [collectionFormSource, setCollectionFormSource] =
    useState<TicketSource>("business");
  const [collectionFormType, setCollectionFormType] =
    useState<TicketType>("feature");
  const [collectionFormPriorityValue, setCollectionFormPriorityValue] =
    useState<TicketPriority>("p2");
  const [collectionFormExpectedLaunchedAt, setCollectionFormExpectedLaunchedAt] =
    useState(() => addDaysDateOnly(14));
  const collectionEditorRef = useRef<ContentEditorRef>(null);
  const handledCommittedTicketRef = useRef("");

  const [titleSeed, setTitleSeed] = useState(defaults?.title ?? "");
  const titleValueRef = useRef(defaults?.title ?? "");
  const [hasTitle, setHasTitle] = useState(Boolean((defaults?.title ?? "").trim()));
  const [description, setDescription] = useState(defaults?.description ?? "");
  const [relatedTicketId, setRelatedTicketId] = useState(defaults?.relatedTicketId ?? "");
  const [source, setSource] = useState<TicketSource>("business");
  const [priority, setPriority] = useState<TicketPriority>("p2");
  const [type, setType] = useState<TicketType>(() => {
    const requested = defaults?.type;
    return requested && isTicketTypeAllowedForSource("business", requested)
      ? requested
      : defaultTicketTypeForSource("business");
  });
  const [assignee, setAssignee] = useState<TicketAssigneeValue>({
    type: "none",
    name: "",
  });
  const [agent, setAgent] = useState<TicketAssigneeValue>({
    type: "none",
    name: "",
  });
  const [expectedLaunchedAt, setExpectedLaunchedAt] = useState(() =>
    addDaysDateOnly(14),
  );
  const titleEditorRef = useRef<TitleEditorRef>(null);
  const descEditorRef = useRef<ContentEditorRef>(null);
  const [formResetKey, setFormResetKey] = useState(0);
  const submitManualRef = useRef<() => void>(() => {});
  const handleTitleChange = useCallback((value: string) => {
    titleValueRef.current = value;
    setHasTitle(Boolean(value.trim()));
  }, []);
  const handleTitleSubmitShortcut = useCallback(() => {
    submitManualRef.current();
  }, []);

  useEffect(() => {
    if (!open) return;
    setMode("manual");
    setFormResetKey((key) => key + 1);
    clearCollection();
    setCollectionBody("");
    setCollectionEditorKey((key) => key + 1);
    setCollectionCreatedTicket(null);
    setCollectionFormOpen(false);
    setCollectionFormSubmitting(false);
    handledCommittedTicketRef.current = "";
    setTitleSeed(defaults?.title ?? "");
    titleValueRef.current = defaults?.title ?? "";
    setHasTitle(Boolean((defaults?.title ?? "").trim()));
    setDescription(defaults?.description ?? "");
    setRelatedTicketId(defaults?.relatedTicketId ?? "");
    setSource("business");
    setPriority("p2");
    const requestedType = defaults?.type;
    setType(
      requestedType && isTicketTypeAllowedForSource("business", requestedType)
        ? requestedType
        : defaultTicketTypeForSource("business"),
    );
    setAssignee({ type: "none", name: "" });
    const agentSettings = getTicketAgentSettings();
    const defaultAgent = agentSettings.defaultAgentId
      ? agentSettings.agents.find(
          (item) => item.id === agentSettings.defaultAgentId,
        )
      : undefined;
    setAgent(
      defaultAgent
        ? { type: "agent", id: defaultAgent.id, name: defaultAgent.name }
        : { type: "none", name: "" },
    );
    setExpectedLaunchedAt(addDaysDateOnly(14));
  }, [
    open,
    defaults?.title,
    defaults?.type,
    defaults?.description,
    defaults?.relatedTicketId,
    clearCollection,
  ]);

  const typeOptions = ticketTypesForSource(source);
  const collectionFormTypeOptions = ticketTypesForSource(collectionFormSource);
  const relatedTicket = relatedTicketId ? findMockTicket(relatedTicketId) : undefined;
  const actorName = user?.name || user?.email || MOCK_CURRENT_USER;
  const collectionHasPending = collectionState.items.some(
    (item) => item.status === "pending",
  );
  const collectionReady =
    collectionState.configured &&
    collectionState.session?.status === "active";
  const committedCollectionTicketId =
    collectionState.session?.status === "committed"
      ? collectionState.session.ticketId
      : undefined;

  const finishCreated = (created: Ticket) => {
    onCreated?.(created);
    handledCommittedTicketRef.current = "";
    clearCollection();
    setCollectionBody("");
    setCollectionEditorKey((key) => key + 1);
    setCollectionCreatedTicket(null);
    setCollectionFormOpen(false);
    setCollectionFormSubmitting(false);
    setMode("manual");
    if (keepOpen) {
      setTitleSeed("");
      titleValueRef.current = "";
      setHasTitle(false);
      setDescription("");
      setRelatedTicketId("");
      setExpectedLaunchedAt(addDaysDateOnly(14));
      setFormResetKey((key) => key + 1);
      return;
    }
    onOpenChange(false);
  };

  useEffect(() => {
    if (
      !committedCollectionTicketId ||
      handledCommittedTicketRef.current === committedCollectionTicketId
    ) {
      return;
    }
    handledCommittedTicketRef.current = committedCollectionTicketId;
    let cancelled = false;
    void ticketApi
      .getTicket(committedCollectionTicketId)
      .then((dto) => {
        if (cancelled) return;
        const created = importCreatedTicket(dto);
        setCollectionCreatedTicket({
          id: created.id,
          ticketNumber: created.ticketNumber,
        });
        onCreated?.(created);
      })
      .catch(() => {
        if (cancelled) return;
        handledCommittedTicketRef.current = "";
        toast.error(t(($) => $.collection.create_failed));
      });
    return () => {
      cancelled = true;
    };
  }, [committedCollectionTicketId, onCreated, t]);

  const submitManual = (event?: FormEvent) => {
    event?.preventDefault();
    const latestTitle = (titleEditorRef.current?.getText() ?? titleValueRef.current).trim();
    if (!latestTitle) return;
    const pendingDescription = descEditorRef.current?.flushPendingUpdate?.();
    const latestDescription = (
      pendingDescription ??
      descEditorRef.current?.getMarkdown() ??
      description
    ).trim();
    const created = addTicket({
      title: latestTitle,
      description: latestDescription,
      priority,
      type,
      source,
      reporterName: actorName,
      reporterEmail: user?.email,
      assignee: assignee.type === "none" ? "未分配" : assignee.name,
      expectedLaunchedAt: expectedLaunchedAt || undefined,
      assigneeType: assignee.type === "member" ? "member" : "none",
      assigneeMemberId: assignee.type === "member" ? assignee.id : undefined,
      agentId: agent.type === "agent" ? agent.id : undefined,
      agentName: agent.type === "agent" ? agent.name : undefined,
      status: "pending",
      relatedTicketId: relatedTicketId || undefined,
    });
    finishCreated(created);
  };

  submitManualRef.current = () => submitManual();

  const changeSource = (next: TicketSource) => {
    setSource(next);
    if (!isTicketTypeAllowedForSource(next, type)) {
      setType(defaultTicketTypeForSource(next));
    }
  };

  const insertDescriptionTemplateIfEmpty = () => {
    const pending = descEditorRef.current?.flushPendingUpdate?.();
    const current = (
      pending ??
      descEditorRef.current?.getMarkdown() ??
      description
    ).trim();
    if (current) return;
    const template = t(($) => $.create.description_template);
    descEditorRef.current?.insertMarkdownAtEnd(template);
    setDescription(template);
  };

  const handleToggleExpanded = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && mode === "manual") {
      insertDescriptionTemplateIfEmpty();
    }
  };

  const switchToManualMode = () => {
    setMode("manual");
    if (expanded && !description.trim()) {
      setDescription(t(($) => $.create.description_template));
    }
  };

  const switchToAgentMode = () => {
    const latestTitle = (
      titleEditorRef.current?.getText() ?? titleValueRef.current
    ).trim();
    const pendingDescription = descEditorRef.current?.flushPendingUpdate?.();
    const latestDescription = (
      pendingDescription ??
      descEditorRef.current?.getMarkdown() ??
      description
    ).trim();
    if (latestDescription && latestDescription !== description) {
      setDescription(latestDescription);
    }
    if (latestTitle && latestTitle !== titleValueRef.current) {
      titleValueRef.current = latestTitle;
      setHasTitle(Boolean(latestTitle));
    }
    const seed = [latestTitle, latestDescription]
      .filter(Boolean)
      .join("\n\n");
    setMode("agent");
    setCollectionBody("");
    setCollectionEditorKey((key) => key + 1);
    setCollectionCreatedTicket(null);
    void startCollection(seed);
  };

  const sendCollectionText = async (markdown: string): Promise<boolean> => {
    const text = markdown.trim();
    if (!text || collectionSending || collectionHasPending || !collectionReady) {
      return false;
    }
    try {
      await sendCollectionMessage(text);
      return true;
    } catch (error) {
      const { code } = collectionErrorMessage(error);
      toast.error(
        code === "collection_reply_pending"
          ? t(($) => $.collection.pending)
          : t(($) => $.collection.send_failed),
      );
      void reloadCollection();
      return false;
    }
  };

  const handleSendCollection = async () => {
    const pending = collectionEditorRef.current?.flushPendingUpdate?.();
    const markdown = (
      pending ??
      collectionEditorRef.current?.getMarkdown() ??
      collectionBody
    ).trim();
    if (await sendCollectionText(markdown)) {
      collectionEditorRef.current?.clearContent();
      setCollectionBody("");
    }
  };

  const handleQuickReply = async (reply: string) => {
    await sendCollectionText(reply);
  };

  const handleCollectionQuickAction = async (action: ChatQuickAction) => {
    const sent = await sendCollectionText(action.prompt || action.label);
    if (sent) {
      collectionEditorRef.current?.clearContent();
      setCollectionBody("");
    }
  };

  const openCollectionForm = () => {
    if (
      !collectionState.session ||
      collectionSending ||
      collectionHasPending ||
      !collectionReady
    ) {
      return;
    }
    const items = collectionState.items;
    const latestAgent = [...items]
      .reverse()
      .find(
        (item) =>
          item.authorType === "agent" &&
          item.status === "complete" &&
          item.body.trim(),
      )
      ?.body.trim() ?? "";
    const summaryTitle =
      collectionSummaryLine(latestAgent, ["标题：", "标题:", "title:", "title："]) ||
      collectionSummaryLine(latestAgent, ["核心诉求：", "核心诉求:"]);
    const parsedType = parseCollectionFormType(latestAgent) ?? type;
    const nextSource = source;
    const nextType = isTicketTypeAllowedForSource(nextSource, parsedType)
      ? parsedType
      : defaultTicketTypeForSource(nextSource);
    setCollectionFormTitle(
      summaryTitle ||
        deriveCollectionTitle(items) ||
        titleValueRef.current.trim(),
    );
    setCollectionFormDescription(
      latestAgent || buildCollectionDescription(items),
    );
    setCollectionFormSource(nextSource);
    setCollectionFormType(nextType);
    setCollectionFormPriorityValue(
      collectionFormPriority(latestAgent) ?? priority,
    );
    setCollectionFormExpectedLaunchedAt(
      expectedLaunchedAt || addDaysDateOnly(14),
    );
    setCollectionFormSubmitting(false);
    setCollectionFormOpen(true);
  };

  const submitCollectionForm = async () => {
    const sessionId = collectionState.session?.id;
    const title = collectionFormTitle.trim();
    if (
      !sessionId ||
      !title ||
      collectionFormSubmitting ||
      collectionHasPending ||
      collectionSending
    ) {
      return;
    }
    setCollectionFormSubmitting(true);
    try {
      const createdDto = await ticketApi.commitCollectionSession(sessionId, {
        title,
        description: collectionFormDescription.trim(),
        type: collectionFormType,
        priority: collectionFormPriorityValue,
        source: collectionFormSource,
        expected_launched_at: collectionFormExpectedLaunchedAt || undefined,
        related_ticket_id: relatedTicketId || undefined,
      });
      const created = importCreatedTicket(createdDto);
      handledCommittedTicketRef.current = created.id;
      setCollectionFormOpen(false);
      setCollectionFormSubmitting(false);
      setCollectionCreatedTicket({
        id: created.id,
        ticketNumber: created.ticketNumber,
      });
      onCreated?.(created);
      void reloadCollection();
    } catch (error) {
      const { code } = collectionErrorMessage(error);
      toast.error(
        code === "collection_reply_pending"
          ? t(($) => $.collection.pending)
          : t(($) => $.collection.create_failed),
      );
      setCollectionFormSubmitting(false);
      void reloadCollection();
    }
  };

  const handleResetCollection = async () => {
    if (!collectionState.session || collectionSending) return;
    try {
      await resetCollection();
      setCollectionBody("");
      setCollectionEditorKey((key) => key + 1);
      setCollectionCreatedTicket(null);
    } catch {
      toast.error(t(($) => $.collection.load_failed));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        animateSize
        showCloseButton={false}
        className={cn(
          "flex flex-col gap-0 overflow-hidden",
          "!top-1/2 !left-1/2 !-translate-x-1/2",
          "!w-full !max-w-[calc(100%-1.5rem)] p-0",
          expanded
            ? "!h-5/6 !-translate-y-1/2 sm:!max-w-4xl"
            : mode === "agent"
              ? "!h-[640px] !max-h-[calc(100vh-2rem)] !-translate-y-1/2 sm:!max-w-2xl"
              : "!h-96 !-translate-y-1/2 sm:!max-w-2xl",
        )}
      >
        {relatedTicket && (
          <div className="shrink-0 px-5 pt-3">
            <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-caption text-muted-foreground">
              <span className="truncate">
                {t(($) => $.detail.related_ticket)} · {relatedTicket.ticketNumber}{" "}
                {relatedTicket.title}
              </span>
            </span>
          </div>
        )}
        <DialogTitle className="sr-only">
          {mode === "agent"
            ? t(($) => $.create.agent_breadcrumb)
            : t(($) => $.create.manual_breadcrumb)}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {t(($) => $.create.ticket_description)}
        </DialogDescription>

        {/* Header */}
        <div className="flex shrink-0 items-center justify-between px-5 pt-3 pb-2">
          <div className="flex items-center gap-1.5 text-caption">
            <span className="text-muted-foreground">{t(($) => $.create.workspace_name)}</span>
            <ChevronRight className="size-3 text-faint-foreground" />
            <span className="font-medium">
              {mode === "agent"
                ? t(($) => $.create.agent_breadcrumb)
                : t(($) => $.create.manual_breadcrumb)}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {mode === "agent" &&
              collectionState.session &&
              collectionReady && (
                <button
                  type="button"
                  onClick={() => void handleResetCollection()}
                  disabled={collectionSending}
                  aria-label={t(($) => $.collection.reset)}
                  title={t(($) => $.collection.reset)}
                  className="cursor-pointer rounded-sm p-1.5 opacity-70 transition-all hover:bg-accent/60 hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RotateCcw className="size-4" />
                </button>
              )}
            <button
              type="button"
              onClick={handleToggleExpanded}
              aria-label={
                expanded
                  ? t(($) => $.create.collapse_tooltip)
                  : t(($) => $.create.expand_tooltip)
              }
              className="cursor-pointer rounded-sm p-1.5 opacity-70 transition-all hover:bg-accent/60 hover:opacity-100"
            >
              {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={t(($) => $.common.close)}
              className="cursor-pointer rounded-sm p-1.5 opacity-70 transition-all hover:bg-accent/60 hover:opacity-100"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {mode === "agent" ? (
          <>
            <TicketCollectionMessages
              state={collectionState}
              loading={collectionLoading}
              error={collectionError}
              onQuickAction={handleCollectionQuickAction}
              quickActionsDisabled={
                collectionSending ||
                collectionHasPending ||
                !collectionReady ||
                Boolean(collectionCreatedTicket)
              }
            />
            {collectionCreatedTicket ? (
              <div
                data-mc="ticket-collection-created"
                className="shrink-0 px-3 pb-3 pt-1.5"
              >
                <div className="mx-auto flex w-full max-w-3xl items-center gap-2 rounded-xl border border-brand/20 bg-brand/5 px-3.5 py-3 text-label font-medium text-foreground">
                  <CheckCircle2 className="size-4 shrink-0 text-brand" />
                  <span>
                    {t(($) => $.detail.ticket_created, {
                      ticket: collectionCreatedTicket.ticketNumber,
                    })}
                  </span>
                </div>
              </div>
            ) : (
            <div className="shrink-0 px-3 pb-3 pt-1.5">
              {collectionReady && collectionState.items.length > 0 && (
                <div
                  data-mc="ticket-collection-quick-replies"
                  className="mx-auto mb-1.5 flex w-full max-w-3xl flex-wrap items-center gap-1.5"
                >
                  {COLLECTION_QUICK_REPLIES.map((reply, index) => (
                    <button
                      key={reply.label}
                      type="button"
                      data-mc="ticket-collection-quick-reply"
                      onClick={() =>
                        reply.action === "form"
                          ? openCollectionForm()
                          : void handleQuickReply(reply.label)
                      }
                      disabled={
                        collectionSending ||
                        collectionHasPending ||
                        !collectionReady
                      }
                      className={cn(
                        "cursor-pointer rounded-md border px-2.5 py-1 text-caption transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                        index === 0
                          ? "border-brand/25 bg-brand/5 text-brand hover:bg-brand/10"
                          : "border-border/70 bg-surface text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                      )}
                    >
                      {reply.label}
                    </button>
                  ))}
                </div>
              )}
              <div
                data-mc="ticket-collection-composer"
                className="mx-auto flex min-h-16 max-h-96 w-full max-w-3xl flex-col rounded-xl border border-surface-border bg-surface shadow-surface transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none focus-within:border-foreground/25"
              >
                <div
                  className={cn(
                    "min-h-0 flex-1 overflow-y-auto px-3 py-2",
                    (collectionSending ||
                      collectionHasPending ||
                      !collectionReady) &&
                      "pointer-events-none opacity-60",
                  )}
                >
                  <ContentEditor
                    key={`ticket-collection-${formResetKey}-${collectionEditorKey}`}
                    ref={collectionEditorRef}
                    defaultValue=""
                    placeholder={t(($) => $.collection.placeholder)}
                    ariaLabel={t(($) => $.collection.placeholder)}
                    onUpdate={setCollectionBody}
                    onSubmit={() => void handleSendCollection()}
                    onEnter={() => void handleSendCollection()}
                    onUploadFile={uploadTicketEditorFile}
                    disableMentions
                    debounceMs={100}
                    className="min-h-14 text-body leading-relaxed text-foreground"
                  />
                </div>
                <div className="relative flex items-center justify-between gap-1 px-1.5 pb-1.5 pt-0.5">
                  <div className="flex min-w-0 flex-1 items-center gap-1">
                    <ChatAddMenu
                      onSelectFile={(file) =>
                        collectionEditorRef.current?.uploadFile(file)
                      }
                      disabled={
                        !collectionReady ||
                        collectionSending ||
                        collectionHasPending
                      }
                    />
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {(collectionHasPending || collectionSending) && (
                      <span className="text-caption text-muted-foreground">
                        {t(($) => $.collection.pending)}
                      </span>
                    )}
                    <SubmitButton
                      onClick={() => void handleSendCollection()}
                      disabled={
                        !collectionBody.trim() ||
                        collectionSending ||
                        collectionHasPending ||
                        !collectionReady
                      }
                      loading={collectionSending}
                      ariaLabel={t(($) => $.collection.send)}
                      tooltip={t(($) => $.collection.send)}
                    />
                  </div>
                </div>
              </div>
            </div>
            )}
            <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3">
              <button
                type="button"
                onClick={switchToManualMode}
                className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
              >
                <ArrowLeftRight className="size-3.5" />
                {t(($) => $.create.switch_to_manual)}
              </button>
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
                <Switch
                  size="sm"
                  checked={keepOpen}
                  onCheckedChange={setKeepOpen}
                />
                {t(($) => $.create.create_another)}
              </label>
            </div>
          </>
        ) : (
          <form onSubmit={submitManual} className="flex min-h-0 flex-1 flex-col">
            <div className="shrink-0 px-5 pb-2">
              <MemoTitleEditor
                key={`ticket-title-${formResetKey}`}
                ref={titleEditorRef}
                autoFocus
                defaultValue={titleSeed}
                placeholder={t(($) => $.create.title_placeholder)}
                className="text-title font-semibold"
                onChange={handleTitleChange}
                onSubmitShortcut={handleTitleSubmitShortcut}
              />
            </div>

            <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5">
              <div className="flex min-h-24 shrink-0 flex-col">
                <ContentEditor
                  key={`ticket-desc-${formResetKey}`}
                  ref={descEditorRef}
                  defaultValue={description}
                  placeholder={t(($) => $.create.description_placeholder)}
                  ariaLabel={t(($) => $.create.description_label)}
                  onUpdate={(markdown) => setDescription(markdown)}
                  onSubmit={() => submitManual()}
                  onUploadFile={uploadTicketEditorFile}
                  enableSlashCommands
                  slashCommandMode="blocks"
                  disableMentions
                  debounceMs={300}
                  className="min-h-24"
                />
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
              <PropertyPill
                valueIcon={<TicketSourceIcon source={source} />}
                label={t(($) => $.common.source)}
                value={labels.source[source]}
                options={WORKBENCH_SOURCES.map((value) => ({
                  value,
                  label: labels.source[value],
                  icon: <TicketSourceIcon source={value} />,
                }))}
                onChange={(value) => changeSource(value as TicketSource)}
              />
              <PropertyPill
                valueIcon={<TicketTypeIcon type={type} />}
                label={t(($) => $.common.type)}
                value={labels.type[type]}
                options={typeOptions.map((value) => ({
                  value,
                  label: labels.type[value],
                  icon: <TicketTypeIcon type={value} />,
                }))}
                onChange={(value) => setType(value as TicketType)}
              />
              <>
                  <PropertyPill
                    iconPriority={priority}
                    label={t(($) => $.common.priority)}
                    value={labels.priority[priority]}
                    options={(["p0", "p1", "p2", "p3"] as TicketPriority[]).map((value) => ({
                      value,
                      label: labels.priority[value],
                      icon: <PriorityIcon priority={value} />,
                    }))}
                    onChange={(value) => setPriority(value as TicketPriority)}
                  />
                  <SharedDateOnlyPicker
                    value={expectedLaunchedAt || null}
                    onChange={(value) => setExpectedLaunchedAt(value ?? "")}
                    icon={<CalendarDays className="size-3.5 text-muted-foreground" />}
                    placeholder={t(($) => $.detail.no_expected_launch_time)}
                    emptyLabel={t(($) => $.detail.no_expected_launch_time)}
                    minDate={todayDateOnly()}
                    triggerRender={<PillButton />}
                    trigger={
                      <span className="flex min-w-0 items-center gap-1.5">
                        <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="max-w-40 truncate">
                          <span className="text-muted-foreground">
                            {t(($) => $.detail.expected_launch_time)}
                          </span>
                          <span className="text-foreground">
                            {" · "}
                            {expectedLaunchedAt
                              ? formatDateOnly(
                                  expectedLaunchedAt,
                                  { year: "numeric", month: "short", day: "numeric" },
                                  locale,
                                )
                              : t(($) => $.detail.no_expected_launch_time)}
                          </span>
                        </span>
                      </span>
                    }
                    align="start"
                  />
                  <TicketAssigneePicker
                    value={
                      assignee.type === "member"
                        ? assignee
                        : { type: "none", name: "" }
                    }
                    onChange={(next) => {
                      setAssignee(
                        next.type === "member"
                          ? next
                          : { type: "none", name: "" },
                      );
                    }}
                    allowUnassigned
                    includeAgents={false}
                    label={t(($) => $.common.assignee)}
                    placeholder={t(($) => $.common.unassigned)}
                    searchPlaceholder={t(($) => $.detail.search_assignee)}
                    triggerVariant="pill"
                  />
                  <TicketAssigneePicker
                    value={
                      agent.type === "agent"
                        ? agent
                        : { type: "none", name: "" }
                    }
                    onChange={(next) => {
                      setAgent(
                        next.type === "agent"
                          ? next
                          : { type: "none", name: "" },
                      );
                    }}
                    allowUnassigned
                    includeMembers={false}
                    label={t(($) => $.discussion.agent_badge)}
                    placeholder={t(($) => $.common.unassigned)}
                    searchPlaceholder={t(($) => $.detail.search_assignee)}
                    triggerVariant="pill"
                  />
                </>
            </div>

            <div className="grid shrink-0 grid-cols-[auto_1fr] items-center gap-x-2 gap-y-2.5 border-t px-4 py-3 sm:flex sm:flex-wrap">
              <div className="flex min-h-7 items-center gap-2 sm:mr-auto">
                <FileUploadButton
                  multiple
                  onSelect={(file) => descEditorRef.current?.uploadFile(file)}
                />
              </div>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={switchToAgentMode}
                      className="group relative flex shrink-0 cursor-pointer items-center gap-1.5 justify-self-end rounded-sm bg-brand/5 px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-brand/10 hover:text-foreground"
                    >
                      <ArrowLeftRight className="size-3.5 text-brand transition-transform duration-150 ease-ui-out group-hover:rotate-180 motion-reduce:transition-none" />
                      {tModals(($) => $.create_issue.switch_to_agent)}
                    </button>
                  }
                />
                <TooltipContent side="top">
                  {tModals(($) => $.create_issue.switch_to_agent_tooltip)}
                </TooltipContent>
              </Tooltip>
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
                <Switch size="sm" checked={keepOpen} onCheckedChange={setKeepOpen} />
                {t(($) => $.create.create_another)}
              </label>
              <Button
                type="submit"
                size="sm"
                disabled={!hasTitle}
                className="justify-self-end"
              >
                {t(($) => $.create.submit_manual)}
                <ShortcutKeycaps
                  shortcut={SEND_SHORTCUT}
                  decorative
                  className="ml-1 max-sm:hidden"
                />
              </Button>
            </div>
          </form>
        )}
        {collectionFormOpen && (
          <div
            data-mc="ticket-collection-form"
            className="absolute inset-0 z-30 flex flex-col bg-background"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b px-5 py-3">
              <div className="min-w-0">
                <div className="text-title font-semibold">
                  {t(($) => $.collection.confirm_title)}
                </div>
                <p className="mt-0.5 text-caption text-muted-foreground">
                  {t(($) => $.collection.confirm_hint)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollectionFormOpen(false)}
                disabled={collectionFormSubmitting}
                aria-label={t(($) => $.common.close)}
                className="cursor-pointer rounded-sm p-1.5 text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
              <label className="flex flex-col gap-1 text-caption font-medium text-muted-foreground">
                {t(($) => $.collection.confirm_title_placeholder)}
                <input
                  type="text"
                  aria-label={t(($) => $.collection.confirm_title_placeholder)}
                  value={collectionFormTitle}
                  onChange={(event) => setCollectionFormTitle(event.target.value)}
                  placeholder={t(($) => $.collection.confirm_title_placeholder)}
                  disabled={collectionFormSubmitting}
                  className="h-9 w-full rounded-md border border-border bg-background px-3 text-title font-semibold text-foreground outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60"
                />
              </label>
              <label className="flex min-h-0 flex-1 flex-col gap-1 text-caption font-medium text-muted-foreground">
                {t(($) => $.collection.confirm_description_placeholder)}
                <textarea
                  aria-label={t(($) => $.collection.confirm_description_placeholder)}
                  value={collectionFormDescription}
                  onChange={(event) =>
                    setCollectionFormDescription(event.target.value)
                  }
                  placeholder={t(($) => $.collection.confirm_description_placeholder)}
                  disabled={collectionFormSubmitting}
                  className="min-h-28 flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-body leading-relaxed text-foreground outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60"
                />
              </label>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <PropertyPill
                  valueIcon={<TicketSourceIcon source={collectionFormSource} />}
                  label={t(($) => $.common.source)}
                  value={labels.source[collectionFormSource]}
                  options={WORKBENCH_SOURCES.map((value) => ({
                    value,
                    label: labels.source[value],
                    icon: <TicketSourceIcon source={value} />,
                  }))}
                  onChange={(value) => {
                    const next = value as TicketSource;
                    setCollectionFormSource(next);
                    if (
                      !isTicketTypeAllowedForSource(next, collectionFormType)
                    ) {
                      setCollectionFormType(defaultTicketTypeForSource(next));
                    }
                  }}
                />
                <PropertyPill
                  valueIcon={<TicketTypeIcon type={collectionFormType} />}
                  label={t(($) => $.common.type)}
                  value={labels.type[collectionFormType]}
                  options={collectionFormTypeOptions.map((value) => ({
                    value,
                    label: labels.type[value],
                    icon: <TicketTypeIcon type={value} />,
                  }))}
                  onChange={(value) =>
                    setCollectionFormType(value as TicketType)
                  }
                />
                <PropertyPill
                  iconPriority={collectionFormPriorityValue}
                  label={t(($) => $.common.priority)}
                  value={labels.priority[collectionFormPriorityValue]}
                  options={(["p0", "p1", "p2", "p3"] as TicketPriority[]).map(
                    (value) => ({
                      value,
                      label: labels.priority[value],
                      icon: <PriorityIcon priority={value} />,
                    }),
                  )}
                  onChange={(value) =>
                    setCollectionFormPriorityValue(value as TicketPriority)
                  }
                />
                <SharedDateOnlyPicker
                  value={collectionFormExpectedLaunchedAt || null}
                  onChange={(value) =>
                    setCollectionFormExpectedLaunchedAt(value ?? "")
                  }
                  icon={
                    <CalendarDays className="size-3.5 text-muted-foreground" />
                  }
                  placeholder={t(($) => $.detail.no_expected_launch_time)}
                  emptyLabel={t(($) => $.detail.no_expected_launch_time)}
                  minDate={todayDateOnly()}
                  triggerRender={<PillButton />}
                  trigger={
                    <span className="flex min-w-0 items-center gap-1.5">
                      <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="max-w-48 truncate">
                        <span className="text-muted-foreground">
                          {t(($) => $.detail.expected_launch_time)}
                        </span>
                        <span className="text-foreground">
                          {" · "}
                          {collectionFormExpectedLaunchedAt
                            ? formatDateOnly(
                                collectionFormExpectedLaunchedAt,
                                {
                                  year: "numeric",
                                  month: "short",
                                  day: "numeric",
                                },
                                locale,
                              )
                            : t(($) => $.detail.no_expected_launch_time)}
                        </span>
                      </span>
                    </span>
                  }
                  align="start"
                />
              </div>
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setCollectionFormOpen(false)}
                disabled={collectionFormSubmitting}
              >
                {t(($) => $.common.cancel)}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void submitCollectionForm()}
                disabled={
                  collectionFormSubmitting ||
                  !collectionFormTitle.trim() ||
                  collectionHasPending ||
                  collectionSending
                }
              >
                {t(($) => $.collection.confirm_create)}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PropertyPill({
  icon: Icon,
  valueIcon,
  iconPriority,
  label,
  value,
  searchPlaceholder,
  options,
  onChange,
}: {
  icon?: IconComponent;
  valueIcon?: ReactNode;
  iconPriority?: TicketPriority;
  label: string;
  value: string;
  searchPlaceholder?: string;
  options: { value: string; label: string; icon?: ReactNode }[];
  onChange: (value: string) => void;
}) {
  return (
    <SearchablePicker
      title={label}
      searchPlaceholder={searchPlaceholder}
      groups={[{ options }]}
      selected={options.find((option) => option.label === value)?.value ?? value}
      onSelect={onChange}
      trigger={
        <PillButton>
          {valueIcon ??
            (iconPriority ? (
              <PriorityIcon priority={iconPriority} className="size-3.5" />
            ) : Icon ? (
              <Icon className="size-3.5 text-muted-foreground" />
            ) : null)}
          <span className="max-w-32 truncate">
            <span className="text-muted-foreground">{label}</span>
            {value ? <span className="text-foreground"> · {value}</span> : null}
          </span>
        </PillButton>
      }
    />
  );
}
