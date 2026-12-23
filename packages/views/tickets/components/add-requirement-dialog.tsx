"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { FileUploadButton } from "@multica/ui/components/common/file-upload-button";
import { Input } from "@multica/ui/components/ui/input";
import { Switch } from "@multica/ui/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@multica/ui/components/ui/tooltip";
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleUser,
  FolderKanban,
  GitPullRequest,
  ListTodo,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  Search,
  Tag,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { getApi } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { createShortcutChord } from "@multica/core/shortcuts";
import { workspaceListOptions } from "@multica/core/workspace/queries";
import type { IssuePriority as CoreIssuePriority } from "@multica/core/types";
import {
  ContentEditor,
  TitleEditor,
  type ContentEditorRef,
  type TitleEditorRef,
} from "../../editor";
import { useT } from "../../i18n";
import { ShortcutKeycaps } from "../../common/shortcut-keycaps";
import {
  InitialAvatar,
  IssueStatusIcon,
  PriorityIcon,
  RUN_TONE,
  StatusBadge,
  useTicketLabels,
} from "../labels";
import {
  addRequirementsFromIssues,
  attachWorkspaceIssueRequirement,
  createWorkspaceIssueForTicket,
  findProject,
  listProjectWorkspaceIssues,
  listProjects,
  listRequirements,
} from "../mock-data";
import type {
  IssueStatus,
  LinkedIssue,
  Requirement,
  TicketPriority,
} from "../types";
import {
  mapWorkspaceIssue,
  resolveTicketWorkspace,
} from "../workspace-issues";
import { PillButton } from "./pill-button";
import { SearchablePicker } from "./searchable-picker";
import { uploadTicketEditorFile } from "./ticket-editor-upload";

export interface AddRequirementDialogDefaults {
  ticketId: string;
  ticketLabel?: string;
  defaultProjectId?: string;
  initialTitle?: string;
}

const SEND_SHORTCUT = createShortcutChord("Enter", { primary: true });
const STATUS_OPTIONS: IssueStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "done",
  "cancelled",
];
const PRIORITY_OPTIONS: CoreIssuePriority[] = [
  "none",
  "urgent",
  "high",
  "medium",
  "low",
];
const PRIORITY_TO_TICKET: Record<CoreIssuePriority, TicketPriority> = {
  urgent: "p0",
  high: "p1",
  medium: "p2",
  low: "p3",
  none: "p2",
};
const MOCK_ASSIGNEES = ["陈安", "周远", "林可"];

type Step = "project" | "existing" | "create";

export function AddRequirementDialog({
  open,
  onOpenChange,
  defaults,
  actor,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults: AddRequirementDialogDefaults;
  actor: string;
  onAdded: (requirements: Requirement[]) => void;
}) {
  const { t } = useT("tickets");
  const { t: tModals } = useT("modals");
  const { t: tIssues } = useT("issues");
  const labels = useTicketLabels();
  const user = useAuthStore((state) => state.user);
  const projects = listProjects();

  const [step, setStep] = useState<Step>("project");
  const [createMode, setCreateMode] = useState<"manual" | "agent">("manual");
  const [projectId, setProjectId] = useState("");
  const [workspaceOverrideId, setWorkspaceOverrideId] = useState("");
  const [isExpanded, setIsExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [titleSeed, setTitleSeed] = useState("");
  const titleValueRef = useRef("");
  const [hasTitle, setHasTitle] = useState(false);
  const [description, setDescription] = useState("");
  const [issueStatus, setIssueStatus] = useState<IssueStatus>("todo");
  const [issuePriority, setIssuePriority] =
    useState<CoreIssuePriority>("none");
  const [assigneeSelection, setAssigneeSelection] = useState<string | null>(
    null,
  );
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [hasPrompt, setHasPrompt] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formResetKey, setFormResetKey] = useState(0);
  const titleEditorRef = useRef<TitleEditorRef>(null);
  const descEditorRef = useRef<ContentEditorRef>(null);
  const promptEditorRef = useRef<ContentEditorRef>(null);

  useEffect(() => {
    if (!open) return;
    const initialTitle = defaults.initialTitle ?? "";
    setStep("project");
    setCreateMode("manual");
    setProjectId("");
    setWorkspaceOverrideId("");
    setIsExpanded(false);
    setQuery("");
    setSelectedIds([]);
    setTitleSeed(initialTitle);
    titleValueRef.current = initialTitle;
    setHasTitle(Boolean(initialTitle.trim()));
    setDescription("");
    setIssueStatus("todo");
    setIssuePriority("none");
    setAssigneeSelection(null);
    setSelectedAgentId("");
    setPrompt("");
    setHasPrompt(false);
    setKeepOpen(false);
    setCreating(false);
    setFormResetKey((key) => key + 1);
  }, [open, defaults.ticketId, defaults.defaultProjectId, defaults.initialTitle]);

  const { data: workspaces } = useQuery({
    ...workspaceListOptions(),
    enabled: open,
  });
  const project = findProject(projectId);
  const resolvedWorkspace = resolveTicketWorkspace(project, workspaces);
  const activeWorkspace =
    workspaces?.find((workspace) => workspace.id === workspaceOverrideId) ??
    resolvedWorkspace;
  const activeWorkspaceId = activeWorkspace?.id;
  const issuesQuery = useQuery({
    queryKey: ["ticket-workspace-issues", activeWorkspaceId],
    queryFn: async () => {
      const client = getApi();
      const [response, members, agents] = await Promise.all([
        client.listIssues({ workspace_id: activeWorkspaceId!, limit: 100 }),
        client.listMembers(activeWorkspaceId!),
        client
          .listAgents({
            workspace_id: activeWorkspaceId!,
            include_archived: false,
          })
          .catch(() => []),
      ]);
      return { issues: response.issues, members, agents };
    },
    enabled: open && Boolean(activeWorkspaceId) && step !== "project",
    staleTime: 10_000,
  });
  const remoteMembers = issuesQuery.data?.members ?? [];
  const agentOptions = activeWorkspace
    ? (issuesQuery.data?.agents ?? []).map((agent) => ({
        id: agent.id,
        name: agent.name,
      }))
    : [{ id: "mock-agent", name: "Agent" }];
  const effectiveAgentId =
    agentOptions.find((agent) => agent.id === selectedAgentId)?.id ??
    agentOptions[0]?.id ??
    "";
  const selectedAgent = agentOptions.find(
    (agent) => agent.id === effectiveAgentId,
  );

  const mockWorkspaceIssues = projectId
    ? listProjectWorkspaceIssues(projectId)
    : [];
  const remoteIssues =
    project && activeWorkspace && issuesQuery.data
      ? issuesQuery.data.issues.map((issue) =>
          mapWorkspaceIssue(issue, project, activeWorkspace, remoteMembers),
        )
      : [];
  const workspaceIssues = activeWorkspace ? remoteIssues : mockWorkspaceIssues;
  const linkedKeys = new Set(
    listRequirements(defaults.ticketId)
      .flatMap((requirement) => requirement.linkedIssues)
      .map((issue) => `${issue.workspaceSlug}:${issue.issueId}`),
  );
  const needle = query.trim().toLowerCase();
  const visibleIssues = workspaceIssues.filter((issue) => {
    if (!needle) return true;
    return `${issue.identifier} ${issue.title} ${issue.assignee}`
      .toLowerCase()
      .includes(needle);
  });
  const selectedIssues = workspaceIssues.filter((issue) =>
    selectedIds.includes(issue.id),
  );

  const realMember =
    activeWorkspace && user
      ? remoteMembers.find(
          (member) =>
            member.user_id === user.id ||
            (Boolean(user.email) &&
              member.email?.toLowerCase() === user.email.toLowerCase()),
        )
      : undefined;
  const mockDefaultAssignee = actor || user?.name || user?.email || "未分配";
  const defaultAssigneeValue = activeWorkspace
    ? (realMember?.user_id ?? "")
    : mockDefaultAssignee;
  const effectiveAssignee = assigneeSelection ?? defaultAssigneeValue;
  const assigneeOptions: { value: string; label: string }[] = activeWorkspace
    ? [
        { value: "", label: t(($) => $.common.unassigned) },
        ...remoteMembers.map((member) => ({
          value: member.user_id,
          label: member.name || member.email,
        })),
      ]
    : [
        { value: "", label: t(($) => $.common.unassigned) },
        ...Array.from(
          new Set([mockDefaultAssignee, ...MOCK_ASSIGNEES].filter(Boolean)),
        ).map((name) => ({ value: name, label: name })),
      ];
  const assigneeLabel =
    assigneeOptions.find((option) => option.value === effectiveAssignee)
      ?.label ?? t(($) => $.common.unassigned);
  const workspaceInitial = (
    activeWorkspace?.name ??
    project?.workspaceName ??
    project?.key ??
    "T"
  )
    .trim()
    .slice(0, 1)
    .toUpperCase();

  const resetForAnother = () => {
    titleValueRef.current = "";
    setTitleSeed("");
    setHasTitle(false);
    setDescription("");
    setIssueStatus("todo");
    setIssuePriority("none");
    setAssigneeSelection(null);
    setPrompt("");
    setHasPrompt(false);
    setFormResetKey((key) => key + 1);
  };

  const chooseProject = (nextProjectId: string) => {
    setProjectId(nextProjectId);
    setCreateMode("manual");
    setWorkspaceOverrideId("");
    setQuery("");
    setSelectedIds([]);
    setIssueStatus("todo");
    setIssuePriority("none");
    setAssigneeSelection(null);
    setSelectedAgentId("");
    setPrompt("");
    setHasPrompt(false);
    setKeepOpen(false);
    setIsExpanded(false);
    setFormResetKey((key) => key + 1);
    setStep("create");
  };

  const toggleIssue = (issueId: string) => {
    setSelectedIds((current) =>
      current.includes(issueId)
        ? current.filter((id) => id !== issueId)
        : [...current, issueId],
    );
  };

  const submitExisting = () => {
    if (!projectId || selectedIssues.length === 0) return;
    const created = addRequirementsFromIssues(
      defaults.ticketId,
      projectId,
      selectedIssues,
    );
    if (created.length === 0) return;
    onAdded(created);
    onOpenChange(false);
  };

  const finishCreated = (requirement: Requirement) => {
    onAdded([requirement]);
    if (keepOpen) {
      resetForAnother();
      void issuesQuery.refetch();
      return;
    }
    onOpenChange(false);
  };

  const submitNew = async () => {
    if (creating) return;
    const latestTitle = (
      titleEditorRef.current?.getText() ?? titleValueRef.current
    ).trim();
    if (!latestTitle || !projectId || !project) return;
    const pending = descEditorRef.current?.flushPendingUpdate?.();
    const latestDescription = (
      pending ?? descEditorRef.current?.getMarkdown() ?? description
    ).trim();
    setCreating(true);
    try {
      if (activeWorkspace) {
        const client = getApi();
        const realAssignee = remoteMembers.some(
          (member) => member.user_id === effectiveAssignee,
        );
        const created = await client.createIssue(
          {
            title: latestTitle,
            description: latestDescription || undefined,
            status: issueStatus,
            priority: issuePriority,
            ...(realAssignee
              ? {
                  assignee_type: "member" as const,
                  assignee_id: effectiveAssignee,
                }
              : {}),
          },
          activeWorkspace.slug,
        );
        const mapped = mapWorkspaceIssue(
          created,
          project,
          activeWorkspace,
          remoteMembers,
        );
        const result = attachWorkspaceIssueRequirement(
          defaults.ticketId,
          project.id,
          mapped,
        );
        if (!result) return;
        void issuesQuery.refetch();
        finishCreated(result.requirement);
        return;
      }
      const result = createWorkspaceIssueForTicket(defaults.ticketId, projectId, {
        title: latestTitle,
        description: latestDescription,
        status: issueStatus,
        priority: PRIORITY_TO_TICKET[issuePriority],
        assignee: effectiveAssignee || undefined,
        actor,
      });
      if (!result) return;
      finishCreated(result.requirement);
    } catch (error) {
      toast.error(t(($) => $.detail.requirement_issue_create_failed), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setCreating(false);
    }
  };

  const enterAgentMode = () => {
    if (!prompt && description.trim()) {
      setPrompt(description);
      setHasPrompt(true);
    }
    setCreateMode("agent");
  };

  const submitAgent = async () => {
    if (creating) return;
    const pending = promptEditorRef.current?.flushPendingUpdate?.();
    const latestPrompt = (
      pending ??
      promptEditorRef.current?.getMarkdown() ??
      prompt
    ).trim();
    if (!latestPrompt || !projectId || !project || !selectedAgent) return;
    const firstLine =
      latestPrompt
        .split("\n")
        .map((line) => line.trim())
        .find(Boolean) ?? "Agent task";
    const title = firstLine.replace(/^#+\s*/, "").slice(0, 80);
    setCreating(true);
    try {
      if (activeWorkspace) {
        const client = getApi();
        const created = await client.createIssue(
          {
            title,
            description: latestPrompt,
            status: "todo",
            assignee_type: "agent",
            assignee_id: selectedAgent.id,
          },
          activeWorkspace.slug,
        );
        const mapped = mapWorkspaceIssue(
          created,
          project,
          activeWorkspace,
          remoteMembers,
        );
        mapped.assignee = selectedAgent.name || "Agent";
        const result = attachWorkspaceIssueRequirement(
          defaults.ticketId,
          project.id,
          mapped,
        );
        if (!result) return;
        void issuesQuery.refetch();
        finishCreated(result.requirement);
        return;
      }
      const result = createWorkspaceIssueForTicket(defaults.ticketId, projectId, {
        title,
        description: latestPrompt,
        status: "todo",
        assignee: selectedAgent.name,
        actor,
      });
      if (!result) return;
      finishCreated(result.requirement);
    } catch (error) {
      toast.error(t(($) => $.detail.requirement_issue_create_failed), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setCreating(false);
    }
  };

  const renderOverflowMenu = () => (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <PillButton
            aria-label={tModals(($) => $.create_issue.more_options_aria)}
          >
            <MoreHorizontal className="size-3.5" />
          </PillButton>
        }
      />
      <DropdownMenuContent align="start" className="w-auto">
        <DropdownMenuItem onClick={() => setStep("existing")}>
          <ListTodo className="size-3.5" />
          {t(($) => $.detail.requirement_pick_existing)}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setStep("project")}>
          <FolderKanban className="size-3.5" />
          {t(($) => $.detail.requirement_change_project)}
        </DropdownMenuItem>
        {workspaces && workspaces.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled>
              {t(($) => $.detail.requirement_workspace)}
            </DropdownMenuItem>
            {workspaces.map((workspace) => (
              <DropdownMenuItem
                key={workspace.id}
                onClick={() => {
                  setWorkspaceOverrideId(workspace.id);
                  setAssigneeSelection(null);
                }}
              >
                <span className="max-w-48 truncate">{workspace.name}</span>
                {activeWorkspace?.id === workspace.id && (
                  <Check className="ml-auto size-3.5" />
                )}
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const renderBreadcrumb = () => (
    <div className="flex min-w-0 items-center gap-1.5 text-caption">
      <span className="text-muted-foreground">
        {t(($) => $.create.workspace_name)}
      </span>
      <ChevronRight className="size-3 text-faint-foreground" />
      <span className="font-medium">{t(($) => $.detail.requirement_create)}</span>
      {step !== "project" && project && (
        <>
          <ChevronRight className="size-3 text-faint-foreground" />
          <span className="truncate text-muted-foreground">{project.name}</span>
        </>
      )}
    </div>
  );

  const ticketChip = defaults.ticketLabel ? (
    <span className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-caption text-muted-foreground">
      <span className="truncate">
        {t(($) => $.detail.requirement_of, {
          identifier: defaults.ticketLabel,
        })}
      </span>
    </span>
  ) : null;

  const closeButton = (
    <button
      type="button"
      onClick={() => onOpenChange(false)}
      aria-label={t(($) => $.common.close)}
      className="cursor-pointer rounded-sm p-1.5 opacity-70 transition-all hover:bg-accent/60 hover:opacity-100"
    >
      <X className="size-4" />
    </button>
  );

  const dialogClassName =
    step === "create"
      ? cn(
          "p-0 gap-0 flex flex-col overflow-hidden",
          "!top-1/2 !left-1/2 !-translate-x-1/2",
          "!w-full !max-w-[calc(100%-1.5rem)]",
          isExpanded
            ? "!h-5/6 !-translate-y-1/2 sm:!max-w-4xl"
            : "!h-96 !-translate-y-1/2 sm:!max-w-2xl",
        )
      : "flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className={dialogClassName}>
        {step === "create" ? (
          <>
            <DialogTitle className="sr-only">
              {createMode === "agent"
                ? tModals(($) => $.create_issue.sr_agent)
                : tModals(($) => $.create_issue.sr_manual)}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {tModals(($) => $.create_issue.manual_breadcrumb)}
            </DialogDescription>

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-y-1 px-5 pt-3 pb-2">
              <div className="flex items-center gap-1.5 text-caption">
                <span className="inline-flex size-4 items-center justify-center rounded-sm bg-muted text-[10px] font-semibold uppercase text-muted-foreground">
                  {workspaceInitial}
                </span>
                <span className="text-muted-foreground">
                  {activeWorkspace?.name ?? project?.workspaceName ?? ""}
                </span>
                <ChevronRight className="size-3 text-faint-foreground" />
                <span className="font-medium">
                  {createMode === "agent"
                    ? tModals(($) => $.create_issue.agent_breadcrumb)
                    : tModals(($) => $.create_issue.manual_breadcrumb)}
                </span>
              </div>
              <div className="ml-auto flex min-w-0 items-center gap-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={() => setIsExpanded((value) => !value)}
                        aria-label={
                          isExpanded
                            ? tModals(($) => $.common.collapse_tooltip)
                            : tModals(($) => $.common.expand_tooltip)
                        }
                        className="cursor-pointer rounded-sm p-1.5 opacity-70 transition-all hover:bg-accent/60 hover:opacity-100"
                      >
                        {isExpanded ? (
                          <Minimize2 className="size-4" />
                        ) : (
                          <Maximize2 className="size-4" />
                        )}
                      </button>
                    }
                  />
                  <TooltipContent side="bottom">
                    {isExpanded
                      ? tModals(($) => $.common.collapse_tooltip)
                      : tModals(($) => $.common.expand_tooltip)}
                  </TooltipContent>
                </Tooltip>
                {closeButton}
              </div>
            </div>

            {createMode === "manual" ? (
              <>
            <div className="shrink-0 px-5 pb-2">
              <TitleEditor
                key={`req-issue-title-${formResetKey}`}
                ref={titleEditorRef}
                autoFocus
                defaultValue={titleSeed}
                placeholder={tModals(($) => $.create_issue.title_placeholder)}
                className="text-title font-semibold"
                onChange={(value) => {
                  titleValueRef.current = value;
                  setHasTitle(Boolean(value.trim()));
                }}
                onSubmitShortcut={() => void submitNew()}
              />
            </div>

            <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-5">
              <ContentEditor
                key={`req-issue-desc-${formResetKey}`}
                ref={descEditorRef}
                defaultValue={description}
                placeholder={tModals(($) => $.create_issue.description_placeholder)}
                ariaLabel={tModals(($) => $.create_issue.description_placeholder)}
                onUpdate={setDescription}
                onSubmit={() => void submitNew()}
                onUploadFile={uploadTicketEditorFile}
                enableSlashCommands
                slashCommandMode="blocks"
                disableMentions
                debounceMs={100}
              />
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
              <SearchablePicker
                title={tIssues(($) => $.detail.prop_status)}
                groups={[
                  {
                    options: STATUS_OPTIONS.map((value) => ({
                      value,
                      label: labels.issueStatus[value],
                      icon: <IssueStatusIcon status={value} />,
                    })),
                  },
                ]}
                selected={issueStatus}
                onSelect={(value) => setIssueStatus(value as IssueStatus)}
                trigger={
                  <PillButton>
                    <IssueStatusIcon status={issueStatus} />
                    <span className="max-w-24 truncate">
                      {labels.issueStatus[issueStatus]}
                    </span>
                  </PillButton>
                }
              />
              <SearchablePicker
                title={tIssues(($) => $.detail.prop_priority)}
                groups={[
                  {
                    options: PRIORITY_OPTIONS.map((value) => ({
                      value,
                      label: tIssues(($) => $.priority[value]),
                      icon:
                        value === "none" ? (
                          <Minus className="size-3.5 text-muted-foreground" />
                        ) : (
                          <PriorityIcon priority={PRIORITY_TO_TICKET[value]} />
                        ),
                    })),
                  },
                ]}
                selected={issuePriority}
                onSelect={(value) =>
                  setIssuePriority(value as CoreIssuePriority)
                }
                trigger={
                  <PillButton>
                    {issuePriority === "none" ? (
                      <Minus className="size-3.5 text-muted-foreground" />
                    ) : (
                      <PriorityIcon priority={PRIORITY_TO_TICKET[issuePriority]} />
                    )}
                    <span className="max-w-24 truncate">
                      {tIssues(($) => $.priority[issuePriority])}
                    </span>
                  </PillButton>
                }
              />
              <SearchablePicker
                title={tIssues(($) => $.detail.prop_assignee)}
                searchPlaceholder={tIssues(
                  ($) => $.pickers.assignee.search_placeholder,
                )}
                groups={[
                  {
                    options: assigneeOptions.map((option) => ({
                      value: option.value,
                      label: option.label,
                      icon:
                        option.value === "" ? (
                          <CircleUser className="size-3.5 text-muted-foreground" />
                        ) : (
                          <InitialAvatar
                            name={option.label}
                            className="size-5 text-micro"
                          />
                        ),
                    })),
                  },
                ]}
                selected={effectiveAssignee}
                onSelect={setAssigneeSelection}
                trigger={
                  <PillButton>
                    {effectiveAssignee === "" ? (
                      <CircleUser className="size-3.5 text-muted-foreground" />
                    ) : (
                      <InitialAvatar
                        name={assigneeLabel}
                        className="size-5 text-micro"
                      />
                    )}
                    <span className="max-w-28 truncate">{assigneeLabel}</span>
                  </PillButton>
                }
              />
              <StaticPill>
                <Tag className="size-3.5 text-muted-foreground" />
                <span>{tIssues(($) => $.pickers.label.trigger_label)}</span>
              </StaticPill>
              <StaticPill>
                <FolderKanban className="size-3.5 text-muted-foreground" />
                <span className="max-w-32 truncate">
                  {project?.name ?? t(($) => $.common.no_project)}
                </span>
              </StaticPill>
              {renderOverflowMenu()}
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
                      onClick={enterAgentMode}
                      disabled={creating}
                      className="group relative flex shrink-0 cursor-pointer items-center gap-1.5 justify-self-end rounded-sm bg-brand/5 px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-brand/10 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ArrowLeftRight className="size-3.5 text-brand transition-transform duration-300 group-hover:rotate-180" />
                      {tModals(($) => $.create_issue.switch_to_agent)}
                    </button>
                  }
                />
                <TooltipContent side="top">
                  {tModals(($) => $.create_issue.switch_to_agent_tooltip)}
                </TooltipContent>
              </Tooltip>
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
                <Switch
                  size="sm"
                  checked={keepOpen}
                  onCheckedChange={setKeepOpen}
                />
                {tModals(($) => $.create_issue.create_another)}
              </label>
              <Button
                size="sm"
                onClick={() => void submitNew()}
                disabled={creating}
                aria-disabled={!hasTitle || undefined}
                aria-busy={creating || undefined}
                className="justify-self-end aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              >
                {creating ? (
                  tModals(($) => $.create_issue.submitting)
                ) : (
                  <>
                    {tModals(($) => $.create_issue.submit)}
                    <ShortcutKeycaps
                      shortcut={SEND_SHORTCUT}
                      decorative
                      className="ml-1 max-sm:hidden"
                    />
                  </>
                )}
              </Button>
            </div>
              </>
            ) : (
              <>
                <div className="flex shrink-0 items-center gap-2 px-5 pt-1 pb-2 text-caption">
                  <span className="text-muted-foreground">
                    {tModals(($) => $.create_issue.agent.created_by)}
                  </span>
                  <SearchablePicker
                    title={tModals(($) => $.create_issue.agent.all_actors)}
                    searchPlaceholder={tModals(
                      ($) => $.create_issue.agent.search_placeholder,
                    )}
                    groups={[
                      {
                        options: agentOptions.map((agent) => ({
                          value: agent.id,
                          label: agent.name,
                          icon: (
                            <InitialAvatar
                              name={agent.name}
                              className="size-5 text-micro"
                            />
                          ),
                        })),
                      },
                    ]}
                    selected={effectiveAgentId}
                    onSelect={setSelectedAgentId}
                    trigger={
                      <button
                        type="button"
                        className="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-caption text-foreground transition-colors hover:bg-accent/60"
                      >
                        {selectedAgent ? (
                          <>
                            <InitialAvatar
                              name={selectedAgent.name}
                              className="size-5 text-micro"
                            />
                            <span className="max-w-32 truncate">
                              {selectedAgent.name}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">
                            {tModals(($) => $.create_issue.agent.pick_an_agent)}
                          </span>
                        )}
                        <ChevronDown className="size-3.5 text-muted-foreground" />
                      </button>
                    }
                  />
                  {activeWorkspace &&
                    issuesQuery.data &&
                    agentOptions.length === 0 && (
                      <span className="text-muted-foreground">
                        {tModals(($) => $.create_issue.agent.no_agents)}
                      </span>
                    )}
                </div>
                <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-3">
                  <ContentEditor
                    key={`req-agent-prompt-${formResetKey}`}
                    ref={promptEditorRef}
                    defaultValue={prompt}
                    placeholder={tModals(
                      ($) => $.create_issue.agent.prompt_placeholder,
                    )}
                    ariaLabel={tModals(
                      ($) => $.create_issue.agent.prompt_placeholder,
                    )}
                    onUpdate={(markdown) => {
                      setPrompt(markdown);
                      setHasPrompt(markdown.trim().length > 0);
                    }}
                    onSubmit={() => void submitAgent()}
                    onUploadFile={uploadTicketEditorFile}
                    debounceMs={150}
                  />
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 pb-2">
                  <StaticPill>
                    <FolderKanban className="size-3.5 text-muted-foreground" />
                    <span className="max-w-32 truncate">
                      {project?.name ?? t(($) => $.common.no_project)}
                    </span>
                  </StaticPill>
                  {renderOverflowMenu()}
                </div>
                <div className="grid shrink-0 grid-cols-[auto_1fr] items-center gap-x-2 gap-y-2.5 border-t px-4 py-3 sm:flex sm:flex-wrap">
                  <div className="flex min-h-7 items-center gap-2 sm:mr-auto">
                    <FileUploadButton
                      multiple
                      onSelect={(file) =>
                        promptEditorRef.current?.uploadFile(file)
                      }
                    />
                  </div>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          onClick={() => setCreateMode("manual")}
                          disabled={creating}
                          className="flex shrink-0 cursor-pointer items-center gap-1.5 justify-self-end rounded-sm px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <ArrowLeftRight className="size-3.5" />
                          {tModals(($) => $.create_issue.switch_to_manual)}
                        </button>
                      }
                    />
                    <TooltipContent side="top">
                      {tModals(($) => $.create_issue.switch_to_manual_tooltip)}
                    </TooltipContent>
                  </Tooltip>
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
                    <Switch
                      size="sm"
                      checked={keepOpen}
                      onCheckedChange={setKeepOpen}
                    />
                    {tModals(($) => $.create_issue.create_another)}
                  </label>
                  <Button
                    size="sm"
                    onClick={() => void submitAgent()}
                    disabled={creating || !effectiveAgentId}
                    aria-disabled={
                      !hasPrompt || !effectiveAgentId || undefined
                    }
                    aria-busy={creating || undefined}
                    className="justify-self-end aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  >
                    {creating ? (
                      tModals(($) => $.create_issue.agent.sending)
                    ) : (
                      <>
                        {tModals(($) => $.create_issue.agent.submit)}
                        <ShortcutKeycaps
                          shortcut={SEND_SHORTCUT}
                          decorative
                          className="ml-1 max-sm:hidden"
                        />
                      </>
                    )}
                  </Button>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <DialogTitle className="sr-only">
              {step === "project"
                ? t(($) => $.detail.requirement_choose_project_title)
                : t(($) => $.detail.requirement_choose_existing_title)}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t(($) => $.detail.requirements_desc)}
            </DialogDescription>

            <div className="flex shrink-0 items-start justify-between gap-3 px-5 pt-3 pb-2">
              <div className="min-w-0">
                {renderBreadcrumb()}
                {ticketChip}
              </div>
              {closeButton}
            </div>

            {step === "project" ? (
              <>
                <div className="shrink-0 px-5 pb-3">
                  <h2 className="text-title font-semibold">
                    {t(($) => $.detail.requirement_choose_project_title)}
                  </h2>
                  <p className="mt-1 text-body text-muted-foreground">
                    {t(($) => $.detail.requirement_choose_project_desc)}
                  </p>
                </div>
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 pb-4">
                  {projects.map((item) => {
                    const isDefault =
                      item.id === defaults.defaultProjectId;
                    const targetWorkspace =
                      resolveTicketWorkspace(item, workspaces) ?? item;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => chooseProject(item.id)}
                        className="flex w-full items-center gap-3 rounded-lg border border-border bg-background/60 p-3 text-left transition-colors hover:border-brand/30 hover:bg-brand/5"
                      >
                        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-muted-foreground">
                          <FolderKanban className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-body font-medium text-foreground">
                              {item.name}
                            </span>
                            {isDefault && (
                              <StatusBadge tone="info">
                                {t(($) => $.detail.requirement_default_project)}
                              </StatusBadge>
                            )}
                          </span>
                          <span className="mt-0.5 block truncate text-caption text-muted-foreground">
                            {item.description}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <span className="inline-flex items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground">
                            <FolderKanban className="size-3" />
                            {targetWorkspace.name}
                          </span>
                        </span>
                        <ChevronRight className="size-4 shrink-0 text-faint-foreground" />
                      </button>
                    );
                  })}
                </div>
                <div className="flex shrink-0 justify-end border-t border-border px-5 py-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onOpenChange(false)}
                  >
                    {t(($) => $.common.cancel)}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="shrink-0 px-5 pb-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-title font-semibold">
                        {t(($) => $.detail.requirement_choose_existing_title)}
                      </h2>
                      <p className="mt-1 text-caption text-muted-foreground">
                        {t(($) => $.detail.requirement_choose_issue_desc, {
                          project: project?.name ?? "",
                          workspace:
                            activeWorkspace?.name ??
                            project?.workspaceName ??
                            "",
                        })}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {activeWorkspace ? (
                          <StatusBadge tone="info">
                            {t(($) => $.detail.workspace_live_issues, {
                              workspace: activeWorkspace.name,
                            })}
                          </StatusBadge>
                        ) : workspaces && project ? (
                          <StatusBadge tone="neutral">
                            {t(($) => $.detail.workspace_mock_fallback)}
                          </StatusBadge>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => setStep("create")}
                      >
                        <ArrowLeft />
                        {t(($) => $.detail.requirement_tab_new)}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => setStep("project")}
                      >
                        {t(($) => $.detail.requirement_change_project)}
                      </Button>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <div className="relative ml-auto w-full max-w-64">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={t(($) => $.detail.requirement_search_issue)}
                        aria-label={t(($) => $.detail.requirement_search_issue)}
                        className="h-8 pl-8"
                      />
                    </div>
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto border-t border-border px-4 py-2">
                  {activeWorkspace && issuesQuery.isLoading ? (
                    <p className="px-3 py-10 text-center text-body text-muted-foreground">
                      {tModals(($) => $.create_issue.submitting)}
                    </p>
                  ) : visibleIssues.length === 0 ? (
                    <p className="px-3 py-10 text-center text-body text-muted-foreground">
                      {t(($) => $.detail.requirement_issue_empty)}
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {visibleIssues.map((issue) => (
                        <IssueSelectRow
                          key={issue.id}
                          issue={issue}
                          selected={selectedIds.includes(issue.id)}
                          linked={linkedKeys.has(
                            `${issue.workspaceSlug}:${issue.issueId}`,
                          )}
                          onToggle={() => toggleIssue(issue.id)}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
                  <span className="text-caption text-muted-foreground">
                    {selectedIssues.length > 0
                      ? t(($) => $.detail.requirement_selected_count, {
                          count: selectedIssues.length,
                        })
                      : t(($) => $.detail.requirement_select_hint)}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onOpenChange(false)}
                    >
                      {t(($) => $.common.cancel)}
                    </Button>
                    <Button
                      size="sm"
                      disabled={selectedIssues.length === 0}
                      onClick={submitExisting}
                    >
                      {t(($) => $.detail.requirement_add_selected, {
                        count: selectedIssues.length,
                      })}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function StaticPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-[var(--button-height-xs)] items-center gap-1.5 rounded-md border px-2 text-caption text-foreground">
      {children}
    </span>
  );
}

function IssueSelectRow({
  issue,
  selected,
  linked,
  onToggle,
}: {
  issue: LinkedIssue;
  selected: boolean;
  linked: boolean;
  onToggle: () => void;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const pr = issue.pullRequest;
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2.5 transition-colors",
        selected
          ? "border-brand/30 bg-brand/5"
          : "border-transparent hover:bg-accent/40",
        linked && "cursor-default opacity-60 hover:bg-transparent",
      )}
    >
      <Checkbox
        checked={selected || linked}
        disabled={linked}
        onCheckedChange={onToggle}
        aria-label={issue.identifier}
      />
      <IssueStatusIcon status={issue.status} />
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
          {issue.identifier}
        </span>
        <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">
          {issue.title}
        </span>
        {issue.run && (
          <StatusBadge tone={RUN_TONE[issue.run.status]}>
            {labels.runStatus[issue.run.status]}
          </StatusBadge>
        )}
        {issue.syncStatus !== "synced" && (
          <StatusBadge tone={issue.syncStatus === "failed" ? "danger" : "warning"}>
            {labels.syncStatus[issue.syncStatus]}
          </StatusBadge>
        )}
        {pr && (
          <span
            className={cn(
              "hidden shrink-0 items-center gap-1 text-caption sm:inline-flex",
              pr.ci === "failure" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            <GitPullRequest className="size-3" />#{pr.number}
          </span>
        )}
        {linked ? (
          <StatusBadge tone="neutral">
            {t(($) => $.detail.requirement_already_linked)}
          </StatusBadge>
        ) : (
          <span className="hidden shrink-0 items-center gap-1.5 text-caption text-muted-foreground md:flex">
            <InitialAvatar name={issue.assignee} className="size-5 text-micro" />
            <span className="max-w-24 truncate">{issue.assignee}</span>
          </span>
        )}
      </span>
    </label>
  );
}
