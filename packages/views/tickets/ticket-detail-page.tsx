"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDefaultLayout } from "react-resizable-panels";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import { Textarea } from "@multica/ui/components/ui/textarea";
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
  Check,
  ChevronDown,
  CircleAlert,
  EyeOff,
  FileText,
  FolderKanban,
  GitPullRequest,
  Link2,
  Plus,
  Search,
  SlidersHorizontal,
  SquarePen,
  Star,
  Trash2,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { useAuthStore } from "@multica/core/auth";
import { ticketPaths } from "./routes";
import { normalizeTicketTime } from "./time";
import { AppLink, useNavigation } from "../navigation";
import {
  AnimatedRightSidebar,
  getAnimatedRightSidebarInitialOpen,
  rightSidebarPanelMotionProps,
  useAnimatedRightSidebarState,
} from "../layout/animated-right-sidebar";
import { useLocale, useT } from "../i18n";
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
  PLAN_TONE,
  PriorityIcon,
  RUN_TONE,
  StatusBadge,
  TicketStatusIcon,
  useTicketLabels,
} from "./labels";
import { AddRequirementDialog } from "./components/add-requirement-dialog";
import { SurveyDetailDialog } from "./components/survey-detail-dialog";
import { PlanStatusIcon } from "./plan-icons";
import { CreateTicketDialog } from "./components/create-ticket-dialog";
import {
  getCurrentTicketMember,
  roleHasPermission,
  ticketRoleIsRestrictedNav,
} from "./permissions-data";
import { canEditTicketAssignment, canEditTicketContent } from "./ticket-edit-permissions";
import { TicketCommentCard } from "./components/ticket-comment-card";
import {
  TicketActivityGroup,
  TicketActivityRow,
  TicketActivityStreamRow,
  TicketCommentActivityRow,
} from "./components/ticket-activity-timeline";
import { TicketActionsMenu } from "./components/ticket-actions-menu";
import { TicketPinnedComments } from "./components/ticket-pinned-comments";
import { TicketSubscriptionControl } from "./components/ticket-subscription-control";
import { formatDateOnly, todayDateOnly } from "@multica/core/issues/date";
import { TicketChatDock } from "./components/ticket-chat-dock";
import { TicketThreadMinimap } from "./components/ticket-thread-minimap";
import { useTicketMentionWorkspace } from "./mention-workspace";
import { useViewingTimezone } from "../common/use-viewing-timezone";
import { uploadTicketEditorFile } from "./components/ticket-editor-upload";
import { DateOnlyPicker } from "./components/date-only-picker";
import { DateOnlyPicker as SharedDateOnlyPicker } from "../common/date-only-picker";
import { SearchablePicker } from "./components/searchable-picker";
import {
  assigneeValueFromTicket,
  TicketAssigneePicker,
  type TicketAssigneeValue,
} from "./components/ticket-assignee-picker";
import {
  TicketSidebarSettings,
  useTicketSidebarSections,
  type TicketSidebarSection,
} from "./components/ticket-sidebar-settings";
import { TicketSourceIcon, TicketTypeIcon } from "./components/ticket-icons";
import { ticketPriorityToken } from "./components/view-config";
import { ticketTypesForSource } from "./ticket-type-rules";
import {
  buildTicketActivityStream,
  groupTicketTimeline,
  isTicketCommentActivity,
  sortTicketTimelineItems,
} from "./timeline-groups";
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
  applyTicketMessageDelta,
  findMockTicket,
  findPlan,
  findProject,
  getRequirementStatus,
  listPlans,
  listProjects,
  listRequirements,
  listTickets,
  listTicketIssues,
  MOCK_CURRENT_USER,
  removePlanItem,
  removeRequirement,
  replaceTicketTimeline,
  setTicketArchived,
  setTicketSubscription,
  updateTicket,
} from "./mock-data";
import {
  ticketApi,
  subscribeTicketEvents,
  type TicketSurveyRecordDTO,
} from "./api";
import {
  importCreatedTicket,
  mapTicketActivity,
  mapTicketMessage,
} from "./api-sync";
import type { TeamMember } from "./permissions-data";
import { getIssueProgress } from "./progress";
import { TicketWorkbenchShell } from "./workbench-shell";
import type {
  Requirement,
  Ticket,
  TicketMessage,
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

type RequirementRowProperty = "priority" | "expectedLaunch" | "assignee";
type RequirementRowProperties = Record<RequirementRowProperty, boolean>;
const DEFAULT_REQUIREMENT_ROW_PROPERTIES: RequirementRowProperties = {
  priority: true,
  expectedLaunch: true,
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

const TICKET_SECTION_DIVIDER =
  "[[data-ticket-sidebar-section]:not(:empty)~&]:before:mx-4 [[data-ticket-sidebar-section]:not(:empty)~&]:before:mb-3.5 [[data-ticket-sidebar-section]:not(:empty)~&]:before:block [[data-ticket-sidebar-section]:not(:empty)~&]:before:h-px [[data-ticket-sidebar-section]:not(:empty)~&]:before:bg-border [[data-ticket-sidebar-section]:not(:empty)~&]:before:content-['']";

// Internal delivery modules hidden from ordinary business submitters.
const BUSINESS_HIDDEN_SIDEBAR_SECTIONS: readonly TicketSidebarSection[] = [
  "workflow",
  "execution",
  "reporter",
];

function formatTicketTimestamp(
  value: string,
  locale: string,
  timeZone: string,
): string {
  const date = new Date(normalizeTicketTime(value));
  if (Number.isNaN(date.getTime())) return value;
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: "medium",
    timeStyle: "short",
  };
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(date);
  }
}

export function TicketDetailPage({ ticketId }: { ticketId: string }) {
  const { t } = useT("tickets");
  const { t: tLayout } = useT("layout");
  const locale = useLocale();
  const viewingTimezone = useViewingTimezone();
  const navigation = useNavigation();
  const labels = useTicketLabels();
  const user = useAuthStore((state) => state.user);
  const actorName = user?.name || user?.email || MOCK_CURRENT_USER;
  const currentTicketMember = getCurrentTicketMember({
    id: user?.id,
    name: user?.name,
    email: user?.email,
  });
  const canSubmitTicket = roleHasPermission(
    currentTicketMember?.role,
    "submit_ticket",
  );
  const [ticket, setTicket] = useState<Ticket | undefined>(() => findMockTicket(ticketId));
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: "ticket-detail-sidebar-layout" });
  const {
    open: sidebarOpen,
    panelRef: sidebarPanelRef,
    contentRef: sidebarContentRef,
    toggle: toggleSidebarPanel,
    handleResize: handleSidebarResize,
  } = useAnimatedRightSidebarState(
    getAnimatedRightSidebarInitialOpen(true, defaultLayout),
  );
  const toggleSidebar = () => {
    toggleSidebarPanel();
  };
  const [comment, setComment] = useState("");
  const [requirementsCollapsed, setRequirementsCollapsed] = useState(false);
  const [selectedRequirementIds, setSelectedRequirementIds] = useState<Set<string>>(new Set());
  const [requirementRowProperties, setRequirementRowProperties] = useState<RequirementRowProperties>(
    readRequirementRowProperties,
  );
  const [requirementDialogOpen, setRequirementDialogOpen] = useState(false);
  const [fixDialogOpen, setFixDialogOpen] = useState(false);
  const [deferDialogOpen, setDeferDialogOpen] = useState(false);
  const [deferReason, setDeferReason] = useState("");
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [planQuery, setPlanQuery] = useState("");
  const [launchDialogOpen, setLaunchDialogOpen] = useState(false);
  const [launchDate, setLaunchDate] = useState("");
  const [surveyDialogOpen, setSurveyDialogOpen] = useState(false);
  const [surveyRecord, setSurveyRecord] = useState<TicketSurveyRecordDTO | null>(null);
  const [requirementDraftTitle, setRequirementDraftTitle] = useState("");
  const [timelineFilter, setTimelineFilter] = useState<"all" | "comments" | "activity">("all");
  // Per-session activity fold overrides, matching Issues' timeline behavior.
  const [expandedActivityIds, setExpandedActivityIds] = useState<Set<string>>(() => new Set());
  const [collapsedActivityIds, setCollapsedActivityIds] = useState<Set<string>>(() => new Set());
  const [showOlderActivityIds, setShowOlderActivityIds] = useState<Set<string>>(() => new Set());
  const [preservedActivityIds, setPreservedActivityIds] = useState<Set<string>>(() => new Set());
  const [propertiesOpen, setPropertiesOpen] = useState(true);
  const [workflowOpen, setWorkflowOpen] = useState(true);
  const [executionOpen, setExecutionOpen] = useState(true);
  const [intakeOpen, setIntakeOpen] = useState(true);
  const [reporterOpen, setReporterOpen] = useState(false);
  const sidebar = useTicketSidebarSections();
  const titleWrapRef = useRef<HTMLDivElement>(null);
  const commentRef = useRef<ContentEditorRef>(null);
  const descriptionRef = useRef<ContentEditorRef>(null);
  const [descriptionEditing, setDescriptionEditing] = useState(false);
  const [commentComposerActive, setCommentComposerActive] = useState(false);
  const [scrollContainerEl, setScrollContainerEl] = useState<HTMLDivElement | null>(null);
  const followTimelineRef = useRef(false);
  const mentionWorkspaceId = useTicketMentionWorkspace();

  const isTimelineNearBottom = (list: HTMLDivElement) =>
    list.scrollHeight - list.scrollTop - list.clientHeight <= 160;
  const scrollTimelineToEnd = useCallback(
    (smooth = false) => {
      const list = scrollContainerEl;
      if (!list) return;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (!list.isConnected) return;
          if (smooth && typeof list.scrollTo === "function") {
            list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
          } else {
            list.scrollTop = list.scrollHeight;
          }
        });
      });
    },
    [scrollContainerEl],
  );
  useEffect(() => {
    const list = scrollContainerEl;
    if (!list) return;
    followTimelineRef.current = isTimelineNearBottom(list);
    const onScroll = () => {
      followTimelineRef.current = isTimelineNearBottom(list);
    };
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => list.removeEventListener("scroll", onScroll);
  }, [scrollContainerEl]);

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

  const ticketEventId = ticket?.id ?? ticketId;
  const ticketEventRef = ticket?.ticketNumber || ticket?.id || ticketId;
  useEffect(() => {
    let disposed = false;
    let refreshSeq = 0;
    const refreshTicket = () => {
      const seq = ++refreshSeq;
      void Promise.all([
        ticketApi.getTicket(ticketEventRef),
        ticketApi.getTimeline(ticketEventRef),
      ])
        .then(([dto, timeline]) => {
          if (disposed || seq !== refreshSeq) return;
          importCreatedTicket(dto);
          const next = replaceTicketTimeline(
            ticketEventRef,
            timeline.messages.map(mapTicketMessage),
            timeline.activities.map(mapTicketActivity),
          );
          const updated = next ?? findMockTicket(ticketEventRef);
          if (updated) setTicket(updated);
          if (followTimelineRef.current) scrollTimelineToEnd();
        })
        .catch(() => {
          // The next refresh or manual reload reconciles the thread.
        });
    };
    const unsubscribe = subscribeTicketEvents({
      onEvent: (event) => {
        if (
          event.event !== "ticket:updated" &&
          event.event !== "ticket_message:updated" &&
          event.event !== "ticket_message:delta"
        ) {
          return;
        }
        if (event.data.ticket_id !== ticketEventId) return;
        if (event.event === "ticket_message:delta") {
          const next = applyTicketMessageDelta(
            ticketEventRef,
            event.data.message_id,
            event.data.body,
          );
          if (next) {
            setTicket(next);
            if (followTimelineRef.current) scrollTimelineToEnd();
          } else {
            // The pending reply has not reached the local timeline yet; fetch
            // it now so later deltas can be applied incrementally.
            refreshTicket();
          }
          return;
        }
        refreshTicket();
      },
    });
    const handleFocus = () => refreshTicket();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") refreshTicket();
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [scrollTimelineToEnd, ticketEventId, ticketEventRef, scrollContainerEl]);

  const openRequirementDialog = (draftTitle = "") => {
    setRequirementDraftTitle(draftTitle);
    setRequirementDialogOpen(true);
  };

  useEffect(() => {
    setTicket(findMockTicket(ticketId));
    setDescriptionEditing(false);
    setCommentComposerActive(false);
    setTimelineFilter("all");
    setExpandedActivityIds(new Set());
    setCollapsedActivityIds(new Set());
    setShowOlderActivityIds(new Set());
    setPreservedActivityIds(new Set());
  }, [ticketId]);

  useEffect(() => {
    if (descriptionEditing) descriptionRef.current?.focus();
  }, [descriptionEditing]);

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

  const canEditContent = canEditTicketContent(
    ticket,
    currentTicketMember,
    user,
  );
  const canEditPendingAssignment = canEditTicketAssignment(
    ticket,
    currentTicketMember,
    user,
  );
  const projectOptions = listProjects().filter(
    (item) => item.status !== "archived",
  );
  const canChangeStatus = roleHasPermission(
    currentTicketMember?.role,
    "review_ticket",
  );
  const isBusinessRole = currentTicketMember?.role === "business";
  const canUseAgentChat =
    !ticketRoleIsRestrictedNav(currentTicketMember?.role) ||
    ticket.status === "pending";
  const readonlyDateLabel = (
    value: string | undefined,
    placeholder: string,
    withYear = false,
  ) => (
    <span className="inline-flex min-w-0 items-center gap-1.5 px-1 -mx-1 text-label text-foreground">
      <CalendarDays className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      {value ? (
        <span className="truncate">
          {formatDateOnly(
            value,
            {
              month: "short",
              day: "numeric",
              ...(withYear ? { year: "numeric" as const } : {}),
            },
            locale,
          )}
        </span>
      ) : (
        <span className="truncate text-muted-foreground">{placeholder}</span>
      )}
    </span>
  );

  const patchTicket = (patch: Partial<Ticket>) => {
    const updated = updateTicket(ticket.id, patch);
    if (updated) setTicket(updated);
  };

  const focusTicketTitle = () => {
    if (!canEditContent) return;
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

  const changeTicketExpectedLaunchedAt = (value: string) => {
    if (!canEditContent) return;
    if (!ticket || value === (ticket.expectedLaunchedAt ?? "")) return;
    updateTicket(ticket.id, { expectedLaunchedAt: value || undefined });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: { fields: ["expected_launched_at"], values: { expected_launched_at: value } },
    });
    syncTicket();
  };

  const changeTicketActualLaunchedAt = (value: string) => {
    if (!canChangeStatus) return;
    if (!ticket || value === (ticket.actualLaunchedAt ?? "")) return;
    updateTicket(ticket.id, { actualLaunchedAt: value || undefined });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: {
        fields: ["actual_launched_at"],
        values: { actual_launched_at: value },
      },
    });
    syncTicket();
  };

  const changeTicketPriority = (priority: TicketPriority) => {
    if (!canEditContent) return;
    if (!ticket || priority === ticket.priority) return;
    updateTicket(ticket.id, { priority });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: { fields: ["priority"], values: { priority } },
    });
    syncTicket();
  };

  const changeTicketAgent = (next: TicketAssigneeValue) => {
    if (!canEditContent) return;
    if (!ticket) return;
    const nextAgentId = next.type === "agent" ? next.id ?? "" : "";
    const nextAgentName = next.type === "agent" ? next.name : "";
    if ((ticket.agentId ?? "") === nextAgentId) return;
    updateTicket(ticket.id, {
      agentId: nextAgentId,
      agentName: nextAgentName,
    });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: {
        fields: ["agent"],
        values: { agent: nextAgentName },
      },
    });
    syncTicket();
  };

  const changeTicketProject = (projectId: string) => {
    if (!canEditPendingAssignment) return;
    if (!ticket) return;
    const nextProjectId = projectId || undefined;
    if ((ticket.projectId ?? undefined) === nextProjectId) return;
    const nextProject = nextProjectId ? findProject(nextProjectId) : undefined;
    updateTicket(ticket.id, { projectId: nextProjectId });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: {
        fields: ["project_id"],
        values: {
          project_id: nextProjectId ?? "",
          project: nextProject?.name ?? "",
        },
      },
    });
    syncTicket();
  };

  const changeTicketAssignee = (next: TicketAssigneeValue) => {
    if (!canEditPendingAssignment) return;
    if (!ticket) return;
    if (next.type === "agent") {
      changeTicketAgent(next);
      return;
    }
    const nextAssignee = next.type === "none" ? "未分配" : next.name;
    const nextAssigneeType = next.type === "member" ? "member" : "none";
    const nextMemberId = next.type === "member" ? next.id : undefined;
    if (
      nextAssignee === ticket.assignee &&
      (ticket.assigneeType ?? "none") === nextAssigneeType &&
      (ticket.assigneeMemberId ?? "") === (nextMemberId ?? "")
    ) {
      return;
    }
    updateTicket(ticket.id, {
      assignee: nextAssignee,
      assigneeType: nextAssigneeType,
      assigneeMemberId: nextMemberId,
    });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: {
        fields: ["assignee"],
        values: { assignee: next.type === "none" ? "" : nextAssignee },
      },
    });
    syncTicket();
  };

  const changeTicketType = (type: TicketType) => {
    if (!canEditContent) return;
    if (!ticket || type === ticket.type) return;
    updateTicket(ticket.id, { type });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: { fields: ["type"], values: { type } },
    });
    syncTicket();
  };

  const ensureSidebarOpen = () => {
    const panel = sidebarPanelRef.current;
    if (panel?.isCollapsed()) {
      toggleSidebarPanel();
    }
  };

  const locateSidebar = () => {
    ensureSidebarOpen();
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
    ensureSidebarOpen();
    setPlanQuery("");
    setPlanDialogOpen(true);
  };

  const changeStatus = (
    next: TicketStatus,
    options?: { reason?: string; launchDate?: string },
  ) => {
    if (!canChangeStatus) return;
    if (next === ticket.status) return;
    const launchDate = options?.launchDate?.trim() ?? "";
    if (next === "launched" && !ticket.actualLaunchedAt && !launchDate) {
      setLaunchDate(todayDateOnly());
      setLaunchDialogOpen(true);
      return;
    }
    const deferReason = options?.reason?.trim() ?? "";
    if (
      next === "deferred" &&
      !deferReason &&
      !ticket.acceptanceFeedback.trim()
    ) {
      setDeferReason("");
      setDeferDialogOpen(true);
      return;
    }
    updateTicket(ticket.id, {
      status: next,
      ...(next === "launched" && launchDate
        ? { actualLaunchedAt: launchDate }
        : {}),
      ...(next === "deferred" && deferReason
        ? { acceptanceFeedback: deferReason }
        : {}),
    });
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
        at: new Date().toISOString(),
      });
    }
    syncTicket();
    toast.success(t(($) => $.detail.status_changed, { status: labels.status[next] }));
  };

  const submitDefer = () => {
    const reason = deferReason.trim();
    if (!reason) {
      toast.error(t(($) => $.detail.defer_required));
      return;
    }
    changeStatus("deferred", { reason });
    setDeferDialogOpen(false);
    setDeferReason("");
  };

  const openSurveyDetail = () => {
    void ticketApi
      .getTicketSurveyRecord(ticketEventRef)
      .then((result) => {
        if (result.item) {
          setSurveyRecord(result.item);
          setSurveyDialogOpen(true);
        } else {
          toast.error(t(($) => $.detail.survey_not_available));
        }
      })
      .catch(() => {
        toast.error(t(($) => $.detail.survey_not_available));
      });
  };

  const submitLaunch = () => {
    const date = launchDate.trim();
    if (!date) return;
    changeStatus("launched", { launchDate: date });
    setLaunchDialogOpen(false);
    setLaunchDate("");
  };

  const archiveCurrentTicket = () => {
    if (!ticket || !canChangeStatus) return;
    const updated = setTicketArchived(ticket.id, true, currentTicketMember?.id);
    if (!updated) return;
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: {
        fields: ["archived_at"],
        values: { archived_at: updated.archivedAt ?? "" },
      },
    });
    syncTicket();
    toast.success(t(($) => $.actions.archived_toast));
    navigation.push(ticketPaths.tickets());
  };

  const unarchiveCurrentTicket = () => {
    if (!ticket || !canChangeStatus) return;
    const updated = setTicketArchived(ticket.id, false, currentTicketMember?.id);
    if (!updated) return;
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "field_changed",
      meta: { fields: ["archived_at"], values: { archived_at: "" } },
    });
    syncTicket();
    toast.success(t(($) => $.actions.unarchived_toast));
  };

  const togglePlan = (planId: string) => {
    const plan = findPlan(planId);
    const removing = ticket.planIds.includes(planId);
    if (removing) {
      removePlanItem(planId, ticket.id);
    } else {
      addPlanItem(planId, ticket.id, false);
    }
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: removing ? "field_changed" : "planned",
      detail: plan?.name,
      meta: {
        fields: removing ? ["plans"] : undefined,
        plan_id: planId,
        plan_name: plan?.name,
        reason: plan?.name,
      },
    });
    syncTicket();
  };

  const submitComment = () => {
    const pending = commentRef.current?.flushPendingUpdate?.();
    const body = (
      pending ??
      commentRef.current?.getMarkdown() ??
      comment
    ).trim();
    if (!body) return;
    // Keep the previously trailing activity block expanded (with its summary
    // header) instead of collapsing it now that a comment sits below it.
    preserveTrailingActivity();
    addTicketMessage(ticket.id, {
      author: "support",
      authorName: actorName,
      body,
      at: new Date().toISOString(),
    });
    appendTicketEvent(ticket.id, {
      actor: actorName,
      action: "comment",
    });
    commentRef.current?.clearContent();
    setComment("");
    syncTicket();
    followTimelineRef.current = true;
    scrollTimelineToEnd();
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

  const isDeferred = ticket.status === "deferred";
  const canSplitRequirements =
    !isBusinessRole &&
    ticket.status !== "pending" &&
    ticket.status !== "deferred";
  const surveyDue = ticket.actualLaunchedAt ? addDaysIso(ticket.actualLaunchedAt, 14) : "";

  const deliveryLabel =
    progress.delivery === "all_done"
      ? t(($) => $.detail.delivery_all_done)
      : progress.delivery === "partial"
        ? t(($) => $.detail.delivery_partial)
        : progress.delivery === "in_progress"
          ? t(($) => $.detail.delivery_in_progress)
          : t(($) => $.detail.delivery_not_started);

  const plans = listPlans();
  const ticketPlans = ticket.planIds
    .map((planId) => findPlan(planId))
    .filter((plan): plan is NonNullable<typeof plan> => Boolean(plan));
  const planSearch = planQuery.trim().toLowerCase();
  const filteredPlans = plans.filter(
    (plan) =>
      !planSearch ||
      plan.name.toLowerCase().includes(planSearch) ||
      plan.objective.toLowerCase().includes(planSearch),
  );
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
  const showRequirementsSection =
    !isBusinessRole &&
    !isDeferred &&
    ticket.status !== "pending" &&
    (canSplitRequirements || requirements.length > 0);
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
  const activityEvents = ticket.activities.filter(
    (activity) => !isTicketCommentActivity(activity),
  );
  const topLevelComments = ticket.messages.filter(
    (message) => !message.parentId && !message.deletedAt,
  );
  const commentMessages = ticket.messages.filter((message) => !message.deletedAt);
  const showTimelineFilter =
    topLevelComments.length > 0 && activityEvents.length > 0;
  const effectiveTimelineFilter = showTimelineFilter ? timelineFilter : "all";
  const activityTabCount = activityEvents.length + commentMessages.length;
  const timelineItems = sortTicketTimelineItems([
    ...activityEvents.map((activity) => ({
      kind: "activity" as const,
      id: activity.id,
      at: activity.at,
      activity,
    })),
    ...topLevelComments.map((message) => ({
      kind: "comment" as const,
      id: message.id,
      at: message.at,
      message,
    })),
  ]);
  const activityStreamItems = buildTicketActivityStream(
    activityEvents,
    commentMessages,
  );
  const isEmptyTimeline =
    effectiveTimelineFilter === "all"
      ? timelineItems.length === 0
      : effectiveTimelineFilter === "comments"
        ? topLevelComments.length === 0
        : activityStreamItems.length === 0;
  const toggleSubscription = () => {
    if (!ticket) return;
    const updated = setTicketSubscription(ticket.id, !ticket.subscribed, {
      name: actorName,
      email: user?.email ?? undefined,
      avatarUrl: user?.avatar_url ?? undefined,
    });
    if (updated) setTicket(updated);
  };
  const toggleSubscriber = (member: TeamMember, subscribed: boolean) => {
    if (!ticket) return;
    const updated = setTicketSubscription(
      ticket.id,
      subscribed,
      {
        name: actorName,
        email: user?.email ?? undefined,
        avatarUrl: user?.avatar_url ?? undefined,
      },
      {
        id: member.id,
        name: member.name,
        email: member.email,
        avatarUrl: member.avatarUrl,
      },
    );
    if (updated) setTicket(updated);
  };
  const jumpToComment = (messageId: string) => {
    setTimelineFilter("all");
    // Wait two frames so switching from Activity back to All has committed
    // and the comment card exists before scrolling to it.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document
          .getElementById(`comment-${messageId}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
  };
  const timelineGroups =
    effectiveTimelineFilter === "all" ? groupTicketTimeline(timelineItems) : [];
  const trailingTimelineGroup =
    effectiveTimelineFilter === "all" ? timelineGroups[0] : undefined;
  const trailingActivityGroupId =
    trailingTimelineGroup?.type === "activities"
      ? trailingTimelineGroup.id
      : null;

  const toggleActivityBlock = (id: string, currentlyExpanded: boolean) => {
    if (currentlyExpanded) {
      setCollapsedActivityIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      setExpandedActivityIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } else {
      setExpandedActivityIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      setCollapsedActivityIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };
  const showOlderActivities = (id: string) => {
    setShowOlderActivityIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };
  const preserveTrailingActivity = () => {
    if (!trailingActivityGroupId) return;
    setPreservedActivityIds((prev) => {
      if (prev.has(trailingActivityGroupId)) return prev;
      const next = new Set(prev);
      next.add(trailingActivityGroupId);
      return next;
    });
  };

  const sourceTypes = ticketTypesForSource(ticket.source);
  const typeOptions: TicketType[] = sourceTypes.includes(ticket.type)
    ? sourceTypes
    : [ticket.type, ...sourceTypes];

  const emptySidebarSections = new Set<TicketSidebarSection>();
  const hideDeliverySections =
    ticket.status === "pending" ||
    ticket.status === "accepted" ||
    ticket.status === "scheduled" ||
    ticket.status === "in_progress" ||
    ticket.status === "launched";
  const stateHiddenSidebarSections: TicketSidebarSection[] =
    ticket.status === "pending" ||
    ticket.status === "accepted" ||
    ticket.status === "scheduled" ||
    ticket.status === "in_progress" ||
    ticket.status === "launched"
      ? ["workflow", "execution", "intake"]
      : [];
  if (isDeferred) {
    emptySidebarSections.add("execution");
  }

  const renderCommentCard = (message: TicketMessage) => (
    <TicketCommentCard
      key={message.id}
      ticketId={ticket.id}
      message={message}
      replies={ticket.messages.filter(
        (item) => item.parentId === message.id,
      )}
      actorName={actorName}
      onChanged={syncTicket}
      onCreateRequirement={
        isBusinessRole
          ? undefined
          : (draftTitle) => openRequirementDialog(draftTitle)
      }
      mentionWorkspaceId={mentionWorkspaceId}
    />
  );

  const sidebarSettings = {
    order: sidebar.order,
    hidden: sidebar.hidden,
    emptySections: emptySidebarSections,
    onOrderChange: sidebar.setOrder,
    onHiddenChange: sidebar.setHidden,
    onReset: sidebar.reset,
    customized: sidebar.customized,
    unavailableSections:
      isBusinessRole || stateHiddenSidebarSections.length > 0
        ? [
            ...(isBusinessRole ? BUSINESS_HIDDEN_SIDEBAR_SECTIONS : []),
            ...stateHiddenSidebarSections,
          ]
        : undefined,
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
        <div className="@container relative flex h-full min-w-0 flex-col">
          <BreadcrumbHeader
            segments={[
              { href: ticketPaths.tickets(), label: t(($) => $.nav.tickets) },
              ...(project && !isDeferred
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
                  onPriorityChange={changeTicketPriority}
                  onAssigneeChange={changeTicketAssignee}
                  onLocateSidebar={locateSidebar}
                  onViewTasks={viewTasks}
                  onViewPlanning={viewPlanning}
                  onOpenFixTicket={
                    ticket.status === "launched" && canSubmitTicket
                      ? () => setFixDialogOpen(true)
                      : undefined
                  }
                  onArchive={
                    canChangeStatus && !ticket.archivedAt
                      ? archiveCurrentTicket
                      : undefined
                  }
                  onUnarchive={
                    canChangeStatus && ticket.archivedAt
                      ? unarchiveCurrentTicket
                      : undefined
                  }
                  canEditContent={canEditContent}
                  canChangeStatus={canChangeStatus}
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
          <div
            ref={setScrollContainerEl}
            className="@container relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]"
          >
              <div
                className={cn(
                  READING_COLUMN,
                  "flex min-h-full flex-col px-[var(--space-sm,0.75rem)] py-[var(--space-lg,1.5rem)] md:px-[max(3.5rem,var(--space-xl,2rem))] md:py-[var(--space-xl,2rem)]",
                )}
              >
                <div id="ticket-description-section">
                <div data-mc="issue-title" ref={titleWrapRef}>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      {canEditContent ? (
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
                              meta: { fields: ["title"] },
                            });
                            syncTicket();
                          }}
                        />
                      ) : (
                        <h1 className="text-display-sm leading-snug font-semibold text-foreground">
                          {ticket.title}
                        </h1>
                      )}
                    </div>
                    {ticket.isCore && (
                      <StatusBadge tone="brand" className="mt-1.5 shrink-0">
                        <Star className="size-3" />
                        {t(($) => $.detail.core_requirement)}
                      </StatusBadge>
                    )}
                  </div>
                </div>

                {ticket.archivedAt && (
                  <div
                    data-mc="ticket-archived-banner"
                    className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3 text-caption text-muted-foreground"
                  >
                    <span>{t(($) => $.detail.archived_banner)}</span>
                    {canChangeStatus && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={unarchiveCurrentTicket}
                      >
                        {t(($) => $.detail.unarchive)}
                      </Button>
                    )}
                  </div>
                )}

                {descriptionEditing && canEditContent ? (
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
                ) : canEditContent ? (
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
                ) : (
                  <div
                    aria-label={t(($) => $.detail.description_label)}
                    className="mt-5 min-h-16 rounded-md text-body leading-relaxed text-foreground"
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
                </div>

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
                    <button
                      type="button"
                      onClick={openSurveyDetail}
                      className="cursor-pointer rounded-lg border border-border bg-surface p-4 text-left transition-colors hover:border-brand/30 hover:bg-accent/30 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <span className="block text-caption font-medium text-muted-foreground">
                        {t(($) => $.detail.survey_due)}
                      </span>
                      <span className="mt-1.5 block text-body font-medium tabular-nums text-foreground">
                        {surveyDue}
                      </span>
                      <span className="mt-1 block text-caption text-muted-foreground">
                        {t(($) => $.detail.survey_window_hint)}
                      </span>
                    </button>
                  </section>
                )}

                {showRequirementsSection && (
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
                              expectedLaunchedAt={ticket.expectedLaunchedAt}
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
                                count: topLevelComments.length,
                              },
                              {
                                value: "activity" as const,
                                label: t(($) => $.detail.timeline_activity),
                                count: activityTabCount,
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
                    <TicketSubscriptionControl
                      subscribers={ticket.subscribers ?? []}
                      subscribed={Boolean(ticket.subscribed)}
                      onToggle={toggleSubscription}
                      onToggleMember={toggleSubscriber}
                    />
                  </div>

                  <TicketPinnedComments
                    messages={pinnedMessages}
                    onJump={jumpToComment}
                  />

                  {isEmptyTimeline ? (
                    <p className="mt-4 text-body text-muted-foreground">
                      {t(($) => $.detail.conversation_empty)}
                    </p>
                  ) : effectiveTimelineFilter === "all" ? (
                    <div className="mt-4 space-y-3">
                      {timelineGroups.map((group) =>
                        group.type === "comment" ? (
                          renderCommentCard(group.item.message)
                        ) : (
                          <TicketActivityGroup
                            key={group.id}
                            activities={group.activities}
                            isTrailing={group.id === trailingActivityGroupId}
                            preserveExpanded={preservedActivityIds.has(group.id)}
                            ticketPriority={ticket.priority}
                            manuallyExpanded={expandedActivityIds.has(group.id)}
                            manuallyCollapsed={collapsedActivityIds.has(group.id)}
                            showOlder={showOlderActivityIds.has(group.id)}
                            onToggle={(currentlyExpanded) =>
                              toggleActivityBlock(group.id, currentlyExpanded)
                            }
                            onToggleShowOlder={() => showOlderActivities(group.id)}
                          />
                        ),
                      )}
                    </div>
                  ) : effectiveTimelineFilter === "comments" ? (
                    <div className="mt-4 space-y-3">
                      {timelineItems.map((item) =>
                        item.kind === "comment"
                          ? renderCommentCard(item.message)
                          : null,
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 flex flex-col" data-activity-stream>
                      {activityStreamItems.map((item, index) => (
                        <TicketActivityStreamRow
                          key={`${item.kind}:${item.id}`}
                          first={index === 0}
                          last={index === activityStreamItems.length - 1}
                        >
                          {item.kind === "comment" ? (
                            <TicketCommentActivityRow
                              message={item.message}
                              onJump={jumpToComment}
                            />
                          ) : (
                            <TicketActivityRow
                              activity={item.activity}
                              ticketPriority={ticket.priority}
                            />
                          )}
                        </TicketActivityStreamRow>
                      ))}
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
                          mentionWorkspaceId={mentionWorkspaceId}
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
          <TicketThreadMinimap
            ticket={ticket}
            scrollContainerEl={scrollContainerEl}
            onJumpComment={jumpToComment}
            tasks={
              showRequirementsSection && requirements.length > 0
                ? {
                    done: requirementsDone,
                    total: requirements.length,
                    label: t(($) => $.detail.requirements),
                    onJump: viewTasks,
                  }
                : undefined
            }
            className="absolute bottom-0 right-3 top-12 hidden @xl:flex"
          />
          {canUseAgentChat && (
            <TicketChatDock
              ticketId={ticket.id}
              ticketRef={ticket.ticketNumber || ticket.id}
              ticketTitle={ticket.title}
              ticketStatus={ticket.status}
              canReplyToCollection={canEditContent}
              defaultAgentId={
                ticket.agentId ||
                (ticket.assigneeType === "agent" ? ticket.assigneeAgentId : undefined)
              }
            />
          )}
          </div>
          </ResizablePanel>

          <ResizableHandle />
          <ResizablePanel
            id="sidebar"
            {...rightSidebarPanelMotionProps}
            defaultSize={sidebarOpen ? 320 : 0}
            minSize={260}
            maxSize={420}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            panelRef={sidebarPanelRef}
            onResize={handleSidebarResize}
          >
            <AnimatedRightSidebar open={sidebarOpen} contentRef={sidebarContentRef}>
              <div data-mc="issue-properties" className="px-2 pt-2.5 pb-4">
              <div className="relative">
                <TicketSidebarSettings
                  {...sidebarSettings}
                  trigger={
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      label={t(($) => $.detail.sidebar_settings.open)}
                      className="absolute top-0.5 right-2.5 z-10 text-muted-foreground data-popup-open:bg-accent data-popup-open:text-foreground"
                    >
                      <SlidersHorizontal />
                    </IconButton>
                  }
                />
              </div>
              <div className="flex flex-col gap-4 [overflow-anchor:none] [&>*]:flow-root">
                <div
                  data-ticket-sidebar-section="properties"
                  style={{ order: sidebar.order.indexOf("properties") }}
                  className={cn(TICKET_SECTION_DIVIDER, sidebar.hidden.includes("properties") && "hidden")}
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
                      t(($) => $.detail.related_project),
                      t(($) => $.common.assignee),
                      t(($) => $.common.priority),
                      t(($) => $.common.type),
                      t(($) => $.detail.core_requirement),
                      ...((!isBusinessRole &&
                      !isDeferred &&
                      ticket.status !== "pending") ||
                      (isBusinessRole && ticketPlans.length > 0)
                        ? [t(($) => $.detail.planning)]
                        : []),
                      ...(ticket.status === "launched"
                        ? [t(($) => $.detail.actual_launch_time)]
                        : []),
                    ]}
                  >
                    <PropRow label={t(($) => $.common.status)}>
                      {canChangeStatus ? (
                        <SidebarDropdown
                          title={t(($) => $.common.status)}
                          searchPlaceholder={t(($) => $.detail.search_status)}
                          trigger={
                            <>
                              <TicketStatusIcon status={ticket.status} />
                              <span className="truncate">{labels.status[ticket.status]}</span>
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
                      ) : (
                        <span className="-mx-1 inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden rounded-xs px-1 text-label text-foreground">
                          <TicketStatusIcon status={ticket.status} />
                          <span className="truncate">{labels.status[ticket.status]}</span>
                        </span>
                      )}
                    </PropRow>
                    <PropRow label={t(($) => $.detail.related_project)}>
                      <SidebarDropdown
                        title={t(($) => $.detail.related_project)}
                        searchPlaceholder={t(($) => $.detail.search_project)}
                        disabled={!canEditPendingAssignment}
                        trigger={
                          <span
                            className="inline-flex min-w-0 max-w-full items-center gap-1.5"
                            title={project?.name ?? t(($) => $.common.no_project)}
                          >
                            <FolderKanban className="size-3.5 shrink-0 text-muted-foreground" />
                            <span className="truncate text-label text-foreground">
                              {project?.name ?? t(($) => $.common.no_project)}
                            </span>
                          </span>
                        }
                        options={[
                          {
                            value: "",
                            label: t(($) => $.common.no_project),
                            selected: !ticket.projectId,
                            icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
                          },
                          ...projectOptions.map((item) => ({
                            value: item.id,
                            label: item.name,
                            selected: item.id === ticket.projectId,
                            icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
                          })),
                        ]}
                        onSelect={changeTicketProject}
                      />
                    </PropRow>
                    <PropRow label={t(($) => $.common.assignee)}>
                      <TicketAssigneePicker
                        value={assigneeValueFromTicket(ticket)}
                        onChange={changeTicketAssignee}
                        allowUnassigned
                        includeAgents={false}
                        disabled={!canEditPendingAssignment}
                        placeholder={t(($) => $.common.unassigned)}
                        searchPlaceholder={t(($) => $.detail.search_assignee)}
                        triggerVariant="inline"
                      />
                    </PropRow>
                    <PropRow label={t(($) => $.common.priority)}>
                      <SidebarDropdown
                        title={t(($) => $.common.priority)}
                        disabled={!canEditContent}
                        trigger={
                          <>
                            <PriorityIcon priority={ticket.priority} />
                            <span className="truncate">{labels.priority[ticket.priority]}</span>
                          </>
                        }
                        options={(["p0", "p1", "p2", "p3"] as TicketPriority[]).map((priority) => ({
                          value: priority,
                          label: labels.priority[priority],
                          selected: priority === ticket.priority,
                          icon: <PriorityIcon priority={priority} />,
                        }))}
                        onSelect={(value) => {
                          changeTicketPriority(value as TicketPriority);
                        }}
                      />
                    </PropRow>
                    <PropRow label={t(($) => $.common.type)}>
                      <SidebarDropdown
                        title={t(($) => $.common.type)}
                        disabled={!canEditContent}
                        trigger={
                          <>
                            <TicketTypeIcon type={ticket.type} />
                            <span className="truncate">{labels.type[ticket.type]}</span>
                          </>
                        }
                        options={typeOptions.map((type) => ({
                          value: type,
                          label: labels.type[type],
                          selected: type === ticket.type,
                          icon: <TicketTypeIcon type={type} />,
                        }))}
                        onSelect={(value) => {
                          changeTicketType(value as TicketType);
                        }}
                      />
                    </PropRow>
                    <PropRow label={t(($) => $.detail.core_requirement)}>
                      <span className="flex min-w-0 items-center gap-2">
                        <Star className="size-3.5 shrink-0 text-brand" />
                        <Switch
                          size="sm"
                          aria-label={t(($) => $.detail.core_requirement)}
                          checked={ticket.isCore}
                          disabled={!canChangeStatus}
                          onCheckedChange={(checked) => {
                            if (!canChangeStatus) return;
                            patchTicket({ isCore: checked });
                          }}
                        />
                      </span>
                    </PropRow>
                    {!isBusinessRole &&
                      !isDeferred &&
                      ticket.status !== "pending" && (
                        <PropRow label={t(($) => $.detail.planning)}>
                          <button
                            type="button"
                            onClick={() => {
                              setPlanQuery("");
                              setPlanDialogOpen(true);
                            }}
                            className="-mx-1 inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-xs px-1 text-label text-foreground transition-colors outline-none hover:bg-accent/30 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            {ticketPlans.length > 0 ? (
                              <>
                                <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
                                <span
                                  className="truncate"
                                  title={ticketPlans
                                    .map((plan) => plan.name)
                                    .join("、")}
                                >
                                  {ticketPlans
                                    .map((plan) => plan.name)
                                    .join("、")}
                                </span>
                              </>
                            ) : (
                              <>
                                <Plus className="size-3.5 shrink-0 text-muted-foreground" />
                                <span className="truncate text-muted-foreground">
                                  {t(($) => $.detail.add_to_plan)}
                                </span>
                              </>
                            )}
                          </button>
                        </PropRow>
                      )}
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
                    {isBusinessRole && ticketPlans.length > 0 && (
                      <PropRow label={t(($) => $.detail.planning)}>
                        <span
                          className="truncate"
                          title={ticketPlans.map((plan) => plan.name).join("、")}
                        >
                          {ticketPlans.map((plan) => plan.name).join("、")}
                        </span>
                      </PropRow>
                    )}
                    <PropRow label={t(($) => $.detail.expected_launch_time)}>
                      {canEditContent ? (
                        <SharedDateOnlyPicker
                          value={ticket.expectedLaunchedAt || null}
                          onChange={(value) => changeTicketExpectedLaunchedAt(value ?? "")}
                          icon={<CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />}
                          placeholder={t(($) => $.detail.no_expected_launch_time)}
                          emptyLabel={t(($) => $.detail.no_expected_launch_time)}
                          minDate={todayDateOnly()}
                          showYear
                        />
                      ) : (
                        readonlyDateLabel(
                          ticket.expectedLaunchedAt || undefined,
                          t(($) => $.detail.no_expected_launch_time),
                          true,
                        )
                      )}
                    </PropRow>
                    {ticket.status === "launched" && (
                      <PropRow label={t(($) => $.detail.actual_launch_time)}>
                        {canChangeStatus ? (
                          <SharedDateOnlyPicker
                            value={ticket.actualLaunchedAt || null}
                            onChange={(value) =>
                              changeTicketActualLaunchedAt(value ?? "")
                            }
                            icon={
                              <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
                            }
                            placeholder={t(($) => $.detail.no_launch_date)}
                            emptyLabel={t(($) => $.detail.no_launch_date)}
                            showYear
                          />
                        ) : (
                          readonlyDateLabel(
                            ticket.actualLaunchedAt || undefined,
                            t(($) => $.detail.no_launch_date),
                            true,
                          )
                        )}
                      </PropRow>
                    )}
                  </TicketSidebarPropertyGrid>
                  </TicketSidebarCollapsible>
                </div>

                {!isBusinessRole &&
                ticket.status !== "pending" &&
                ticket.status !== "accepted" &&
                ticket.status !== "scheduled" &&
                ticket.status !== "in_progress" &&
                ticket.status !== "launched" && (
                <div
                  data-ticket-sidebar-section="workflow"
                  style={{ order: sidebar.order.indexOf("workflow") }}
                  className={cn(TICKET_SECTION_DIVIDER, sidebar.hidden.includes("workflow") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.workflow_actions)}
                    open={workflowOpen}
                    onOpenChange={setWorkflowOpen}
                  />
                  <TicketSidebarCollapsible open={workflowOpen}>
                  <div className="px-4">
                  <div className="flex flex-wrap gap-1.5">
                    {canChangeStatus && (
                      <>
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
                      </>
                    )}
                    {ticket.status === "launched" && canSubmitTicket && (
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
                )}

                {!isBusinessRole && !isDeferred && !hideDeliverySections && (
                <div
                  data-ticket-sidebar-section="execution"
                  style={{ order: sidebar.order.indexOf("execution") }}
                  className={cn(TICKET_SECTION_DIVIDER, sidebar.hidden.includes("execution") && "hidden")}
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
                )}

                {!hideDeliverySections && (
                <div
                  data-ticket-sidebar-section="intake"
                  style={{ order: sidebar.order.indexOf("intake") }}
                  className={cn(TICKET_SECTION_DIVIDER, sidebar.hidden.includes("intake") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.intake_info)}
                    open={intakeOpen}
                    onOpenChange={setIntakeOpen}
                  />
                  <TicketSidebarCollapsible open={intakeOpen}>
                  <div className="space-y-3 px-4">
                    {!isDeferred && (
                    <div>
                      <span className="text-caption text-muted-foreground">
                        {t(($) => $.detail.actual_launch_time)}
                      </span>
                      <div className="mt-1.5">
                        {canChangeStatus ? (
                          <DateOnlyPicker
                            value={ticket.actualLaunchedAt ?? null}
                            onChange={(value) =>
                              changeTicketActualLaunchedAt(value ?? "")
                            }
                            icon={
                              <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
                            }
                            placeholder={t(($) => $.detail.no_launch_date)}
                            emptyLabel={t(($) => $.detail.no_launch_date)}
                          />
                        ) : (
                          readonlyDateLabel(
                            ticket.actualLaunchedAt || undefined,
                            t(($) => $.detail.no_launch_date),
                          )
                        )}
                      </div>
                      {surveyDue && (
                        <p className="mt-1.5 text-caption text-muted-foreground">
                          {t(($) => $.detail.survey_due)}: {surveyDue}
                        </p>
                      )}
                    </div>
                    )}
                  </div>
                  </TicketSidebarCollapsible>
                </div>
                )}

                {!isBusinessRole && (
                <div
                  data-ticket-sidebar-section="reporter"
                  style={{ order: sidebar.order.indexOf("reporter") }}
                  className={cn(TICKET_SECTION_DIVIDER, sidebar.hidden.includes("reporter") && "hidden")}
                >
                  <TicketSidebarSectionHeader
                    title={t(($) => $.detail.reporter_info)}
                    open={reporterOpen}
                    onOpenChange={setReporterOpen}
                  />
                  <TicketSidebarCollapsible open={reporterOpen}>
                  <TicketSidebarPropertyGrid>
                    <PropRow label={t(($) => $.detail.reporter)} interactive={false}>
                      <InitialAvatar
                        name={ticket.reporterName || "?"}
                        className="size-5 shrink-0 text-micro"
                      />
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
                      <time
                        dateTime={normalizeTicketTime(ticket.createdAt)}
                        className="truncate tabular-nums"
                      >
                        {formatTicketTimestamp(ticket.createdAt, locale, viewingTimezone)}
                      </time>
                    </PropRow>
                    <PropRow label={t(($) => $.detail.updated_at)} interactive={false}>
                      <time
                        dateTime={normalizeTicketTime(ticket.updatedAt)}
                        className="truncate tabular-nums"
                      >
                        {formatTicketTimestamp(ticket.updatedAt, locale, viewingTimezone)}
                      </time>
                    </PropRow>
                  </TicketSidebarPropertyGrid>
                  </TicketSidebarCollapsible>
                </div>
                )}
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

        <Dialog
          open={deferDialogOpen}
          onOpenChange={(open) => {
            setDeferDialogOpen(open);
            if (!open) setDeferReason("");
          }}
        >
          <DialogContent
            showCloseButton={false}
            className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-md"
          >
            <DialogHeader className="border-b border-border/60 px-5 py-4">
              <DialogTitle className="text-body font-semibold text-foreground">
                {t(($) => $.detail.defer_dialog_title)}
              </DialogTitle>
              <DialogDescription className="text-caption leading-relaxed text-muted-foreground">
                {t(($) => $.detail.defer_dialog_desc)}
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitDefer();
              }}
            >
              <div className="space-y-2 px-5 py-4">
                <label
                  htmlFor="ticket-defer-reason"
                  className="block text-caption font-medium text-foreground"
                >
                  {t(($) => $.detail.defer_reason_label)}
                </label>
                <Textarea
                  id="ticket-defer-reason"
                  autoFocus
                  value={deferReason}
                  onChange={(event) => setDeferReason(event.target.value)}
                  placeholder={t(($) => $.detail.defer_reason_placeholder)}
                  aria-label={t(($) => $.detail.defer_reason_label)}
                  className="min-h-24 resize-y"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-border/60 px-5 py-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDeferDialogOpen(false);
                    setDeferReason("");
                  }}
                >
                  {t(($) => $.common.cancel)}
                </Button>
                <Button type="submit" size="sm" disabled={!deferReason.trim()}>
                  {t(($) => $.detail.defer_confirm)}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <CreateTicketDialog
          open={fixDialogOpen && canSubmitTicket}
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


        <Dialog
          open={planDialogOpen}
          onOpenChange={(open) => {
            setPlanDialogOpen(open);
            if (!open) setPlanQuery("");
          }}
        >
          <DialogContent
            showCloseButton={false}
            className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
          >
            <DialogHeader className="border-b border-border/60 px-5 py-4">
              <DialogTitle className="text-body font-semibold text-foreground">
                {t(($) => $.detail.select_plan_title)}
              </DialogTitle>
              <DialogDescription className="text-caption leading-relaxed text-muted-foreground">
                {t(($) => $.detail.select_plan_desc)}
              </DialogDescription>
            </DialogHeader>
            <div className="border-b border-border/60 px-5 py-3">
              <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 focus-within:border-foreground/25">
                <Search className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  value={planQuery}
                  onChange={(event) => setPlanQuery(event.target.value)}
                  placeholder={t(($) => $.detail.select_plan_search)}
                  aria-label={t(($) => $.detail.select_plan_search)}
                  autoFocus
                  className="w-full bg-transparent text-caption text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {filteredPlans.length === 0 ? (
                <p className="px-3 py-8 text-center text-caption text-muted-foreground">
                  {t(($) => $.planning.empty_list)}
                </p>
              ) : (
                filteredPlans.map((plan) => {
                  const selected = ticket.planIds.includes(plan.id);
                  const item = plan.items.find(
                    (entry) => entry.ticketId === ticket.id,
                  );
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => togglePlan(plan.id)}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                        selected
                          ? "border-brand/40 bg-brand/5"
                          : "border-transparent hover:bg-accent/50",
                      )}
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-xs border",
                          selected
                            ? "border-brand bg-brand text-brand-foreground"
                            : "border-border bg-background",
                        )}
                      >
                        {selected && <Check className="size-3" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-label font-medium text-foreground">
                            {plan.name}
                          </span>
                          <StatusBadge tone={PLAN_TONE[plan.status]}>
                            <PlanStatusIcon
                              status={plan.status}
                              className="size-3"
                            />
                            {labels.planStatus[plan.status]}
                          </StatusBadge>
                        </span>
                        <span className="mt-1 flex items-center gap-1.5 text-caption text-muted-foreground">
                          <CalendarDays className="size-3.5 shrink-0" />
                          <span className="truncate">
                            {plan.startDate || t(($) => $.planning.no_start_date)}
                            {" – "}
                            {plan.endDate || t(($) => $.planning.no_end_date)}
                          </span>
                        </span>
                        {plan.objective && (
                          <span className="mt-1 line-clamp-2 block text-caption text-muted-foreground">
                            {plan.objective}
                          </span>
                        )}
                      </span>
                      {selected && item && (
                        <span className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 text-micro text-muted-foreground">
                          {item.commitment
                            ? t(($) => $.planning.commitment)
                            : t(($) => $.planning.candidate)}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-border/60 px-5 py-3">
              <span className="min-w-0 truncate text-caption text-muted-foreground">
                {ticketPlans.length > 0
                  ? ticketPlans.map((plan) => plan.name).join("、")
                  : t(($) => $.detail.no_plan)}
              </span>
              <Button
                type="button"
                size="sm"
                onClick={() => setPlanDialogOpen(false)}
              >
                {t(($) => $.common.done)}
              </Button>
            </div>
          </DialogContent>
        </Dialog>


        <Dialog
          open={launchDialogOpen}
          onOpenChange={(open) => {
            setLaunchDialogOpen(open);
            if (!open) setLaunchDate("");
          }}
        >
          <DialogContent
            showCloseButton={false}
            className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-md"
          >
            <DialogHeader className="border-b border-border/60 px-5 py-4">
              <DialogTitle className="text-body font-semibold text-foreground">
                {t(($) => $.detail.action_launch)}
              </DialogTitle>
              <DialogDescription className="text-caption leading-relaxed text-muted-foreground">
                {t(($) => $.detail.launch_dialog_desc)}
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitLaunch();
              }}
            >
              <div className="space-y-2 px-5 py-4">
                <span className="block text-caption font-medium text-foreground">
                  {t(($) => $.detail.actual_launch_time)}
                </span>
                <SharedDateOnlyPicker
                  value={launchDate || null}
                  onChange={(value) => setLaunchDate(value ?? "")}
                  icon={
                    <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
                  }
                  placeholder={t(($) => $.detail.no_launch_date)}
                  emptyLabel={t(($) => $.detail.no_launch_date)}
                  showYear
                  triggerRender={
                    <button
                      type="button"
                      aria-label={t(($) => $.detail.actual_launch_time)}
                      className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-3 text-left text-body text-foreground transition-colors outline-none hover:bg-surface-hover focus-visible:border-foreground/25"
                    />
                  }
                  trigger={
                    <>
                      <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
                      <span
                        className={
                          launchDate
                            ? "truncate"
                            : "truncate text-muted-foreground"
                        }
                      >
                        {launchDate
                          ? formatDateOnly(
                              launchDate,
                              {
                                year: "numeric",
                                month: "short",
                                day: "numeric",
                              },
                              locale,
                            ) || launchDate
                          : t(($) => $.detail.no_launch_date)}
                      </span>
                    </>
                  }
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-border/60 px-5 py-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLaunchDialogOpen(false);
                    setLaunchDate("");
                  }}
                >
                  {t(($) => $.common.cancel)}
                </Button>
                <Button type="submit" size="sm" disabled={!launchDate.trim()}>
                  {t(($) => $.common.confirm)}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>


        <SurveyDetailDialog
          record={surveyRecord}
          open={surveyDialogOpen}
          onOpenChange={setSurveyDialogOpen}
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
  const keys: RequirementRowProperty[] = ["priority", "expectedLaunch", "assignee"];
  const labelKey: Record<
    RequirementRowProperty,
    "card_priority" | "card_expected_launch" | "card_assignee"
  > = {
    priority: "card_priority",
    expectedLaunch: "card_expected_launch",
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
  expectedLaunchedAt,
  rowProperties,
  selected,
  onToggleSelected,
  onRemove,
}: {
  requirement: Requirement;
  expectedLaunchedAt?: string;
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
        href={ticketPaths.ticketTaskDetail(issue.identifier || issue.issueId)}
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
      {rowProperties.expectedLaunch && (
        <span className="flex shrink-0 items-center gap-1 text-caption tabular-nums text-muted-foreground">
          <CalendarDays className="size-3" />
          {expectedLaunchedAt
            ? expectedLaunchedAt.slice(5)
            : t(($) => $.detail.no_expected_launch_time)}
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
  disabled = false,
}: {
  title?: string;
  searchPlaceholder?: string;
  trigger: ReactNode;
  options: { value: string; label: string; selected: boolean; icon?: ReactNode }[];
  onSelect: (value: string) => void;
  disabled?: boolean;
}) {
  if (disabled) {
    return (
      <span className="-mx-1 inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden rounded-xs px-1 text-label text-foreground">
        {trigger}
      </span>
    );
  }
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
          className="-mx-1 inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-xs px-1 text-label text-foreground transition-colors outline-none hover:bg-accent/30 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring data-popup-open:bg-accent"
        >
          {trigger}
        </button>
      }
    />
  );
}
