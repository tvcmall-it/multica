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
  ChevronRight,
  Maximize2,
  Minimize2,
  RotateCcw,
  Send,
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
import {
  InitialAvatar,
  PriorityIcon,
  useTicketLabels,
} from "../labels";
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

export interface CreateTicketDialogDefaults {
  title?: string;
  type?: TicketType;
  description?: string;
  relatedTicketId?: string;
}

type CreateMode = "agent" | "manual";

const WORKBENCH_SOURCES: TicketSource[] = ["business", "product", "developer"];

const SEND_SHORTCUT = createShortcutChord("Enter", { primary: true });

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
  const [collectionConfirming, setCollectionConfirming] = useState(false);
  const [collectionTitle, setCollectionTitle] = useState("");
  const [collectionDescription, setCollectionDescription] = useState("");
  const [committingCollection, setCommittingCollection] = useState(false);
  const collectionEditorRef = useRef<ContentEditorRef>(null);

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
    setCollectionConfirming(false);
    setCollectionTitle("");
    setCollectionDescription("");
    setCommittingCollection(false);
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
  const relatedTicket = relatedTicketId ? findMockTicket(relatedTicketId) : undefined;
  const actorName = user?.name || user?.email || MOCK_CURRENT_USER;
  const collectionHasPending = collectionState.items.some(
    (item) => item.status === "pending",
  );
  const collectionHasMessages = collectionState.items.some(
    (item) => item.authorType === "member" && item.status === "complete",
  );
  const collectionReady =
    collectionState.configured &&
    collectionState.session?.status === "active";

  const finishCreated = (created: Ticket) => {
    onCreated?.(created);
    clearCollection();
    setCollectionBody("");
    setCollectionEditorKey((key) => key + 1);
    setCollectionConfirming(false);
    setCollectionTitle("");
    setCollectionDescription("");
    setCommittingCollection(false);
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
    setCollectionConfirming(false);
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
    setCollectionConfirming(false);
    setCollectionBody("");
    setCollectionEditorKey((key) => key + 1);
    void startCollection(seed);
  };

  const handleSendCollection = async () => {
    const pending = collectionEditorRef.current?.flushPendingUpdate?.();
    const markdown = (
      pending ??
      collectionEditorRef.current?.getMarkdown() ??
      collectionBody
    ).trim();
    if (
      !markdown ||
      collectionSending ||
      collectionHasPending ||
      !collectionReady
    ) {
      return;
    }
    try {
      await sendCollectionMessage(markdown);
      collectionEditorRef.current?.clearContent();
      setCollectionBody("");
    } catch (error) {
      const { code } = collectionErrorMessage(error);
      toast.error(
        code === "collection_reply_pending"
          ? t(($) => $.collection.pending)
          : t(($) => $.collection.send_failed),
      );
      void reloadCollection();
    }
  };

  const handleResetCollection = async () => {
    if (!collectionState.session || collectionSending) return;
    try {
      await resetCollection();
      setCollectionBody("");
      setCollectionEditorKey((key) => key + 1);
      setCollectionConfirming(false);
      setCollectionTitle("");
      setCollectionDescription("");
    } catch {
      toast.error(t(($) => $.collection.load_failed));
    }
  };

  const openCollectionConfirm = () => {
    if (!collectionReady || collectionHasPending || collectionSending || !collectionHasMessages) {
      return;
    }
    const manualTitle = titleValueRef.current.trim();
    setCollectionTitle(
      manualTitle || deriveCollectionTitle(collectionState.items),
    );
    setCollectionDescription(
      buildCollectionDescription(collectionState.items),
    );
    setCollectionConfirming(true);
  };

  const submitCollection = async () => {
    if (!collectionState.session || committingCollection) return;
    const title =
      collectionTitle.trim() ||
      deriveCollectionTitle(collectionState.items);
    if (!title) return;
    setCommittingCollection(true);
    try {
      const createdDto = await ticketApi.commitCollectionSession(
        collectionState.session.id,
        {
          title,
          description: collectionDescription.trim(),
          type,
          priority,
          source,
          expected_launched_at: expectedLaunchedAt || undefined,
          related_ticket_id: relatedTicketId || undefined,
        },
      );
      const created = importCreatedTicket(createdDto);
      finishCreated(created);
    } catch (error) {
      const { code } = collectionErrorMessage(error);
      toast.error(
        code === "collection_reply_pending"
          ? t(($) => $.collection.pending)
          : t(($) => $.collection.create_failed),
      );
      void reloadCollection();
    } finally {
      setCommittingCollection(false);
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
            {/* Requester and requirement collector agent */}
            <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 px-5 pt-1 pb-2 text-caption">
              <span className="text-muted-foreground">
                {t(($) => $.create.created_by)}
              </span>
              <span className="flex items-center gap-1.5 text-foreground">
                <InitialAvatar name={actorName} size="sm" kind="member" />
                {actorName}
              </span>
              {collectionState.agent && (
                <>
                  <span className="text-faint-foreground">·</span>
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    {t(($) => $.collection.agent_badge)}
                    <InitialAvatar
                      name={collectionState.agent.name}
                      avatarUrl={collectionState.agent.avatarUrl}
                      size="sm"
                      kind="agent"
                    />
                    <span className="text-foreground">
                      {collectionState.agent.name}
                    </span>
                  </span>
                </>
              )}
              {collectionState.session && collectionReady && (
                <button
                  type="button"
                  onClick={() => void handleResetCollection()}
                  disabled={collectionSending}
                  aria-label={t(($) => $.collection.reset)}
                  title={t(($) => $.collection.reset)}
                  className="ml-auto flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RotateCcw className="size-3.5" />
                </button>
              )}
            </div>

            {collectionConfirming ? (
              <div
                data-mc="ticket-collection-confirm"
                className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-3"
              >
                <h3 className="text-label font-semibold">
                  {t(($) => $.collection.confirm_title)}
                </h3>
                <input
                  type="text"
                  aria-label={t(($) => $.collection.confirm_title_placeholder)}
                  value={collectionTitle}
                  onChange={(event) => setCollectionTitle(event.target.value)}
                  placeholder={t(($) => $.collection.confirm_title_placeholder)}
                  disabled={committingCollection}
                  className="h-9 w-full shrink-0 rounded-md border border-border bg-background px-3 text-title font-semibold outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60"
                />
                <textarea
                  aria-label={t(($) => $.collection.confirm_description_placeholder)}
                  value={collectionDescription}
                  onChange={(event) =>
                    setCollectionDescription(event.target.value)
                  }
                  placeholder={t(($) => $.collection.confirm_description_placeholder)}
                  disabled={committingCollection}
                  className="min-h-0 flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-body leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60"
                />
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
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
                  <PropertyPill
                    iconPriority={priority}
                    label={t(($) => $.common.priority)}
                    value={labels.priority[priority]}
                    options={(["p0", "p1", "p2", "p3"] as TicketPriority[]).map(
                      (value) => ({
                        value,
                        label: labels.priority[value],
                        icon: <PriorityIcon priority={value} />,
                      }),
                    )}
                    onChange={(value) => setPriority(value as TicketPriority)}
                  />
                  <SharedDateOnlyPicker
                    value={expectedLaunchedAt || null}
                    onChange={(value) => setExpectedLaunchedAt(value ?? "")}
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
                        <span className="max-w-40 truncate">
                          <span className="text-muted-foreground">
                            {t(($) => $.detail.expected_launch_time)}
                          </span>
                          <span className="text-foreground">
                            {" · "}
                            {expectedLaunchedAt
                              ? formatDateOnly(
                                  expectedLaunchedAt,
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
                <p className="shrink-0 text-caption text-muted-foreground">
                  {t(($) => $.collection.confirm_hint)}
                </p>
              </div>
            ) : (
              <>
                <TicketCollectionMessages
                  state={collectionState}
                  loading={collectionLoading}
                  error={collectionError}
                />
                <div className="shrink-0 border-t border-border/60 bg-surface-raised p-3">
                  <div
                    data-mc="ticket-collection-composer"
                    className="mx-auto w-full max-w-3xl rounded-xl border border-border/70 bg-background/70 px-3 pt-2.5 pb-2 transition-colors focus-within:border-foreground/20"
                  >
                    <div
                      className={cn(
                        "max-h-[24vh] overflow-y-auto",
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
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
                        {collectionHasPending || collectionSending
                          ? t(($) => $.collection.pending)
                          : collectionState.agent?.description ?? ""}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void handleSendCollection()}
                        disabled={
                          !collectionBody.trim() ||
                          collectionSending ||
                          collectionHasPending ||
                          !collectionReady
                        }
                        className="shrink-0"
                      >
                        <Send className="size-3.5" />
                        {collectionSending
                          ? t(($) => $.collection.sending)
                          : t(($) => $.collection.send)}
                      </Button>
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="grid shrink-0 grid-cols-[auto_1fr] items-center gap-x-2 gap-y-2.5 border-t px-4 py-3 sm:flex sm:flex-wrap">
              {collectionConfirming ? (
                <>
                  <button
                    type="button"
                    onClick={() => setCollectionConfirming(false)}
                    disabled={committingCollection}
                    className="flex shrink-0 cursor-pointer items-center gap-1.5 justify-self-end rounded-sm px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:opacity-50 sm:mr-auto"
                  >
                    <ArrowLeftRight className="size-3.5" />
                    {t(($) => $.collection.back_to_chat)}
                  </button>
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
                    <Switch
                      size="sm"
                      checked={keepOpen}
                      onCheckedChange={setKeepOpen}
                    />
                    {t(($) => $.create.create_another)}
                  </label>
                  <Button
                    size="sm"
                    onClick={() => void submitCollection()}
                    disabled={
                      committingCollection ||
                      !collectionTitle.trim() ||
                      collectionHasPending
                    }
                    className="justify-self-end"
                  >
                    {t(($) => $.collection.confirm_create)}
                  </Button>
                </>
              ) : (
                <>
                  <div className="flex min-h-7 items-center gap-2 sm:mr-auto">
                    <button
                      type="button"
                      onClick={switchToManualMode}
                      className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                    >
                      <ArrowLeftRight className="size-3.5" />
                      {t(($) => $.create.switch_to_manual)}
                    </button>
                  </div>
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
                    <Switch
                      size="sm"
                      checked={keepOpen}
                      onCheckedChange={setKeepOpen}
                    />
                    {t(($) => $.create.create_another)}
                  </label>
                  <Button
                    size="sm"
                    onClick={openCollectionConfirm}
                    disabled={
                      !collectionReady ||
                      collectionHasPending ||
                      collectionSending ||
                      !collectionHasMessages
                    }
                    className="justify-self-end"
                  >
                    {t(($) => $.collection.confirm_create)}
                  </Button>
                </>
              )}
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
