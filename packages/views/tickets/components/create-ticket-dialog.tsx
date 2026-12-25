"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import {
  ArrowLeftRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Maximize2,
  Minimize2,
  MoreHorizontal,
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
  const [actorId, setActorId] = useState("");
  const [prompt, setPrompt] = useState(defaults?.title ?? "");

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
  const promptEditorRef = useRef<ContentEditorRef>(null);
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
    setPrompt(defaults?.title ?? "");
    setTitleSeed(defaults?.title ?? "");
    titleValueRef.current = defaults?.title ?? "";
    setHasTitle(Boolean((defaults?.title ?? "").trim()));
    setDescription(defaults?.description ?? "");
    setRelatedTicketId(defaults?.relatedTicketId ?? "");
    setSource("business");
    setActorId("");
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
    setActorId(defaultAgent?.id ?? agentSettings.agents[0]?.id ?? "");
    setExpectedLaunchedAt(addDaysDateOnly(14));
  }, [
    open,
    defaults?.title,
    defaults?.type,
    defaults?.description,
    defaults?.relatedTicketId,
  ]);

  const typeOptions = ticketTypesForSource(source);
  const ticketAgentSettings = getTicketAgentSettings();
  const availableAgents = ticketAgentSettings.agents;
  const selectedActor = availableAgents.find((item) => item.id === actorId);
  const relatedTicket = relatedTicketId ? findMockTicket(relatedTicketId) : undefined;
  const actorName = user?.name || user?.email || MOCK_CURRENT_USER;

  const finishCreated = (created: Ticket) => {
    onCreated?.(created);
    if (keepOpen) {
      setPrompt("");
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

  const latestEditorMarkdown = (
    ref: RefObject<ContentEditorRef | null>,
    fallback: string,
  ) => (ref.current?.flushPendingUpdate?.() ?? ref.current?.getMarkdown() ?? fallback).trim();

  const submitAgent = () => {
    const text = latestEditorMarkdown(promptEditorRef, prompt);
    if (!text || !selectedActor) return;
    const firstLine = text.split("\n")[0]?.trim() ?? text;
    const nextTitle = firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine;
    const created = addTicket({
      title: nextTitle,
      description: text,
      type,
      priority,
      source,
      reporterName: actorName,
      reporterEmail: user?.email,
      assignee: "未分配",
      assigneeType: "none",
      agentId: selectedActor.id,
      agentName: selectedActor.name,
      status: "pending",
      relatedTicketId: relatedTicketId || undefined,
    });
    finishCreated(created);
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
    if (selectedActor) {
      setAgent({
        type: "agent",
        id: selectedActor.id,
        name: selectedActor.name,
      });
    }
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
    if (!prompt.trim()) {
      const seeded = [latestTitle, latestDescription]
        .filter(Boolean)
        .join("\n\n");
      if (seeded) setPrompt(seeded);
    }
    const preferredAgentId =
      (agent.type === "agent" && agent.id ? agent.id : "") ||
      actorId ||
      ticketAgentSettings.defaultAgentId ||
      availableAgents[0]?.id ||
      "";
    const validAgentId = availableAgents.some(
      (item) => item.id === preferredAgentId,
    )
      ? preferredAgentId
      : ticketAgentSettings.defaultAgentId &&
          availableAgents.some(
            (item) => item.id === ticketAgentSettings.defaultAgentId,
          )
        ? ticketAgentSettings.defaultAgentId
        : availableAgents[0]?.id ?? "";
    setActorId(validAgentId);
    setMode("agent");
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
            {/* Creator picker */}
            <div className="shrink-0 px-5 pt-1 pb-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-caption">
                <span className="text-muted-foreground">{t(($) => $.create.created_by)}</span>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        className="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-caption text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground data-popup-open:bg-accent data-popup-open:text-accent-foreground"
                      />
                    }
                  >
                    {selectedActor ? (
                      <>
                        <InitialAvatar
                          name={selectedActor.name}
                          avatarUrl={selectedActor.avatarUrl}
                          size="sm"
                          kind="agent"
                        />
                        <span className="text-foreground">{selectedActor.name}</span>
                      </>
                    ) : (
                      <span>{t(($) => $.create.pick_an_agent)}</span>
                    )}
                    <ChevronDown className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="max-h-72 w-56 overflow-y-auto">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{t(($) => $.create.agents_group)}</DropdownMenuLabel>
                      {availableAgents.map((item) => (
                        <DropdownMenuItem
                          key={item.id}
                          onClick={() => setActorId(item.id)}
                          className="justify-between"
                        >
                          <span className="flex items-center gap-2">
                            <InitialAvatar
                              name={item.name}
                              avatarUrl={item.avatarUrl}
                              size="sm"
                              kind="agent"
                            />
                            {item.name}
                          </span>
                          {item.id === actorId && <Check />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            {/* Prompt */}
            <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-3">
              <div className="flex min-h-[140px] shrink-0 flex-col">
                <ContentEditor
                  key={`ticket-prompt-${formResetKey}`}
                  ref={promptEditorRef}
                  defaultValue={prompt}
                  placeholder={t(($) => $.create.prompt_placeholder)}
                  ariaLabel={t(($) => $.create.prompt_placeholder)}
                  onUpdate={setPrompt}
                  onSubmit={submitAgent}
                  onUploadFile={uploadTicketEditorFile}
                  enableSlashCommands
                  slashCommandMode="blocks"
                  disableMentions
                  debounceMs={100}
                  className="min-h-[140px]"
                />
              </div>
            </div>

            {selectedActor && (
              <div className="flex shrink-0 items-center gap-1.5 px-5 pb-1.5 text-caption text-muted-foreground">
                <InitialAvatar
                  name={selectedActor.name}
                  avatarUrl={selectedActor.avatarUrl}
                  size="xs"
                  kind="agent"
                />
                <span className="truncate">
                  {tModals(($) => $.run_confirm.create_will_start, {
                    name: selectedActor.name,
                  })}
                </span>
              </div>
            )}

            {/* Property toolbar */}
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 pb-2">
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
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <PillButton aria-label={t(($) => $.create.more_fields_aria)}>
                      <MoreHorizontal className="size-3.5" />
                    </PillButton>
                  }
                />
                <DropdownMenuContent align="start" className="w-44">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t(($) => $.create.set_priority)}</DropdownMenuLabel>
                    {(["p0", "p1", "p2", "p3"] as TicketPriority[]).map((value) => (
                      <DropdownMenuItem
                        key={value}
                        onClick={() => setPriority(value)}
                        className="justify-between"
                      >
                        <span className="flex items-center gap-2">
                          <PriorityIcon priority={value} />
                          {labels.priority[value]}
                        </span>
                        {value === priority && <Check />}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* Footer */}
            <div className="grid shrink-0 grid-cols-[auto_1fr] items-center gap-x-2 gap-y-2.5 border-t px-4 py-3 sm:flex sm:flex-wrap">
              <div className="flex min-h-7 items-center gap-2 sm:mr-auto">
                <FileUploadButton
                  multiple
                  onSelect={(file) => promptEditorRef.current?.uploadFile(file)}
                />
              </div>
              <button
                type="button"
                onClick={switchToManualMode}
                className="flex shrink-0 cursor-pointer items-center gap-1.5 justify-self-end rounded-sm px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
              >
                <ArrowLeftRight className="size-3.5" />
                {t(($) => $.create.switch_to_manual)}
              </button>
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
                <Switch size="sm" checked={keepOpen} onCheckedChange={setKeepOpen} />
                {t(($) => $.create.create_another)}
              </label>
              <Button
                size="sm"
                onClick={submitAgent}
                disabled={!prompt.trim() || !selectedActor}
                className="justify-self-end"
              >
                {t(($) => $.create.submit_agent)}
                <ShortcutKeycaps
                  shortcut={SEND_SHORTCUT}
                  decorative
                  className="ml-1 max-sm:hidden"
                />
              </Button>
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
