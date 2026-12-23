"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDefaultLayout, usePanelRef } from "react-resizable-panels";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@multica/ui/components/ui/tooltip";
import { ProgressRing } from "@multica/ui/components/ui/progress-ring";
import { Switch } from "@multica/ui/components/ui/switch";
import { FileUploadButton } from "@multica/ui/components/common/file-upload-button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { SubmitButton } from "@multica/ui/components/common/submit-button";
import {
  ArrowLeft,
  Bug,
  CalendarDays,
  ChevronDown,
  CircleAlert,
  EyeOff,
  FileText,
  FolderKanban,
  GitPullRequest,
  Layers,
  Link2,
  Plus,
  SlidersHorizontal,
  SquarePen,
  Star,
  Trash2,
  UserRound,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { useAuthStore } from "@multica/core/auth";
import { issueRouteRef, paths } from "@multica/core/paths";
import { ticketPaths } from "./routes";
import { normalizeTicketTime } from "./time";
import { AppLink, useNavigation } from "../navigation";
import {
  AnimatedRightSidebar,
  getAnimatedRightSidebarInitialOpen,
  rightSidebarPanelMotionProps,
  useAnimatedRightSidebarState,
} from "../layout/animated-right-sidebar";
import { useLocale, useT, useTimeAgo } from "../i18n";
import {
  ContentEditor,
  ReadonlyContent,
  TitleEditor,
  type ContentEditorRef,
} from "../editor";
import { BreadcrumbHeader } from "../layout/breadcrumb-header";
import { SidebarToggleIcon } from "@multica/ui/components/ui/sidebar";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@multica/ui/components/ui/resizable";
import { READING_COLUMN } from "../layout/reading-column";
import {
  InitialAvatar,
  IssueStatusIcon,
  PriorityIcon,
  RUN_TONE,
  StatusBadge,
  TicketStatusIcon,
  useTicketLabels,
} from "./labels";
import { AddRequirementDialog } from "./components/add-requirement-dialog";
import { CreateTicketDialog } from "./components/create-ticket-dialog";
import { TicketCommentCard } from "./components/ticket-comment-card";
import { TicketActionsMenu } from "./components/ticket-actions-menu";
import { TicketPinnedComments } from "./components/ticket-pinned-comments";
import { uploadTicketEditorFile } from "./components/ticket-editor-upload";
import { DateOnlyPicker } from "./components/date-only-picker";
import { SearchablePicker } from "./components/searchable-picker";
import {
  ASSIGNABLE_MEMBER_ROLES,
  TicketMemberPicker,
} from "./components/ticket-member-picker";
import {
  TicketSidebarSettings,
  useTicketSidebarSections,
  type TicketSidebarSection,
} from "./components/ticket-sidebar-settings";
import { TicketSourceIcon, TicketTypeIcon } from "./components/ticket-icons";
import { ticketPriorityToken } from "./components/view-config";
import {
  PropRow,
  TicketSidebarCollapsible,
  TicketSidebarPropertyGrid,
  TicketSidebarSectionHeader,
} from "./components/sidebar-section";
import {
  addPlanItem,
  addTicketMessage,
  appendTicketEvent,
  assignTicketVersion,
  findMockTicket,
  findPlan,
  findProject,
  findVersion,
  getRequirementStatus,
  listPlans,
  listRequirements,
  listTickets,
  listTicketIssues,
  listVersions,
  MOCK_CURRENT_USER,
  removePlanItem,
  removeRequirement,
  updateTicket,
} from "./mock-data";
import { listMembers } from "./permissions-data";
import { getIssueProgress } from "./progress";
import { TicketWorkbenchShell } from "./workbench-shell";
import type {
  Requirement,
  Ticket,
  TicketActivity,
  TicketPriority,
  TicketStatus,
  TicketType,
} from "./types";

const STATUS_ORDER: TicketStatus[] = [
  "pending",
  "accepted",
  "scheduled",
  "in_progress",
  "launched",
  "deferred",
];

function addDaysIso(date: string, days: number): string {
  const parts = date.slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return "";
  const value = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]! + days));
  return value.toISOString().slice(0, 10);
}

function parseTimelineTime(value: string): number {
  const iso = Date.parse(value);
  if (!Number.isNaN(iso)) return iso;
  const match = value.match(/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (!match) return 0;
  return new Date(
    2026,
    Number(match[1]) - 1,
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
  ).getTime();
}



type RequirementRowProperty = "priority" | "dueDate" | "assignee";
type RequirementRowProperties = Record<RequirementRowProperty, boolean>;
const DEFAULT_REQUIREMENT_ROW_PROPERTIES: RequirementRowProperties = {
  priority: true,
  dueDate: true,
  assignee: true,
};
const REQUIREMENT_ROW_PROPERTIES_KEY = "tickets.requirement-row-properties";

function readRequirementRowProperties(): RequirementRowProperties {
  try {
    const raw = window.localStorage.getItem(REQUIREMENT_ROW_PROPERTIES_KEY);
    if (!raw) return DEFAULT_REQUIREMENT_ROW_PROPERTIES;
    return { ...DEFAULT_REQUIREMENT_ROW_PROPERTIES, ...(JSON.parse(raw) as Partial<RequirementRowProperties>) };
  } catch {
    return DEFAULT_REQUIREMENT_ROW_PROPERTIES;
  }
}

export function TicketDetailPage({ ticketId }: { ticketId: string }) {
  const { t } = useT("tickets");
  const { t: tLayout } = useT("layout");
  const locale = useLocale();
  const timeAgo = useTimeAgo();
  const navigation = useNavigation();
  const labels = useTicketLabels();
  const user = useAuthStore((state) => state.user);
  const actorName = user?.name || user?.email || MOCK_CURRENT_USER;
  const [ticket, setTicket] = useState<Ticket | undefined>(() => findMockTicket(ticketId));
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: "ticket-detail-sidebar-layout" });
  const sidebarPanelRef = usePanelRef();
  const {
    open: sidebarOpen,
    visualOpen: sidebarVisualOpen,
    motionEnabled: sidebarMotionEnabled,
    beginToggle: beginSidebarToggle,
    handleResize: handleSidebarResize,
  } = useAnimatedRightSidebarState(
    getAnimatedRightSidebarInitialOpen(true, defaultLayout),
  );
  const toggleSidebar = () => {
    const panel = sidebarPanelRef.current;
    if (!panel) return;
    const nextOpen = panel.isCollapsed();
    beginSidebarToggle(nextOpen);
    window.requestAnimationFrame(() => {
      if (nextOpen) panel.expand();
      else panel.collapse();
    });
  };
  const [comment, setComment] = useState("");
  const [requirementsCollapsed, setRequirementsCollapsed] = useState(false);
  const [selectedRequirementIds, setSelectedRequirementIds] = useState<Set<string>>(new Set());
  const [requirementRowProperties, setRequirementRowProperties] = useState<RequirementRowProperties>(
    readRequirementRowProperties,
  );
  const [requirementDialogOpen, setRequirementDialogOpen] = useState(false);
  const [fixDialogOpen, setFixDialogOpen] = useState(false);
  const [requirementDraftTitle, setRequirementDraftTitle] = useState("");
  const [timelineFilter, setTimelineFilter] = useState<"all" | "comments" | "activity">("all");
  const [propertiesOpen, setPropertiesOpen] = useState(true);
  const [workflowOpen, setWorkflowOpen] = useState(true);
  const [planningOpen, setPlanningOpen] = useState(true);
  const [executionOpen, setExecutionOpen] = useState(true);
  const [intakeOpen, setIntakeOpen] = useState(true);
  const [reporterOpen, setReporterOpen] = useState(true);
  const sidebar = useTicketSidebarSections();
  const titleWrapRef = useRef<HTMLDivElement>(null);
  const commentRef = useRef<ContentEditorRef>(null);
  const descriptionRef = useRef<ContentEditorRef>(null);
  const feedbackRef = useRef<ContentEditorRef>(null);
  const [descriptionEditing, setDescriptionEditing] = useState(false);
  const [feedbackEditing, setFeedbackEditing] = useState(false);
  const [commentComposerActive, setCommentComposerActive] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        REQUIREMENT_ROW_PROPERTIES_KEY,
        JSON.stringify(requirementRowProperties),
      );
    } catch {
      // ignore storage failures
    }
  }, [requirementRowProperties]);

  const syncTicket = () => {
    if (!ticket) return;
    setTicket(findMockTicket(ticket.id));
  };

  const openRequirementDialog = (draftTitle = "") => {
    setRequirementDraftTitle(draftTitle);
    setRequirementDialogOpen(true);
  };

  useEffect(() => {
    setTicket(findMockTicket(ticketId));
    setDescriptionEditing(false);
    setFeedbackEditing(false);
    setCommentComposerActive(false);
  }, [ticketId]);

  useEffect(() => {
    if (descriptionEditing) descriptionRef.current?.focus();
  }, [descriptionEditing]);

  useEffect(() => {
    if (feedbackEditing) feedbackRef.current?.focus();
  }, [feedbackEditing]);

  useEffect(() => {
    if (commentComposerActive) commentRef.current?.focus();
  }, [commentComposerActive]);

  const project = ticket ? findProject(ticket.projectId) : undefined;
  const progress = useMemo(
    () => (ticket ? getIssueProgress({ linkedIssues: listTicketIssues(ticket.id) }) : null),
    [ticket],
  );

  if (!ticket || !progress) {
    return (
      <TicketWorkbenchShell active="tickets">
        <div className="mx-auto flex max-w-lg flex-1 flex-col items-center justify-center px-6 text-center">
          <span className="inline-flex size-11 items-center justify-center rounded-full border border-border bg-background text-muted-foreground">
            <CircleAlert className="size-5" />
          </span>
          <h1 className="mt-4 text-title font-semibold">{t(($) => $.common.not_found)}</h1>
          <Button
            className="mt-5"
            variant="outline"
            nativeButton={false}
            render={<AppLink href={ticketPaths.tickets()} />}
          >
            <ArrowLeft />
            {t(($) => $.detail.back)}
          </Button>
        </div>
      </TicketWorkbenchShell>
    );
  }

  const patchTicket = (patch: Partial<Ticket>) => {
    const updated = updateTicket(ticket.id, patch);
    if (updated) setTicket(updated);
  };

  const focusTicketTitle = () => {
    const editor = titleWrapRef.current?.querySelector<HTMLElement>('[contenteditable="true"]');
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(editor);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  };

  const changeTicketDueDate = (value: string) => {
    if (!ticket) return;
    updateTicket(ticket.id, { dueDate: value });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      detail: value || t(($) => $.actions.due_clear),
    });
    syncTicket();
  };

  const locateSidebar = () => {
    const panel = sidebarPanelRef.current;
    if (panel?.isCollapsed()) {
      beginSidebarToggle(true);
      panel.expand();
    }
    setPropertiesOpen(true);
    window.requestAnimationFrame(() => {
      document
        .querySelector('[data-mc="issue-properties"]')
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const viewTasks = () => {
    setRequirementsCollapsed(false);
    window.requestAnimationFrame(() => {
      document
        .getElementById("ticket-tasks-section")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const viewPlanning = () => {
    setSidebarOpen(true);
    setPlanningOpen(true);
    window.requestAnimationFrame(() => {
      document
        .querySelector('[data-ticket-sidebar-section="planning"]')
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const changeStatus = (next: TicketStatus) => {
    if (next === ticket.status) return;
    if (next === "launched" && !ticket.actualLaunchedAt) {
      toast.error(t(($) => $.detail.launch_date_required));
      return;
    }
    if (next === "deferred" && !ticket.acceptanceFeedback.trim()) {
      toast.error(t(($) => $.detail.feedback_required));
      return;
    }
    updateTicket(ticket.id, { status: next });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action:
        next === "accepted"
          ? "accepted"
          : next === "deferred"
            ? "rejected"
            : "status_changed",
      detail: labels.status[next],
    });
    if (next === "launched") {
      addTicketMessage(ticket.id, {
        author: "support",
        authorName: actorName,
        body: t(($) => $.detail.launch_message),
        at: "12/18 12:30",
      });
    }
    syncTicket();
    toast.success(t(($) => $.detail.status_changed, { status: labels.status[next] }));
  };

  const acceptTicket = () => {
    updateTicket(ticket.id, { status: "accepted" });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "accepted",
      detail: ticket.ticketNumber,
    });
    addTicketMessage(ticket.id, {
      author: "support",
      authorName: actorName,
      body: t(($) => $.detail.accept_message),
      at: "12/18 12:30",
    });
    syncTicket();
    toast.success(t(($) => $.detail.accepted_toast));
  };

  const submitComment = () => {
    const pending = commentRef.current?.flushPendingUpdate?.();
    const body = (
      pending ??
      commentRef.current?.getMarkdown() ??
      comment
    ).trim();
    if (!body) return;
    addTicketMessage(ticket.id, {
      author: "support",
      authorName: actorName,
      body,
      at: "12/18 12:30",
    });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "comment",
    });
    commentRef.current?.clearContent();
    setComment("");
    syncTicket();
    toast.success(t(($) => $.detail.comment_added));
  };

  const removeRequirementWithEvent = (requirement: Requirement) => {
    const removed = removeRequirement(requirement.id);
    if (!removed) return null;
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "requirement_removed",
      detail: removed.title,
    });
    return removed;
  };

  const handleRemoveRequirement = (requirement: Requirement) => {
    const removed = removeRequirementWithEvent(requirement);
    if (!removed) return;
    setSelectedRequirementIds((current) => {
      if (!current.has(requirement.id)) return current;
      const next = new Set(current);
      next.delete(requirement.id);
      return next;
    });
    syncTicket();
    toast.success(
      t(($) => $.detail.requirement_removed_toast, { title: removed.title }),
    );
  };

  const handleRemoveSelectedRequirements = () => {
    const selected = requirements.filter((requirement) =>
      selectedRequirementIds.has(requirement.id),
    );
    if (selected.length === 0) return;
    const removed = selected
      .map((requirement) => removeRequirementWithEvent(requirement))
      .filter((item): item is Requirement => Boolean(item));
    if (removed.length === 0) return;
    setSelectedRequirementIds(new Set());
    syncTicket();
    if (removed.length === 1) {
      toast.success(
        t(($) => $.detail.requirement_removed_toast, { title: removed[0]!.title }),
      );
    } else {
      toast.success(
        t(($) => $.detail.requirements_removed_toast, { count: removed.length }),
      );
    }
  };

  const toggleRequirementSelected = (id: string) => {
    setSelectedRequirementIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllRequirements = () => {
    setSelectedRequirementIds((current) =>
      requirements.length > 0 && requirements.every((item) => current.has(item.id))
        ? new Set()
        : new Set(requirements.map((item) => item.id)),
    );
  };

  const toggleRequirementRowProperty = (property: RequirementRowProperty) => {
    setRequirementRowProperties((current) => ({
      ...current,
      [property]: !current[property],
    }));
  };

  const showReviewBar = ticket.status === "pending";
  const canSplitRequirements =
    ticket.status !== "pending" && ticket.status !== "deferred";
  const surveyDue = ticket.actualLaunchedAt ? addDaysIso(ticket.actualLaunchedAt, 14) : "";

  const deliveryLabel =
    progress.delivery === "all_done"
      ? t(($) => $.detail.delivery_all_done)
      : progress.delivery === "partial"
        ? t(($) => $.detail.delivery_partial)
        : progress.delivery === "in_progress"
          ? t(($) => $.detail.delivery_in_progress)
          : t(($) => $.detail.delivery_not_started);

  const plans = ticket.projectId ? listPlans(ticket.projectId) : [];
  const versions = ticket.projectId ? listVersions(ticket.projectId) : [];
  const currentVersion = findVersion(ticket.versionId);
  const ticketPlans = ticket.planIds
    .map((planId) => findPlan(planId))
    .filter((plan): plan is NonNullable<typeof plan> => Boolean(plan));
  const addablePlans = plans.filter((plan) => !ticket.planIds.includes(plan.id));
  const relatedTicket = ticket.relatedTicketId
    ? findMockTicket(ticket.relatedTicketId)
    : undefined;
  const relatedFixTickets = listTickets().filter(
    (item) => item.relatedTicketId === ticket.id,
  );
  const ticketIssues = listTicketIssues(ticket.id);
  const hasFailedIssue = ticketIssues.some(
    (issue) => issue.run?.status === "failed" || issue.syncStatus === "failed",
  );
  const requirements = listRequirements(ticket.id);
  const requirementsDone = requirements.filter(
    (requirement) => getRequirementStatus(requirement) === "done",
  ).length;
  const selectedRequirementCount = requirements.filter((requirement) =>
    selectedRequirementIds.has(requirement.id),
  ).length;
  const allRequirementsSelected =
    requirements.length > 0 && selectedRequirementCount === requirements.length;
  const someRequirementsSelected =
    selectedRequirementCount > 0 && !allRequirementsSelected;
  const pinnedMessages = ticket.messages.filter(
    (message) => message.pinned && !message.parentId && !message.deletedAt,
  );
  const jumpToPinnedMessage = (messageId: string) => {
    setTimelineFilter("all");
    window.requestAnimationFrame(() => {
      document
        .getElementById(`comment-${messageId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };
  const showTimelineFilter = ticket.messages.length > 0 && ticket.activities.length > 0;
  const effectiveTimelineFilter = showTimelineFilter ? timelineFilter : "all";
  const timelineItems = [
    ...ticket.activities.map((activity) => ({
      kind: "activity" as const,
      id: activity.id,
      at: activity.at,
      activity,
    })),
    ...ticket.messages
      .filter((message) => !message.parentId)
      .map((message) => ({
        kind: "comment" as const,
        id: message.id,
        at: message.at,
        message,
      })),
  ]
    .filter((item) =>
      effectiveTimelineFilter === "all"
        ? true
        : effectiveTimelineFilter === "comments"
          ? item.kind === "comment"
          : item.kind === "activity",
    )
    .sort((a, b) => parseTimelineTime(a.at) - parseTimelineTime(b.at));
  const activityKey = (action: TicketActivity["action"]) => {
    switch (action) {
      case "created_ticket":
        return t(($) => $.activity.created_ticket);
      case "submitted":
        return t(($) => $.activity.submitted);
      case "triaged":
        return t(($) => $.activity.triaged);
      case "accepted":
        return t(($) => $.activity.accepted);
      case "rejected":
        return t(($) => $.activity.rejected);
      case "needs_info":
        return t(($) => $.activity.needs_info);
      case "mark_duplicate":
        return t(($) => $.activity.mark_duplicate);
      case "planned":
        return t(($) => $.activity.planned);
      case "scheduled":
        return t(($) => $.activity.scheduled);
      case "issue_created":
        return t(($) => $.activity.issue_created);
      case "issue_linked":
        return t(($) => $.activity.issue_linked);
      case "issue_done":
        return t(($) => $.activity.issue_done);
      case "status_changed":
        return t(($) => $.activity.status_changed);
      case "version_released":
        return t(($) => $.activity.version_released);
      case "accepted_by_reporter":
        return t(($) => $.activity.accepted_by_reporter);
      case "requirement_created":
        return t(($) => $.activity.requirement_created);
      case "requirement_removed":
        return t(($) => $.activity.requirement_removed);
      case "online_fix_created":
        return t(($) => $.activity.online_fix_created);
      case "comment":
        return t(($) => $.activity.comment);
      default:
        return t(($) => $.activity.field_changed);
    }
  };

  const emptySidebarSections = new Set<TicketSidebarSection>();
  if (ticket.status === "launched") emptySidebarSections.add("workflow");
  if (ticketPlans.length === 0 && addablePlans.length === 0) {
    emptySidebarSections.add("planning");
  }

  const membersByName = new Map(listMembers().map((member) => [member.name, member]));
  const activityLead = (activity: TicketActivity) => {
    const meta = activity.meta ?? {};
    const fields = Array.isArray(meta.fields) ? (meta.fields as string[]) : [];
    if (activity.action === "status_changed") {
      const to = typeof meta.to === "string" ? meta.to : "";
      if (STATUS_ORDER.includes(to as TicketStatus)) {
        return <TicketStatusIcon status={to as TicketStatus} className="size-4" />;
      }
    }
    if (activity.action === "field_changed") {
      if (fields.includes("due_date") || /^\d{4}-\d{2}-\d{2}$/.test(activity.detail ?? "")) {
        return <CalendarDays className="size-4 text-muted-foreground" />;
      }
      if (fields.includes("priority")) {
        return <PriorityIcon priority={ticket.priority} className="size-4" />;
      }
    }
    if (activity.action === "issue_done") {
      return <IssueStatusIcon status="done" className="size-4" />;
    }
    const member = membersByName.get(activity.actor);
    return (
      <InitialAvatar
        name={activity.actor}
        avatarUrl={member?.avatarUrl}
        size="sm"
      />
    );
  };

  const activityDetail = (activity: TicketActivity): string => {
    if (activity.action === "status_changed" && !activity.detail) {
      const to = activity.meta?.to;
      if (typeof to === "string") {
        return labels.status[to as TicketStatus] ?? to;
      }
    }
    return activity.detail ?? "";
  };

  const sidebarSettings = {
    order: sidebar.order,
    hidden: sidebar.hidden,
    emptySections: emptySidebarSections,
    onOrderChange: sidebar.setOrder,
    onHiddenChange: sidebar.setHidden,
    onReset: sidebar.reset,
    customized: sidebar.customized,
  };

  return (
    <TicketWorkbenchShell active="tickets">
      <div
        data-mc="issue-detail"
        data-status={ticket.status}
        data-priority={ticketPriorityToken(ticket.priority)}
        data-view="page"
        className="relative flex h-full min-w-0 flex-1"
      >


        <ResizablePanelGroup
          orientation="horizontal"
          className="min-h-0 flex-1"
          defaultLayout={defaultLayout}
          onLayoutChanged={onLayoutChanged}
        >
          <ResizablePanel id="content" minSize="50%">
        <div className="flex h-full min-w-0 flex-col">
          <BreadcrumbHeader
            segments={[
              { href: ticketPaths.tickets(), label: t(($) => $.nav.tickets) },
              ...(project
                ? [
                    {
                      href: `${ticketPaths.tickets()}?project=${encodeURIComponent(project.id)}`,
                      label: project.name,
                    },
                  ]
                : []),
            ]}
            leaf={
              <span className="truncate font-medium text-foreground">
                {ticket.ticketNumber} {ticket.title}
              </span>
            }
            actions={
              <>
                {canSplitRequirements && (
                  <IconButton
                    label={t(($) => $.detail.requirement_create)}
                    tooltipSide="bottom"
                    className="text-muted-foreground"
                    onClick={() => openRequirementDialog()}
                  >
                    <SquarePen />
                  </IconButton>
                )}
                <TicketActionsMenu
                  ticket={ticket}
                  canAddTask={canSplitRequirements}
                  onRename={focusTicketTitle}
                  onAddTask={() => openRequirementDialog()}
                  onStatusChange={changeStatus}
                  onPriorityChange={(priority) => {
                    updateTicket(ticket.id, { priority });
                    syncTicket();
                  }}
                  onAssigneeChange={(assignee) => {
                    updateTicket(ticket.id, { assignee: assignee || "未分配" });
                    syncTicket();
                  }}
                  onDueDateChange={changeTicketDueDate}
                  onLocateSidebar={locateSidebar}
                  onViewTasks={viewTasks}
                  onViewPlanning={viewPlanning}
                  onOpenFixTicket={
                    ticket.status === "launched" ? () => setFixDialogOpen(true) : undefined
                  }
                />
                <IconButton
                  label={tLayout(($) => $.object_page.toggle_panel)}
                  tooltipSide="bottom"
                  aria-expanded={sidebarOpen}
                  data-sidebar-open={sidebarOpen ? "true" : "false"}
                  variant="ghost"
                  className={sidebarOpen ? "text-foreground" : "text-muted-foreground"}
                  onClick={toggleSidebar}
                >
                  <SidebarToggleIcon side="right" open={sidebarOpen} />
                </IconButton>
              </>
            }
          />
          <div className="@container relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
              <div
                className={cn(
                  READING_COLUMN,
                  "flex min-h-full flex-col px-[var(--space-sm,0.75rem)] py-[var(--space-lg,1.5rem)] md:px-[max(3.5rem,var(--space-xl,2rem))] md:py-[var(--space-xl,2rem)]",
                )}
              >
                <div data-mc="issue-title" ref={titleWrapRef}>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <TitleEditor
                        key={`ticket-title-${ticket.id}`}
                        defaultValue={ticket.title}
                        placeholder={t(($) => $.detail.title_placeholder)}
                        className="text-display-sm leading-snug font-semibold text-foreground"
                        onBlur={(value) => {
                          const trimmed = value.trim();
                          if (!trimmed || trimmed === ticket.title) return;
                          patchTicket({ title: trimmed });
                          appendTicketEvent(ticket.id, {
                            actor: actorName,
                            action: "field_changed",
                            detail: trimmed,
                          });
                          syncTicket();
                        }}
                      />
                    </div>
                    {ticket.isCore && (
                      <StatusBadge tone="brand" className="mt-1.5 shrink-0">
                        <Star className="size-3" />
                        {t(($) => $.detail.core_requirement)}
                      </StatusBadge>
                    )}
                  </div>
                </div>

                {descriptionEditing ? (
                  <div className="relative mt-5 flex min-h-16 flex-col">
                    <ContentEditor
                      key={`ticket-desc-${ticket.id}`}
                      ref={descriptionRef}
                      value={ticket.description}
                      placeholder={t(($) => $.detail.description_placeholder)}
                      ariaLabel={t(($) => $.detail.description_label)}
                      onUpdate={(markdown) => patchTicket({ description: markdown })}
                      onUploadFile={uploadTicketEditorFile}
                      enableSlashCommands
                      slashCommandMode="blocks"
                      showBlockHandles
                      disableMentions
                      debounceMs={500}
                      flushPendingOnUnmount
                      className="min-h-16 text-body leading-relaxed text-foreground"
                    />
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={t(($) => $.detail.description_label)}
                    onClick={() => setDescriptionEditing(true)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setDescriptionEditing(true);
                      }
                    }}
                    className="mt-5 min-h-16 cursor-text rounded-md text-body leading-relaxed text-foreground outline-none transition-colors hover:bg-surface-hover/30 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {ticket.description ? (
                      <ReadonlyContent content={ticket.description} />
                    ) : (
                      <span className="text-muted-foreground">
                        {t(($) => $.detail.description_placeholder)}
                      </span>
                    )}
                  </div>
                )}

                {ticket.attachments.length > 0 && (
                  <div className="mt-5 flex flex-wrap gap-2">
                    {ticket.attachments.map((attachment) => (
                      <span
                        key={attachment.name}
                        className="inline-flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-caption"
                      >
                        <FileText className="size-3.5 text-muted-foreground" />
                        <span className="font-medium text-foreground">{attachment.name}</span>
                        <span className="text-muted-foreground">{attachment.size}</span>
                      </span>
                    ))}
                  </div>
                )}

                {(ticket.businessImpact || ticket.expectedOutcome) && (
                  <section className="mt-8 grid gap-3 sm:grid-cols-2">
                    {ticket.businessImpact && (
                      <div className="rounded-lg border border-border bg-surface p-4">
                        <h2 className="text-caption font-medium text-muted-foreground">
                          {t(($) => $.detail.business_impact)}
                        </h2>
                        <ReadonlyContent
                          content={ticket.businessImpact}
                          className="mt-1.5 text-body leading-relaxed"
                        />
                      </div>
                    )}
                    {ticket.expectedOutcome && (
                      <div className="rounded-lg border border-border bg-surface p-4">
                        <h2 className="text-caption font-medium text-muted-foreground">
                          {t(($) => $.detail.expected_outcome)}
                        </h2>
                        <ReadonlyContent
                          content={ticket.expectedOutcome}
                          className="mt-1.5 text-body leading-relaxed"
                        />
                      </div>
                    )}
                  </section>
                )}

                {ticket.acceptanceFeedback && (
                  <section className="mt-8 rounded-lg border border-border bg-surface p-4">
                    <h2 className="text-caption font-medium text-muted-foreground">
                      {t(($) => $.detail.acceptance_feedback)}
                    </h2>
                    <ReadonlyContent
                      content={ticket.acceptanceFeedback}
                      className="mt-1.5 text-body leading-relaxed"
                    />
                  </section>
                )}

                {ticket.status === "launched" && ticket.actualLaunchedAt && (
                  <section className="mt-8 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-success/25 bg-success/5 p-4">
                      <h2 className="text-caption font-medium text-muted-foreground">
                        {t(($) => $.detail.actual_launch_time)}
                      </h2>
                      <p className="mt-1.5 text-body font-medium tabular-nums text-foreground">
                        {ticket.actualLaunchedAt}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface p-4">
                      <h2 className="text-caption font-medium text-muted-foreground">
                        {t(($) => $.detail.survey_due)}
                      </h2>
                      <p className="mt-1.5 text-body font-medium tabular-nums text-foreground">
                        {surveyDue}
                      </p>
                      <p className="mt-1 text-caption text-muted-foreground">
                        {t(($) => $.detail.survey_window_hint)}
                      </p>
                    </div>
                  </section>
                )}

                {canSplitRequirements && (
                  requirements.length === 0 ? (
                    <section id="ticket-tasks-section" className="mt-10">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 text-label text-muted-foreground transition-colors hover:text-foreground"
                        onClick={() => openRequirementDialog()}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t(($) => $.detail.requirement_create)}</span>
                      </button>
                    </section>
                  ) : (
                    <section id="ticket-tasks-section" className="group/requirements mt-10">
                      <div className="mb-2 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setRequirementsCollapsed((value) => !value)}
                          className="flex items-center gap-1.5 text-body font-medium text-foreground transition-colors hover:text-foreground/80"
                        >
                          <ChevronDown
                            className={cn(
                              "h-3.5 w-3.5 text-muted-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none",
                              requirementsCollapsed && "-rotate-90",
                            )}
                          />
                          <span>{t(($) => $.detail.requirements)}</span>
                        </button>
                        <div className="inline-flex items-center gap-1.5 rounded-full bg-muted/60 px-2 py-0.5">
                          <ProgressRing
                            done={requirementsDone}
                            total={requirements.length}
                            size={11}
                          />
                          <span className="text-micro font-medium tabular-nums text-muted-foreground">
                            {requirementsDone}/{requirements.length}
                          </span>
                        </div>
                        <Checkbox
                          checked={allRequirementsSelected}
                          indeterminate={
                            someRequirementsSelected && !allRequirementsSelected
                          }
                          onCheckedChange={toggleAllRequirements}
                          aria-label={t(($) => $.detail.select_all_requirements_aria)}
                          className={cn(
                            "ml-1 cursor-pointer transition-[opacity,color,background-color,border-color] duration-100 motion-reduce:transition-none",
                            someRequirementsSelected
                              ? "opacity-100"
                              : "opacity-0 group-hover/requirements:opacity-100 focus-visible:opacity-100",
                          )}
                        />
                        <div className="ml-auto flex items-center gap-0.5">
                          {selectedRequirementCount > 0 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="text-muted-foreground"
                              onClick={handleRemoveSelectedRequirements}
                            >
                              <Trash2 className="size-3.5" />
                              {t(($) => $.detail.requirement_remove_selected, {
                                count: selectedRequirementCount,
                              })}
                            </Button>
                          )}
                          <RequirementDisplayPopover
                            rowProperties={requirementRowProperties}
                            onToggle={toggleRequirementRowProperty}
                          />
                          <IconButton
                            label={t(($) => $.detail.requirement_create)}
                            tooltipSide="bottom"
                            className="text-muted-foreground"
                            onClick={() => openRequirementDialog()}
                          >
                            <Plus />
                          </IconButton>
                        </div>
                      </div>
                      <TicketSidebarCollapsible open={!requirementsCollapsed}>
                        <div className="divide-y divide-border/60 overflow-hidden rounded-lg border bg-card/30">
                          {requirements.map((requirement) => (
                            <RequirementRow
                              key={requirement.id}
                              requirement={requirement}
                              rowProperties={requirementRowProperties}
                              selected={selectedRequirementIds.has(requirement.id)}
                              onToggleSelected={() =>
                                toggleRequirementSelected(requirement.id)
                              }
                              onRemove={() => handleRemoveRequirement(requirement)}
                            />
                          ))}
                        </div>
                      </TicketSidebarCollapsible>
                    </section>
                  )
                )}

                <div className="my-8 border-t" />

                <section data-mc="issue-activity">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-title-sm font-semibold">
                        {t(($) => $.detail.timeline_activity)}
                      </h2>
                      {showTimelineFilter && (
                        <div
                          role="tablist"
                          aria-label={t(($) => $.detail.timeline)}
                          className="inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5"
                        >
                          {(
                            [
                              {
                                value: "all" as const,
                                label: t(($) => $.detail.timeline_all),
                                count: null,
                              },
                              {
                                value: "comments" as const,
                                label: t(($) => $.detail.timeline_comments),
                                count: ticket.messages.length,
                              },
                              {
                                value: "activity" as const,
                                label: t(($) => $.detail.timeline_activity),
                                count: ticket.activities.length,
                              },
                            ] as const
                          ).map((tab) => {
                            const active = effectiveTimelineFilter === tab.value;
                            return (
                              <button
                                key={tab.value}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setTimelineFilter(tab.value)}
                                className={cn(
                                  "inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-2 py-0.5 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  active
                                    ? "bg-surface text-foreground shadow-surface"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                <span>{tab.label}</span>
                                {tab.count !== null && (
                                  <span className="text-micro tabular-nums text-muted-foreground">
                                    {tab.count}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <TicketPinnedComments
                    messages={pinnedMessages}
                    onJump={jumpToPinnedMessage}
                  />

                  {timelineItems.length === 0 ? (
                    <p className="mt-4 text-body text-muted-foreground">
                      {t(($) => $.detail.conversation_empty)}
                    </p>
                  ) : (
                    <div className="mt-4 space-y-3">
                      {timelineItems.map((item) =>
                        item.kind === "comment" ? (
                          <TicketCommentCard
                            key={item.id}
                            ticketId={ticket.id}
                            message={item.message}
                            replies={ticket.messages.filter(
                              (message) => message.parentId === item.message.id,
                            )}
                            actorName={actorName}
                            onChanged={syncTicket}
                            onCreateRequirement={(draftTitle) =>
                              openRequirementDialog(draftTitle)
                            }
                          />
                        ) : (
                          <div key={item.id} className="text-label text-muted-foreground">
                            <div className="flex items-center">
                              <div className="relative z-10 mr-2 flex w-4 shrink-0 justify-center bg-background">
                                {activityLead(item.activity)}
                              </div>
                              <div className="flex min-w-0 flex-1 items-center gap-1">
                                <span className="shrink-0 font-medium text-foreground">
                                  {item.activity.actor}
                                </span>
                                <span className="truncate">
                                  {activityKey(item.activity.action)}
                                  {activityDetail(item.activity) && (
                                    <>
                                      {" "}
                                      <span className="text-foreground">
                                        {activityDetail(item.activity)}
                                      </span>
                                    </>
                                  )}
                                </span>
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <span className="ml-auto shrink-0 cursor-default text-caption tabular-nums">
                                        {timeAgo(normalizeTicketTime(item.activity.at))}
                                      </span>
                                    }
                                  />
                                  <TooltipContent side="top">
                                    {new Date(normalizeTicketTime(item.activity.at)).toLocaleString(locale)}
                                  </TooltipContent>
                                </Tooltip>
                              </div>
                            </div>
                          </div>
                        ),
                      )}
                    </div>
                  )}
                </section>
                <div aria-hidden="true" className="grow" />
                <div
                  className={cn(
                    "-mb-[var(--space-lg,1.5rem)] mt-4 sticky bottom-0 z-10 bg-background pb-4 md:-mb-[var(--space-xl,2rem)]",
                    "before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-4 before:bg-gradient-to-t before:from-background before:to-transparent",
                  )}
                >
                  <div className="relative flex flex-col rounded-lg bg-card ring-1 ring-border transition-shadow focus-within:ring-foreground/25">
                    {commentComposerActive ? (
                      <div className="flex max-h-[40vh] min-h-0 flex-1 flex-col overflow-y-auto px-3 py-2">
                        <ContentEditor
                          ref={commentRef}
                          defaultValue=""
                          placeholder={t(($) => $.detail.comment_placeholder)}
                          ariaLabel={t(($) => $.detail.comment_placeholder)}
                          onUpdate={setComment}
                          onSubmit={submitComment}
                          onUploadFile={uploadTicketEditorFile}
                          enableSlashCommands
                          slashCommandMode="blocks"
                          disableMentions
                          debounceMs={100}
                          className="min-h-9"
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCommentComposerActive(true)}
                        className="flex min-h-9 w-full items-start px-3 py-2 text-left text-body leading-relaxed text-muted-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {t(($) => $.detail.comment_placeholder)}
                      </button>
                    )}
                    <div className="flex h-9 items-center justify-between px-1.5 pb-1">
                      <div className="flex items-center gap-1">
                        <FileUploadButton
                          multiple
                          onSelect={(file) => commentRef.current?.uploadFile(file)}
                        />
                      </div>
                      <SubmitButton
                        onClick={submitComment}
                        disabled={!comment.trim()}
                        tooltip={t(($) => $.detail.comment_send)}
                        ariaLabel={t(($) => $.detail.comment_send)}
                        className="disabled:bg-muted disabled:text-faint-foreground"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          </ResizablePanel>

          <ResizableHandle />
          <ResizablePanel
            id="sidebar"
            {...rightSidebarPanelMotionProps}
            data-right-sidebar-motion={sidebarMotionEnabled ? "enabled" : undefined}
            defaultSize={sidebarOpen ? 320 : 0}
            minSize={260}
            maxSize={420}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            panelRef={sidebarPanelRef}
            onResize={handleSidebarResize}
          >
            <AnimatedRightSidebar
              open={sidebarVisualOpen}
              motionEnabled={sidebarMotionEnabled}
            >
              <div data-mc="issue-properties" className="px-2 pt-2.5 pb-4">
              <div className="relative">
                <TicketSidebarSettings
                  {...sidebarSettings}
                  trigger={
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      label={t(($) => $.detail.sidebar_settings.open)}
                      className="absolute top-1 right-3 z-10 text-muted-foreground data-popup-open:bg-accent data-popup-open:text-foreground"
                    >
                      <SlidersHorizontal />
                    </IconButton>
                  }
                />
              </div>
              <div className="flex flex-col gap-4">
                <div
                  data-ticket-sidebar-section="properties"
                  style={{ order: sidebar.order.indexOf("properties") }}
                  className={cn(sidebar.hidden.includes("properties") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.properties)}
                    open={propertiesOpen}
                    onOpenChange={setPropertiesOpen}
                    actions={<span aria-hidden="true" className="size-5 shrink-0" />}
                  />
                  <TicketSidebarCollapsible open={propertiesOpen}>
                  <TicketSidebarPropertyGrid
                    sizerLabels={[
                      t(($) => $.common.status),
                      t(($) => $.common.assignee),
                      t(($) => $.common.priority),
                      t(($) => $.common.type),
                      t(($) => $.common.project),
                      t(($) => $.common.version),
                    ]}
                  >
                    <PropRow label={t(($) => $.common.status)}>
                      <SidebarDropdown
                        title={t(($) => $.common.status)}
                        searchPlaceholder={t(($) => $.detail.search_status)}
                        trigger={
                          <>
                            <TicketStatusIcon status={ticket.status} />
                            <span className="truncate">{labels.status[ticket.status]}</span>
                            <ChevronDown className="size-3 text-muted-foreground" />
                          </>
                        }
                        options={STATUS_ORDER.map((status) => ({
                          value: status,
                          label: labels.status[status],
                          selected: status === ticket.status,
                          icon: <TicketStatusIcon status={status} className="size-3.5" />,
                        }))}
                        onSelect={(value) => changeStatus(value as TicketStatus)}
                      />
                    </PropRow>
                    <PropRow label={t(($) => $.common.assignee)}>
                      <TicketMemberPicker
                        value={
                          ticket.assignee &&
                          ticket.assignee !== "未分配" &&
                          ticket.assignee !== "待分配"
                            ? ticket.assignee
                            : ""
                        }
                        onChange={(value) => {
                          updateTicket(ticket.id, { assignee: value || "未分配" });
                          syncTicket();
                        }}
                        allowedRoles={ASSIGNABLE_MEMBER_ROLES}
                        allowUnassigned
                        placeholder={t(($) => $.common.unassigned)}
                        searchPlaceholder={t(($) => $.detail.search_assignee)}
                        triggerVariant="inline"
                      />
                    </PropRow>
                    <PropRow label={t(($) => $.common.priority)}>
                      <SidebarDropdown
                        title={t(($) => $.common.priority)}
                        trigger={
                          <>
                            <PriorityIcon priority={ticket.priority} />
                            <span className="truncate">{labels.priority[ticket.priority]}</span>
                            <ChevronDown className="size-3 text-muted-foreground" />
                          </>
                        }
                        options={(["p0", "p1", "p2", "p3"] as TicketPriority[]).map((priority) => ({
                          value: priority,
                          label: labels.priority[priority],
                          selected: priority === ticket.priority,
                          icon: <PriorityIcon priority={priority} />,
                        }))}
                        onSelect={(value) => {
                          updateTicket(ticket.id, { priority: value as TicketPriority });
                          syncTicket();
                        }}
                      />
                    </PropRow>
                    <PropRow label={t(($) => $.common.type)}>
                      <SidebarDropdown
                        title={t(($) => $.common.type)}
                        trigger={
                          <>
                            <TicketTypeIcon type={ticket.type} />
                            <span className="truncate">{labels.type[ticket.type]}</span>
                            <ChevronDown className="size-3 text-muted-foreground" />
                          </>
                        }
                        options={(["feature", "bug", "improvement", "tech_debt", "research", "task"] as TicketType[]).map(
                          (type) => ({
                            value: type,
                            label: labels.type[type],
                            selected: type === ticket.type,
                            icon: <TicketTypeIcon type={type} />,
                          }),
                        )}
                        onSelect={(value) => {
                          updateTicket(ticket.id, { type: value as TicketType });
                          syncTicket();
                        }}
                      />
                    </PropRow>
                    <PropRow label={t(($) => $.common.project)} interactive={false}>
                      <FolderKanban className="size-3.5 text-muted-foreground" />
                      <span className="truncate">
                        {project ? project.name : t(($) => $.common.no_project)}
                      </span>
                    </PropRow>
                    <PropRow label={t(($) => $.common.version)}>
                      <SidebarDropdown
                        title={t(($) => $.common.version)}
                        trigger={
                          <>
                            <Layers className="size-3.5 text-muted-foreground" />
                            <span className="truncate">
                              {currentVersion?.versionNumber ??
                                t(($) => $.detail.no_version)}
                            </span>
                            <ChevronDown className="size-3 text-muted-foreground" />
                          </>
                        }
                        options={[
                          {
                            value: "",
                            label: t(($) => $.detail.no_version),
                            selected: !ticket.versionId,
                            icon: <Layers className="size-3.5 text-muted-foreground" />,
                          },
                          ...versions.map((version) => ({
                            value: version.id,
                            label: `${version.versionNumber} · ${version.name}`,
                            selected: version.id === ticket.versionId,
                            icon: <Layers className="size-3.5 text-muted-foreground" />,
                          })),
                        ]}
                        onSelect={(value) => {
                          assignTicketVersion(ticket.id, value || undefined);
                          syncTicket();
                        }}
                      />
                    </PropRow>
                    {relatedTicket && (
                      <PropRow label={t(($) => $.detail.related_ticket)}>
                        <AppLink
                          href={ticketPaths.ticketDetail(relatedTicket.id)}
                          className="inline-flex min-w-0 items-center gap-1.5 hover:text-brand"
                        >
                          <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                            {relatedTicket.ticketNumber}
                          </span>
                          <span className="truncate">{relatedTicket.title}</span>
                        </AppLink>
                      </PropRow>
                    )}
                    <PropRow label={t(($) => $.detail.due_date)} interactive={false}>
                      <CalendarDays className="size-3.5 text-muted-foreground" />
                      <span className="tabular-nums">{ticket.dueDate}</span>
                    </PropRow>
                    <PropRow label={t(($) => $.detail.points)} interactive={false}>
                      <span className="tabular-nums">{ticket.estimatedPoints}</span>
                    </PropRow>
                  </TicketSidebarPropertyGrid>
                  </TicketSidebarCollapsible>
                </div>

                <div
                  data-ticket-sidebar-section="workflow"
                  style={{ order: sidebar.order.indexOf("workflow") }}
                  className={cn(sidebar.hidden.includes("workflow") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.workflow_actions)}
                    open={workflowOpen}
                    onOpenChange={setWorkflowOpen}
                  />
                  <TicketSidebarCollapsible open={workflowOpen}>
                  <div className="px-4">
                  {showReviewBar && (
                    <p className="mb-2 flex items-start gap-1.5 rounded-md border border-border bg-card/50 px-2 py-1.5 text-caption text-muted-foreground">
                      <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-info" />
                      <span>{t(($) => $.detail.review_bar_title)}</span>
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {ticket.status === "pending" && (
                      <>
                        <Button size="xs" onClick={acceptTicket}>
                          {t(($) => $.detail.action_accept)}
                        </Button>
                        <Button size="xs" variant="outline" onClick={() => changeStatus("deferred")}>
                          {t(($) => $.detail.action_defer)}
                        </Button>
                      </>
                    )}
                    {ticket.status === "accepted" && (
                      <Button size="xs" onClick={() => changeStatus("scheduled")}>
                        {t(($) => $.detail.action_schedule)}
                      </Button>
                    )}
                    {ticket.status === "scheduled" && (
                      <Button size="xs" onClick={() => changeStatus("in_progress")}>
                        {t(($) => $.detail.action_start_delivery)}
                      </Button>
                    )}
                    {ticket.status === "in_progress" && (
                      <Button size="xs" onClick={() => changeStatus("launched")}>
                        {t(($) => $.detail.action_launch)}
                      </Button>
                    )}
                    {ticket.status === "deferred" && (
                      <Button size="xs" variant="outline" onClick={() => changeStatus("accepted")}>
                        {t(($) => $.detail.action_reaccept)}
                      </Button>
                    )}
                    {ticket.status === "launched" && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setFixDialogOpen(true)}
                      >
                        <Bug className="size-3.5" />
                        {t(($) => $.detail.action_create_online_fix)}
                      </Button>
                    )}
                  </div>
                  {relatedFixTickets.length > 0 && (
                    <div className="mt-3 space-y-1">
                      <p className="text-caption text-muted-foreground">
                        {t(($) => $.detail.online_fix_tickets)}
                      </p>
                      {relatedFixTickets.map((fixTicket) => (
                        <AppLink
                          key={fixTicket.id}
                          href={ticketPaths.ticketDetail(fixTicket.id)}
                          className="flex min-w-0 items-center gap-1.5 text-caption text-foreground hover:text-brand"
                        >
                          <Bug className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {fixTicket.ticketNumber}
                          </span>
                          <span className="truncate">{fixTicket.title}</span>
                        </AppLink>
                      ))}
                    </div>
                  )}
                  </div>
                  </TicketSidebarCollapsible>
                </div>

                <div
                  data-ticket-sidebar-section="planning"
                  style={{ order: sidebar.order.indexOf("planning") }}
                  className={cn(sidebar.hidden.includes("planning") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.planning)}
                    open={planningOpen}
                    onOpenChange={setPlanningOpen}
                    count={ticketPlans.length}
                  />
                  <TicketSidebarCollapsible open={planningOpen}>
                  <div className="space-y-1.5 px-4">
                    {ticketPlans.length === 0 ? (
                      <p className="text-caption text-muted-foreground">
                        {t(($) => $.detail.no_plan)}
                      </p>
                    ) : (
                      ticketPlans.map((plan) => {
                        const item = plan.items.find((entry) => entry.ticketId === ticket.id);
                        return (
                          <div
                            key={plan.id}
                            className="flex items-center gap-2 rounded-md border border-border bg-surface px-2 py-1.5"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-caption font-medium">{plan.name}</p>
                              <p className="truncate text-caption text-muted-foreground">
                                {item?.commitment
                                  ? t(($) => $.planning.commitment)
                                  : t(($) => $.planning.candidate)}
                              </p>
                            </div>
                            <button
                              type="button"
                              aria-label={t(($) => $.planning.remove_ticket)}
                              onClick={() => {
                                removePlanItem(plan.id, ticket.id);
                                syncTicket();
                              }}
                              className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                            >
                              <span aria-hidden>×</span>
                            </button>
                          </div>
                        );
                      })
                    )}
                    {addablePlans.length > 0 && (
                      <SidebarDropdown
                        trigger={
                          <>
                            <Plus className="size-3.5 text-muted-foreground" />
                            <span className="text-caption text-muted-foreground">
                              {t(($) => $.detail.add_to_plan)}
                            </span>
                          </>
                        }
                        options={addablePlans.map((plan) => ({
                          value: plan.id,
                          label: plan.name,
                          selected: false,
                        }))}
                        onSelect={(value) => {
                          addPlanItem(value, ticket.id, false);
                          syncTicket();
                        }}
                      />
                    )}
                  </div>
                  </TicketSidebarCollapsible>
                </div>

                <div
                  data-ticket-sidebar-section="execution"
                  style={{ order: sidebar.order.indexOf("execution") }}
                  className={cn(sidebar.hidden.includes("execution") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.execution)}
                    open={executionOpen}
                    onOpenChange={setExecutionOpen}
                  />
                  <TicketSidebarCollapsible open={executionOpen}>
                  <div className="px-4">
                  <div className="flex items-center justify-between text-caption">
                    <span className="text-muted-foreground">
                      {t(($) => $.workbench.issues_progress, {
                        done: progress.done,
                        total: progress.total,
                      })}
                    </span>
                    <span className="text-muted-foreground">{deliveryLabel}</span>
                  </div>
                  {hasFailedIssue && (
                    <p className="mt-2 flex items-center gap-1.5 rounded-md border border-destructive/25 bg-destructive/10 px-2 py-1.5 text-caption text-destructive">
                      <CircleAlert className="size-3.5 shrink-0" />
                      {t(($) => $.detail.execution_risk)}
                    </p>
                  )}
                  {canSplitRequirements && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => openRequirementDialog()}
                      >
                        <Plus />
                        {t(($) => $.detail.requirement_create)}
                      </Button>
                    </div>
                  )}
                  </div>
                  </TicketSidebarCollapsible>
                </div>

                <div
                  data-ticket-sidebar-section="intake"
                  style={{ order: sidebar.order.indexOf("intake") }}
                  className={cn(sidebar.hidden.includes("intake") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.intake_info)}
                    open={intakeOpen}
                    onOpenChange={setIntakeOpen}
                  />
                  <TicketSidebarCollapsible open={intakeOpen}>
                  <div className="space-y-3 px-4">
                    <label className="flex cursor-pointer items-center justify-between gap-2 text-caption">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <Star className="size-3.5 text-brand" />
                        {t(($) => $.detail.core_requirement)}
                      </span>
                      <Switch
                        size="sm"
                        checked={ticket.isCore}
                        onCheckedChange={(checked) => patchTicket({ isCore: checked })}
                      />
                    </label>
                    <div>
                      <label
                        htmlFor="ticket-acceptance-feedback"
                        className="text-caption text-muted-foreground"
                      >
                        {t(($) => $.detail.acceptance_feedback)}
                      </label>
                      {feedbackEditing ? (
                        <div className="mt-1.5 flex min-h-20 flex-col rounded-md border border-input px-3 py-2">
                          <ContentEditor
                            key={`ticket-feedback-${ticket.id}`}
                            ref={feedbackRef}
                            defaultValue={ticket.acceptanceFeedback}
                            placeholder={t(($) => $.detail.acceptance_feedback_placeholder)}
                            ariaLabel={t(($) => $.detail.acceptance_feedback)}
                            onUpdate={(markdown) =>
                              patchTicket({ acceptanceFeedback: markdown })
                            }
                            onUploadFile={uploadTicketEditorFile}
                            disableMentions
                            debounceMs={100}
                            className="min-h-20"
                          />
                        </div>
                      ) : (
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label={t(($) => $.detail.acceptance_feedback)}
                          onClick={() => setFeedbackEditing(true)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              setFeedbackEditing(true);
                            }
                          }}
                          className="mt-1.5 min-h-20 cursor-text rounded-md border border-input px-3 py-2 text-body leading-relaxed text-foreground outline-none transition-colors hover:bg-surface-hover/30 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
                        >
                          {ticket.acceptanceFeedback ? (
                            <ReadonlyContent content={ticket.acceptanceFeedback} />
                          ) : (
                            <span className="text-muted-foreground">
                              {t(($) => $.detail.acceptance_feedback_placeholder)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <div>
                      <span className="text-caption text-muted-foreground">
                        {t(($) => $.detail.actual_launch_time)}
                      </span>
                      <div className="mt-1.5">
                        <DateOnlyPicker
                          value={ticket.actualLaunchedAt ?? null}
                          onChange={(value) =>
                            patchTicket({ actualLaunchedAt: value ?? undefined })
                          }
                          icon={
                            <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
                          }
                          placeholder={t(($) => $.detail.no_launch_date)}
                          emptyLabel={t(($) => $.detail.no_launch_date)}
                        />
                      </div>
                      {surveyDue && (
                        <p className="mt-1.5 text-caption text-muted-foreground">
                          {t(($) => $.detail.survey_due)}: {surveyDue}
                        </p>
                      )}
                    </div>
                  </div>
                  </TicketSidebarCollapsible>
                </div>

                <div
                  data-ticket-sidebar-section="reporter"
                  style={{ order: sidebar.order.indexOf("reporter") }}
                  className={cn(sidebar.hidden.includes("reporter") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.reporter)}
                    open={reporterOpen}
                    onOpenChange={setReporterOpen}
                  />
                  <TicketSidebarCollapsible open={reporterOpen}>
                  <TicketSidebarPropertyGrid>
                    <PropRow label={t(($) => $.detail.reporter)} interactive={false}>
                      <UserRound className="size-3.5 text-muted-foreground" />
                      <span className="truncate">{ticket.reporterName}</span>
                    </PropRow>
                    {ticket.reporterEmail && (
                      <PropRow label={t(($) => $.detail.contact)} interactive={false}>
                        <span className="truncate">{ticket.reporterEmail}</span>
                      </PropRow>
                    )}
                    <PropRow label={t(($) => $.common.source)} interactive={false}>
                      <TicketSourceIcon source={ticket.source} />
                      <span className="truncate">{labels.source[ticket.source]}</span>
                    </PropRow>
                    <PropRow label={t(($) => $.detail.created_at)} interactive={false}>
                      <span className="truncate">{ticket.createdAt}</span>
                    </PropRow>
                    <PropRow label={t(($) => $.detail.updated_at)} interactive={false}>
                      <span className="truncate">{ticket.updatedAt}</span>
                    </PropRow>
                  </TicketSidebarPropertyGrid>
                  </TicketSidebarCollapsible>
                </div>
              </div>
              {sidebar.hidden.length > 0 && (
                <div className="mt-3 px-2">
                  <TicketSidebarSettings
                    {...sidebarSettings}
                    side="top"
                    align="start"
                    trigger={
                      <button
                        type="button"
                        className="flex h-7 max-w-full items-center gap-1.5 rounded-md px-2 text-caption text-muted-foreground transition-colors hover:bg-accent/50"
                      >
                        <EyeOff className="mr-1 size-3.5 shrink-0" />
                        <span className="truncate">
                          {t(($) => $.detail.sidebar_settings.hidden_count, {
                            count: sidebar.hidden.length,
                          })}
                        </span>
                        <span aria-hidden="true" className="text-faint-foreground">
                          ·
                        </span>
                        <span className="shrink-0 font-medium text-foreground">
                          {t(($) => $.detail.sidebar_settings.customize)}
                        </span>
                      </button>
                    }
                  />
                </div>
              )}
              </div>
            </AnimatedRightSidebar>
          </ResizablePanel>
        </ResizablePanelGroup>

        <CreateTicketDialog
          open={fixDialogOpen}
          onOpenChange={setFixDialogOpen}
          defaults={{
            type: "bug",
            title: t(($) => $.detail.online_fix_title, { title: ticket.title }),
            description: t(($) => $.detail.online_fix_description, {
              ticket: `${ticket.ticketNumber} ${ticket.title}`,
            }),
            relatedTicketId: ticket.id,
          }}
          onCreated={(created) => {
            appendTicketEvent(ticket.id, {
              actor: actorName,
              action: "online_fix_created",
              detail: created.ticketNumber,
            });
            syncTicket();
            toast.success(
              t(($) => $.detail.online_fix_created_toast, {
                ticket: created.ticketNumber,
              }),
            );
            navigation.push(ticketPaths.ticketDetail(created.id));
          }}
        />

        <AddRequirementDialog
          open={requirementDialogOpen}
          onOpenChange={setRequirementDialogOpen}
          defaults={{
            ticketId: ticket.id,
            ticketLabel: `${ticket.ticketNumber} ${ticket.title}`,
            defaultProjectId: ticket.projectId,
            initialTitle: requirementDraftTitle,
          }}
          actor={actorName}
          onAdded={(added) => {
            const created = added[0];
            appendTicketEvent(ticket.id, {
              actor: actorName,
              action: "requirement_created",
              detail: added
                .map((requirement) => requirement.linkedIssues[0]?.identifier ?? requirement.title)
                .join(", "),
            });
            syncTicket();
            if (added.length === 1 && created) {
              toast.success(
                t(($) => $.detail.requirement_issue_created_toast, {
                  identifier: created.linkedIssues[0]?.identifier ?? created.title,
                }),
              );
            } else {
              toast.success(
                t(($) => $.detail.requirement_issues_added_toast, { count: added.length }),
              );
            }
          }}
        />
      </div>
    </TicketWorkbenchShell>
  );
}

function RequirementDisplayPopover({
  rowProperties,
  onToggle,
}: {
  rowProperties: RequirementRowProperties;
  onToggle: (property: RequirementRowProperty) => void;
}) {
  const { t } = useT("tickets");
  const keys: RequirementRowProperty[] = ["priority", "dueDate", "assignee"];
  const labelKey: Record<
    RequirementRowProperty,
    "card_priority" | "card_due_date" | "card_assignee"
  > = {
    priority: "card_priority",
    dueDate: "card_due_date",
    assignee: "card_assignee",
  };
  return (
    <Popover>
      <Tooltip>
        <PopoverTrigger
          render={
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label={t(($) => $.display.tooltip)}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </button>
              }
            />
          }
        />
        <TooltipContent side="bottom">{t(($) => $.display.tooltip)}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-56 p-0">
        <div className="space-y-2 px-3 py-2.5">
          {keys.map((key) => (
            <label
              key={key}
              className="flex cursor-pointer items-center justify-between"
            >
              <span className="text-body">{t(($) => $.display[labelKey[key]])}</span>
              <Switch
                size="sm"
                checked={rowProperties[key]}
                onCheckedChange={() => onToggle(key)}
              />
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function RequirementRow({
  requirement,
  rowProperties,
  selected,
  onToggleSelected,
  onRemove,
}: {
  requirement: Requirement;
  rowProperties: RequirementRowProperties;
  selected: boolean;
  onToggleSelected: () => void;
  onRemove: () => void;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const issue = requirement.linkedIssues[0];
  if (!issue) return null;
  const isDone = issue.status === "done" || issue.status === "cancelled";
  const priority = issue.priority ?? requirement.priority ?? "p2";
  const assignee = issue.assignee || requirement.assignee;
  const pr = issue.pullRequest;
  const hasProblem =
    issue.run?.status === "failed" ||
    issue.syncStatus === "failed" ||
    pr?.ci === "failure";

  return (
    <div
      className={cn(
        "group/row flex items-center gap-2.5 px-3 py-2 transition-colors hover:bg-accent/50",
        selected && "bg-accent/30",
      )}
    >
      <div className="group/selection relative flex h-4 w-4 shrink-0 items-center justify-center">
        {rowProperties.priority && (
          <PriorityIcon
            priority={priority}
            className={cn(
              "transition-opacity",
              selected
                ? "opacity-0"
                : "group-hover/row:opacity-0 group-has-[:focus-visible]/selection:opacity-0",
            )}
          />
        )}
        <Checkbox
          checked={selected}
          onCheckedChange={onToggleSelected}
          aria-label={t(($) => $.detail.select_requirement_aria, {
            identifier: issue.identifier,
          })}
          className={cn(
            "absolute inset-0 cursor-pointer border-foreground/20 bg-background transition-[opacity,color,background-color,border-color] duration-100 motion-reduce:transition-none after:-inset-x-1.5 after:-inset-y-2 dark:border-input dark:bg-input/30",
            selected
              ? "opacity-100"
              : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100",
          )}
        />
      </div>
      <IssueStatusIcon status={issue.status} />
      <AppLink
        href={paths
          .workspace(issue.workspaceSlug)
          .issueDetail(
            issueRouteRef({ id: issue.issueId, identifier: issue.identifier }),
          )}
        className="flex min-w-0 flex-1 items-center gap-2.5"
      >
        <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
          {issue.identifier}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-body",
            isDone
              ? "text-muted-foreground"
              : "text-foreground group-hover/row:text-foreground",
          )}
        >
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
      </AppLink>
      {rowProperties.dueDate && requirement.dueDate && (
        <span className="flex shrink-0 items-center gap-1 text-caption tabular-nums text-muted-foreground">
          <CalendarDays className="size-3" />
          {requirement.dueDate.slice(5)}
        </span>
      )}
      {rowProperties.assignee && (
        <span className="flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
          <InitialAvatar name={assignee} size="sm" />
          <span className="hidden truncate lg:inline">{assignee}</span>
        </span>
      )}
      {hasProblem && <CircleAlert className="size-3.5 shrink-0 text-destructive" />}
      <IconButton
        label={t(($) => $.detail.requirement_remove)}
        tooltipSide="bottom"
        size="icon-xs"
        className="shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/row:opacity-100"
        onClick={onRemove}
      >
        <X />
      </IconButton>
    </div>
  );
}

function SidebarDropdown({
  title,
  searchPlaceholder,
  trigger,
  options,
  onSelect,
}: {
  title?: string;
  searchPlaceholder?: string;
  trigger: ReactNode;
  options: { value: string; label: string; selected: boolean; icon?: ReactNode }[];
  onSelect: (value: string) => void;
}) {
  const selected = options.find((option) => option.selected)?.value ?? "";
  return (
    <SearchablePicker
      title={title}
      searchPlaceholder={searchPlaceholder}
      groups={[
        {
          options: options.map((option) => ({
            value: option.value,
            label: option.label,
            icon: option.icon,
          })),
        },
      ]}
      selected={selected}
      onSelect={onSelect}
      trigger={
        <button
          type="button"
          className="-mx-1 inline-flex h-6 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1 text-body text-foreground transition-colors outline-none hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring data-popup-open:bg-accent"
        >
          {trigger}
        </button>
      }
    />
  );
}
