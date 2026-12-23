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
  Check,
  ChevronDown,
  ChevronRight,
  CircleUser,
  FolderKanban,
  Layers,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  X,
  type IconComponent,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useAuthStore } from "@multica/core/auth";
import { createShortcutChord } from "@multica/core/shortcuts";
import {
  ContentEditor,
  type ContentEditorRef,
  type TitleEditorRef,
} from "../../editor";
import { useT } from "../../i18n";
import { ShortcutKeycaps } from "../../common/shortcut-keycaps";
import {
  InitialAvatar,
  PriorityIcon,
  TicketStatusIcon,
  useTicketLabels,
} from "../labels";
import {
  addTicket,
  assignTicketVersion,
  findMockTicket,
  listProjects,
  listVersions,
  MOCK_CURRENT_USER,
} from "../mock-data";
import type {
  Ticket,
  TicketPriority,
  TicketSource,
  TicketStatus,
  TicketType,
  ProjectVersion,
} from "../types";
import { PillButton } from "./pill-button";
import { SearchablePicker } from "./searchable-picker";
import { TicketSourceIcon, TicketTypeIcon } from "./ticket-icons";
import { MemoTitleEditor } from "./stable-editors";
import { uploadTicketEditorFile } from "./ticket-editor-upload";

export interface CreateTicketDialogDefaults {
  status?: TicketStatus;
  projectId?: string;
  title?: string;
  type?: TicketType;
  description?: string;
  relatedTicketId?: string;
}

type CreateMode = "agent" | "manual";

const MOCK_AGENTS = [
  { id: "agent-mika", name: "Mika" },
  { id: "agent-coder", name: "编码助手" },
  { id: "agent-frontend", name: "前端工程" },
];

const WORKBENCH_SOURCES: TicketSource[] = ["product", "developer"];
const ALL_TYPES: TicketType[] = [
  "feature",
  "bug",
  "improvement",
  "tech_debt",
  "research",
  "task",
];

function defaultTypeForSource(source: TicketSource): TicketType {
  return source === "developer" ? "tech_debt" : "feature";
}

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
  const labels = useTicketLabels();
  const user = useAuthStore((state) => state.user);
  const projects = listProjects();
  const initialProject = defaults?.projectId
    ? projects.find((project) => project.id === defaults.projectId)
    : undefined;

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
  const [expectedOutcome, setExpectedOutcome] = useState("");
  const [source, setSource] = useState<TicketSource>("product");
  const [projectId, setProjectId] = useState(initialProject?.id ?? "");
  const [status, setStatus] = useState<TicketStatus>(defaults?.status ?? "pending");
  const [priority, setPriority] = useState<TicketPriority>("p2");
  const [type, setType] = useState<TicketType>(defaults?.type ?? "feature");
  const [assignee, setAssignee] = useState("");
  const [versionId, setVersionId] = useState("");
  const promptEditorRef = useRef<ContentEditorRef>(null);
  const titleEditorRef = useRef<TitleEditorRef>(null);
  const descEditorRef = useRef<ContentEditorRef>(null);
  const outcomeEditorRef = useRef<ContentEditorRef>(null);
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
    const project = defaults?.projectId
      ? projects.find((item) => item.id === defaults.projectId)
      : undefined;
    setMode("manual");
    setFormResetKey((key) => key + 1);
    setPrompt(defaults?.title ?? "");
    setTitleSeed(defaults?.title ?? "");
    titleValueRef.current = defaults?.title ?? "";
    setHasTitle(Boolean((defaults?.title ?? "").trim()));
    setDescription(defaults?.description ?? "");
    setRelatedTicketId(defaults?.relatedTicketId ?? "");
    setExpectedOutcome("");
    setSource("product");
    setActorId("");
    setProjectId(project?.id ?? "");
    setStatus(defaults?.status ?? "pending");
    setPriority("p2");
    const requestedType = defaults?.type;
    setType(requestedType ?? "feature");
    setAssignee("");
    setVersionId(listVersions(project?.id)[0]?.id ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    defaults?.projectId,
    defaults?.status,
    defaults?.title,
    defaults?.type,
    defaults?.description,
    defaults?.relatedTicketId,
  ]);

  const versions: ProjectVersion[] = projectId ? listVersions(projectId) : [];
  const typeOptions = ALL_TYPES;
  const selectedActor = MOCK_AGENTS.find((agent) => agent.id === actorId);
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
      setExpectedOutcome("");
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
    const latestOutcome = latestEditorMarkdown(outcomeEditorRef, expectedOutcome);
    const created = addTicket({
      title: nextTitle,
      description: text,
      type,
      priority,
      projectId: projectId || undefined,
      source,
      reporterName: actorName,
      reporterEmail: user?.email,
      assignee: selectedActor.name,
      status: defaults?.status ?? "pending",
      expectedOutcome: latestOutcome,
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
    const latestOutcome = latestEditorMarkdown(outcomeEditorRef, expectedOutcome);
    const created = addTicket({
      title: latestTitle,
      description: latestDescription,
      priority,
      type,
      projectId: projectId || undefined,
      source,
      reporterName: actorName,
      reporterEmail: user?.email,
      assignee: assignee || "未分配",
      status,
      expectedOutcome: latestOutcome,
      relatedTicketId: relatedTicketId || undefined,
    });
    if (versionId) assignTicketVersion(created.id, versionId);
    finishCreated(created);
  };

  submitManualRef.current = () => submitManual();

  const projectName = projectId
    ? (projects.find((project) => project.id === projectId)?.name ?? t(($) => $.common.no_project))
    : t(($) => $.common.no_project);
  const changeSource = (next: TicketSource) => {
    setSource(next);
    setType(defaultTypeForSource(next));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex flex-col gap-0 overflow-hidden",
          "!top-1/2 !left-1/2 !-translate-x-1/2",
          "[interpolate-size:allow-keywords] [transition-property:width,max-width,height] [transition-duration:200ms] [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] motion-reduce:[transition-duration:0ms]",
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
              onClick={() => setExpanded((value) => !value)}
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
                        <InitialAvatar name={selectedActor.name} className="size-5 text-micro" />
                        <span className="text-foreground">{selectedActor.name}</span>
                      </>
                    ) : (
                      <span>{t(($) => $.create.pick_an_agent)}</span>
                    )}
                    <ChevronDown className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-56">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{t(($) => $.create.agents_group)}</DropdownMenuLabel>
                      {MOCK_AGENTS.map((agent) => (
                        <DropdownMenuItem
                          key={agent.id}
                          onClick={() => setActorId(agent.id)}
                          className="justify-between"
                        >
                          <span className="flex items-center gap-2">
                            <InitialAvatar name={agent.name} className="size-5 text-micro" />
                            {agent.name}
                          </span>
                          {agent.id === actorId && <Check />}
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
              {expanded && (
                <OutcomeField
                  resetKey={formResetKey}
                  editorRef={outcomeEditorRef}
                  value={expectedOutcome}
                  onChange={setExpectedOutcome}
                />
              )}
            </div>

            {/* Property toolbar */}
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 pb-2">
              <PropertyPill
                valueIcon={<FolderKanban className="size-3.5 text-muted-foreground" />}
                label={t(($) => $.common.project)}
                value={projectName}
                searchPlaceholder={t(($) => $.detail.search_project)}
                options={[
                  {
                    value: "",
                    label: t(($) => $.common.no_project),
                    icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
                  },
                  ...projects.map((project) => ({
                    value: project.id,
                    label: project.name,
                    icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
                  })),
                ]}
                onChange={setProjectId}
              />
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
                onClick={() => setMode("manual")}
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
                disabled={!prompt.trim() || !actorId}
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
              {expanded && (
                <OutcomeField
                  resetKey={formResetKey}
                  editorRef={outcomeEditorRef}
                  value={expectedOutcome}
                  onChange={setExpectedOutcome}
                />
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
              <PropertyPill
                valueIcon={<FolderKanban className="size-3.5 text-muted-foreground" />}
                label={t(($) => $.common.project)}
                value={projectName}
                searchPlaceholder={t(($) => $.detail.search_project)}
                options={[
                  {
                    value: "",
                    label: t(($) => $.common.no_project),
                    icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
                  },
                  ...projects.map((project) => ({
                    value: project.id,
                    label: project.name,
                    icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
                  })),
                ]}
                onChange={setProjectId}
              />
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
                    iconStatus={status}
                    label={t(($) => $.common.status)}
                    value={labels.status[status]}
                    searchPlaceholder={t(($) => $.detail.search_status)}
                    options={(
                      ["pending", "accepted", "scheduled", "in_progress"] as TicketStatus[]
                    ).map((value) => ({
                      value,
                      label: labels.status[value],
                      icon: <TicketStatusIcon status={value} className="size-3.5" />,
                    }))}
                    onChange={(value) => setStatus(value as TicketStatus)}
                  />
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
                  <PropertyPill
                    icon={CircleUser}
                    label={t(($) => $.common.assignee)}
                    value={assignee || t(($) => $.common.unassigned)}
                    searchPlaceholder={t(($) => $.detail.search_assignee)}
                    options={["", "陈安", "周远", "林可"].map((value) => ({
                      value,
                      label: value || t(($) => $.common.unassigned),
                      icon: value ? (
                        <InitialAvatar name={value} className="size-5 text-micro" />
                      ) : (
                        <CircleUser className="size-3.5 text-muted-foreground" />
                      ),
                    }))}
                    onChange={setAssignee}
                  />
                  <PropertyPill
                    valueIcon={<Layers className="size-3.5 text-muted-foreground" />}
                    label={t(($) => $.common.version)}
                    value={
                      versions.find((version) => version.id === versionId)?.versionNumber ??
                      t(($) => $.common.none)
                    }
                    options={[
                      {
                        value: "",
                        label: t(($) => $.common.none),
                        icon: <Layers className="size-3.5 text-muted-foreground" />,
                      },
                      ...versions.map((version) => ({
                        value: version.id,
                        label: version.versionNumber,
                        icon: <Layers className="size-3.5 text-muted-foreground" />,
                      })),
                    ]}
                    onChange={setVersionId}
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
              <button
                type="button"
                onClick={() => setMode("agent")}
                className="flex shrink-0 cursor-pointer items-center gap-1.5 justify-self-end rounded-sm px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
              >
                <ArrowLeftRight className="size-3.5" />
                {t(($) => $.create.switch_to_agent)}
              </button>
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

function OutcomeField({
  resetKey,
  editorRef,
  value,
  onChange,
}: {
  resetKey: number;
  editorRef: RefObject<ContentEditorRef | null>;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useT("tickets");
  return (
    <div className="flex shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <span className="text-caption font-medium text-muted-foreground">
          {t(($) => $.create.expected_outcome_label)}
        </span>
        <span className="text-caption text-faint-foreground">
          {t(($) => $.create.expected_outcome_hint)}
        </span>
      </div>
      <div className="flex min-h-24 flex-col px-3 py-2">
        <ContentEditor
          key={`ticket-outcome-${resetKey}`}
          ref={editorRef}
          defaultValue={value}
          placeholder={t(($) => $.create.expected_outcome_placeholder)}
          ariaLabel={t(($) => $.create.expected_outcome_label)}
          onUpdate={onChange}
          onUploadFile={uploadTicketEditorFile}
          disableMentions
          debounceMs={100}
          className="min-h-24"
        />
      </div>
      <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2">
        <FileUploadButton
          multiple
          onSelect={(file) => editorRef.current?.uploadFile(file)}
        />
      </div>
    </div>
  );
}

function PropertyPill({
  icon: Icon,
  valueIcon,
  iconStatus,
  iconPriority,
  label,
  value,
  searchPlaceholder,
  options,
  onChange,
}: {
  icon?: IconComponent;
  valueIcon?: ReactNode;
  iconStatus?: TicketStatus;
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
            (iconStatus ? (
              <TicketStatusIcon status={iconStatus} className="size-3.5" />
            ) : iconPriority ? (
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
