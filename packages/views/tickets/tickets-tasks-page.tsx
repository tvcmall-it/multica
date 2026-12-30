"use client";

import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import {
  CalendarDays,
  ChevronRight,
  FolderKanban,
  Layers,
  ListTodo,
  Milestone,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useAuthStore } from "@multica/core/auth";
import { formatDateOnly } from "@multica/core/issues/date";
import { ticketPaths as paths } from "./routes";
import { updateTicketTaskStatus } from "./api";
import { AppLink, useNavigation } from "../navigation";
import { useLocale, useT, useTimeAgo } from "../i18n";
import {
  CollectionPageHeader,
  CollectionPageState,
  CollectionScopeItems,
  CollectionSearch,
} from "../layout/collection-page";
import {
  InitialAvatar,
  IssueStatusIcon,
  PriorityIcon,
  useTicketLabels,
} from "./labels";
import {
  findPlan,
  listExecutionIssues,
  listPlans,
  MOCK_CURRENT_USER,
} from "./mock-data";
import { normalizeTicketTime } from "./time";
import { TicketWorkbenchShell } from "./workbench-shell";
import {
  TaskFilterChipsBar,
  TaskFilterMenu,
  useTaskFilterContext,
} from "./components/task-filter";
import {
  createEmptyTaskFilterState,
  matchesTaskFilter,
  type TaskFilterItem,
  type TaskFilterState,
} from "./components/task-filter-model";
import { TaskDisplayControls } from "./components/task-display-controls";
import { TicketTaskPreview } from "./components/ticket-task-preview";
import {
  DEFAULT_TASK_CARD_PROPERTIES,
  type TaskCardProperties,
  type TaskSortBy,
  type TaskSortDirection,
  type TaskSwimlaneGrouping,
  type TaskTableGrouping,
  type TaskViewMode,
} from "./components/task-view-config";
import type { IssueStatus, Ticket, TicketPriority } from "./types";

type TaskScope = "all" | "my_work" | "working" | "subscribed";

interface TaskRow extends TaskFilterItem {
  key: string;
}

const TaskPreviewContext = createContext<((row: TaskRow) => void) | null>(null);

function handleTaskLinkClick(
  row: TaskRow,
  event: MouseEvent<HTMLAnchorElement>,
  openPreview: ((row: TaskRow) => void) | null,
) {
  if (
    !openPreview ||
    row.issue.status !== "todo" ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  openPreview(row);
}

function planNamesForTicket(ticket: Ticket): string[] {
  const plans = listPlans();
  const names: string[] = [];
  const seen = new Set<string>();
  for (const planId of ticket.planIds) {
    const plan = findPlan(planId);
    if (plan && !seen.has(plan.name)) {
      seen.add(plan.name);
      names.push(plan.name);
    }
  }
  for (const plan of plans) {
    if (
      !names.includes(plan.name) &&
      plan.items.some(
        (item) => item.ticketId === ticket.id || item.ticketId === ticket.ticketNumber,
      )
    ) {
      names.push(plan.name);
    }
  }
  return names;
}

const TASK_STATUS_ORDER: IssueStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "done",
  "cancelled",
];

const PRIORITY_RANK: Record<TicketPriority, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

function sortTaskRows(
  rows: TaskRow[],
  sortBy: TaskSortBy,
  direction: TaskSortDirection,
): TaskRow[] {
  const sign = direction === "asc" ? 1 : -1;
  const time = (raw: string | undefined) =>
    raw ? Date.parse(normalizeTicketTime(raw)) || 0 : 0;
  return [...rows].sort((a, b) => {
    let diff = 0;
    switch (sortBy) {
      case "created":
        diff = time(a.ticket.createdAt) - time(b.ticket.createdAt);
        break;
      case "priority":
        diff =
          (a.issue.priority ? PRIORITY_RANK[a.issue.priority] : 4) -
          (b.issue.priority ? PRIORITY_RANK[b.issue.priority] : 4);
        break;
      case "expected_launch":
        diff = (a.ticket.expectedLaunchedAt || "9999-12-31").localeCompare(
          b.ticket.expectedLaunchedAt || "9999-12-31",
        );
        break;
      case "title":
        diff = a.issue.title.localeCompare(b.issue.title);
        break;
      case "updated":
      default:
        diff =
          time(a.issue.lastSyncedAt || a.ticket.updatedAt) -
          time(b.issue.lastSyncedAt || b.ticket.updatedAt);
        break;
    }
    if (diff !== 0) return diff * sign;
    return a.issue.identifier.localeCompare(b.issue.identifier);
  });
}

function parseScope(value: string | null): TaskScope {
  return value === "my_work" || value === "working" || value === "subscribed"
    ? value
    : "all";
}

/**
 * Ticket tasks page. Tasks are the Multica issues linked under tickets across
 * the workbench; the page mirrors the Issues board/list surface while keeping
 * navigation inside the ticket module.
 */
export function TicketsTasksPage() {
  const { t } = useT("tickets");
  const user = useAuthStore((state) => state.user);
  const { searchParams, push } = useNavigation();
  const scope = parseScope(searchParams.get("view"));
  const currentUserName = user?.name || user?.email || MOCK_CURRENT_USER;
  const currentUserEmail = user?.email ?? "";
  const currentUserFallbackName = user ? undefined : MOCK_CURRENT_USER;

  const [previewTask, setPreviewTask] = useState<TaskRow | null>(null);
  const openTaskPreview = useCallback((row: TaskRow) => {
    setPreviewTask(row);
  }, []);
  const closeTaskPreview = useCallback(() => setPreviewTask(null), []);
  const [statusOverrides, setStatusOverrides] = useState<
    Record<string, IssueStatus>
  >({});
  const moveTask = useCallback(
    async (row: TaskRow, status: IssueStatus) => {
      const { issue } = row;
      if (issue.status === status) return;
      if (!issue.workspaceId) {
        toast.error(t(($) => $.tasks.move_failed));
        return;
      }
      setStatusOverrides((current) => ({
        ...current,
        [issue.issueId]: status,
      }));
      try {
        await updateTicketTaskStatus(issue.issueId, issue.workspaceId, status);
      } catch (error) {
        setStatusOverrides((current) => {
          const next = { ...current };
          delete next[issue.issueId];
          return next;
        });
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : t(($) => $.tasks.move_failed),
        );
      }
    },
    [t],
  );
  const [view, setView] = useState<TaskViewMode>("board");
  const [sortBy, setSortBy] = useState<TaskSortBy>("updated");
  const [sortDirection, setSortDirection] = useState<TaskSortDirection>("desc");
  const [showLinkedIssues, setShowLinkedIssues] = useState(true);
  const [swimlaneGrouping, setSwimlaneGrouping] =
    useState<TaskSwimlaneGrouping>("status");
  const [tableGrouping, setTableGrouping] = useState<TaskTableGrouping>("none");
  const [hiddenStatuses, setHiddenStatuses] = useState<IssueStatus[]>([]);
  const [cardProperties, setCardProperties] = useState<TaskCardProperties>(() => ({
    ...DEFAULT_TASK_CARD_PROPERTIES,
  }));
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<TaskFilterState>(() =>
    createEmptyTaskFilterState(),
  );
  const filterContext = useTaskFilterContext();

  const allRows = useMemo<TaskRow[]>(
    () =>
      listExecutionIssues().map(({ ticket, issue }) => {
        const statusOverride = statusOverrides[issue.issueId];
        return {
          key: `${ticket.id}:${issue.id}`,
          ticket,
          issue:
            statusOverride && statusOverride !== issue.status
              ? { ...issue, status: statusOverride }
              : issue,
          planNames: planNamesForTicket(ticket),
        };
      }),
    [statusOverrides],
  );

  const scopedRows = useMemo(() => {
    return allRows.filter(({ ticket, issue }) => {
      if (scope === "my_work") {
        // Match the logged-in user by id when the snapshot carries the member
        // reference, falling back to the display name/email for older rows.
        const names = new Set(
          [user?.name, user?.email, currentUserFallbackName].filter(Boolean),
        );
        const matchesById =
          Boolean(user?.id) &&
          Boolean(issue.assigneeId) &&
          issue.assigneeId === user?.id &&
          (issue.assigneeType === "member" || !issue.assigneeType);
        if (!matchesById && !names.has(issue.assignee)) return false;
      } else if (scope === "working") {
        if (issue.run?.status !== "running" && issue.run?.status !== "queued") {
          return false;
        }
      } else if (scope === "subscribed") {
        const subscribedByMember = (ticket.subscribers ?? []).some(
          (subscriber) =>
            (currentUserEmail && subscriber.email === currentUserEmail) ||
            subscriber.name === currentUserName,
        );
        if (!ticket.subscribed && !subscribedByMember) return false;
      }
      return true;
    });
  }, [
    allRows,
    currentUserEmail,
    currentUserFallbackName,
    currentUserName,
    scope,
    user?.email,
    user?.id,
    user?.name,
  ]);

  const visibleRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = scopedRows.filter((row) => {
      const { ticket, issue } = row;
      if (!matchesTaskFilter(row, filters, filterContext)) return false;
      if (!needle) return true;
      return [
        issue.identifier,
        issue.title,
        issue.projectName,
        issue.assignee,
        ticket.ticketNumber,
        ticket.title,
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
    return sortTaskRows(filtered, sortBy, sortDirection);
  }, [filterContext, filters, query, scopedRows, sortBy, sortDirection]);

  const scopeLabel =
    scope === "my_work"
      ? t(($) => $.nav.my_work)
      : scope === "working"
        ? t(($) => $.nav.running)
        : scope === "subscribed"
          ? t(($) => $.nav.subscribed)
          : t(($) => $.nav.all_tasks);

  const toggleStatusVisibility = (status: IssueStatus, visible: boolean) => {
    setHiddenStatuses((current) =>
      visible
        ? current.filter((item) => item !== status)
        : current.includes(status)
          ? current
          : [...current, status],
    );
  };

  const toggleCardProperty = (
    key: keyof TaskCardProperties,
    visible: boolean,
  ) => {
    setCardProperties((current) => ({ ...current, [key]: visible }));
  };

  const resetFilters = () => {
    setFilters(createEmptyTaskFilterState());
    setQuery("");
  };

  const goScope = (next: TaskScope) => {
    push(next === "all" ? paths.ticketsTasks() : `${paths.ticketsTasks()}?view=${next}`);
  };

  return (
    <TicketWorkbenchShell active="tickets">
      <TaskPreviewContext.Provider value={openTaskPreview}>
      <div className="flex min-h-0 flex-1 flex-col">
        <CollectionPageHeader
          icon={ListTodo}
          title={scopeLabel}
          menu={
            <CollectionScopeItems
              value={scope}
              options={[
                {
                  value: "all",
                  label: t(($) => $.nav.all_tasks),
                  count: allRows.length,
                },
                { value: "my_work", label: t(($) => $.nav.my_work) },
                { value: "working", label: t(($) => $.nav.running) },
                { value: "subscribed", label: t(($) => $.nav.subscribed) },
              ]}
              onChange={(value) => goScope(value)}
            />
          }
          tools={
            <>
              <TaskFilterMenu
                filters={filters}
                onChange={setFilters}
                tasks={allRows}
              />
              <CollectionSearch
                value={query}
                onChange={setQuery}
                label={t(($) => $.tasks.search_placeholder)}
              />
            </>
          }
          actions={
            <TaskDisplayControls
              viewMode={view}
              onViewModeChange={setView}
              sortBy={sortBy}
              onSortByChange={setSortBy}
              sortDirection={sortDirection}
              onSortDirectionChange={setSortDirection}
              showLinkedIssues={showLinkedIssues}
              onShowLinkedIssuesChange={setShowLinkedIssues}
              swimlaneGrouping={swimlaneGrouping}
              onSwimlaneGroupingChange={setSwimlaneGrouping}
              tableGrouping={tableGrouping}
              onTableGroupingChange={setTableGrouping}
              hiddenStatuses={hiddenStatuses}
              onToggleStatus={toggleStatusVisibility}
              cardProperties={cardProperties}
              onToggleCardProperty={toggleCardProperty}
            />
          }
        />

        <TaskFilterChipsBar
          filters={filters}
          onChange={setFilters}
          tasks={allRows}
        />

        {allRows.length === 0 ? (
          <CollectionPageState
            icon={ListTodo}
            title={t(($) => $.tasks.empty)}
            description={t(($) => $.tasks.empty_desc)}
          />
        ) : visibleRows.length === 0 ? (
          <CollectionPageState
            icon={ListTodo}
            title={t(($) => $.tasks.empty_filtered_title)}
            description={t(($) => $.tasks.empty_filtered_desc)}
            actions={
              <Button size="sm" variant="outline" onClick={resetFilters}>
                {t(($) => $.common.reset)}
              </Button>
            }
          />
        ) : view === "board" ? (
          <TaskBoardView
            rows={visibleRows}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
            onMoveTask={moveTask}
          />
        ) : view === "list" ? (
          <TaskListView
            rows={visibleRows}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
          />
        ) : view === "table" ? (
          <TaskTableView
            rows={visibleRows}
            grouping={tableGrouping}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
          />
        ) : (
          <TaskSwimlaneView
            rows={visibleRows}
            grouping={swimlaneGrouping}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
          />
        )}
      </div>
      <TicketTaskPreview task={previewTask} onClose={closeTaskPreview} />
      </TaskPreviewContext.Provider>
    </TicketWorkbenchShell>
  );
}

function TaskBoardView({
  rows,
  hiddenStatuses = [],
  showLinkedIssues = true,
  cardProperties = DEFAULT_TASK_CARD_PROPERTIES,
  onMoveTask,
}: {
  rows: TaskRow[];
  hiddenStatuses?: IssueStatus[];
  showLinkedIssues?: boolean;
  cardProperties?: TaskCardProperties;
  onMoveTask?: (row: TaskRow, status: IssueStatus) => void;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [overStatus, setOverStatus] = useState<IssueStatus | null>(null);

  const handleDrop = (event: DragEvent<HTMLDivElement>, status: IssueStatus) => {
    event.preventDefault();
    const key = event.dataTransfer.getData("text/plain") || draggingKey;
    const row = rows.find((item) => item.key === key);
    setDraggingKey(null);
    setOverStatus(null);
    if (row && onMoveTask) onMoveTask(row, status);
  };

  return (
    <div
      data-board-scroller=""
      className="flex min-h-0 flex-1 gap-4 overflow-x-auto p-2"
    >
      {TASK_STATUS_ORDER.filter((status) => !hiddenStatuses.includes(status)).map((status) => {
        const columnRows = rows.filter((row) => row.issue.status === status);
        const isOver = overStatus === status;
        return (
          <div
            key={status}
            data-mc="board-column"
            data-status={status}
            className={cn(
              "group/column relative flex min-w-[220px] flex-1 shrink-0 flex-col rounded-board-column bg-board-column p-2 transition-shadow duration-150 motion-reduce:transition-none",
              isOver && "ring-2 ring-brand/30",
            )}
            onDragOver={
              onMoveTask
                ? (event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    if (overStatus !== status) setOverStatus(status);
                  }
                : undefined
            }
            onDragLeave={
              onMoveTask
                ? (event) => {
                    if (
                      !event.currentTarget.contains(
                        event.relatedTarget as Node | null,
                      )
                    ) {
                      setOverStatus((current) =>
                        current === status ? null : current,
                      );
                    }
                  }
                : undefined
            }
            onDrop={onMoveTask ? (event) => handleDrop(event, status) : undefined}
          >
            <div className="mb-2 flex items-center justify-between gap-2 px-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <IssueStatusIcon status={status} />
                <span className="truncate text-body font-medium">
                  {labels.issueStatus[status]}
                </span>
                <span className="shrink-0 rounded-full bg-background px-1.5 py-0.5 text-micro font-medium tabular-nums text-muted-foreground">
                  {columnRows.length}
                </span>
              </div>
            </div>
            <div className="relative min-h-[200px] flex-1 rounded-lg">
              <div
                className={cn(
                  "absolute inset-0 overflow-y-auto rounded-lg p-1 transition-colors",
                  isOver ? "bg-accent/60" : "",
                )}
              >
                {columnRows.length === 0 ? (
                  <p className="py-8 text-center text-caption text-muted-foreground">
                    {t(($) => $.tasks.empty_column)}
                  </p>
                ) : (
                  columnRows.map((row, index) => (
                    <div
                      key={row.key}
                      className={
                        index === 0
                          ? undefined
                          : "pt-[var(--space-xs,0.5rem)]"
                      }
                    >
                      <TaskBoardCard
                        row={row}
                        showLinkedIssues={showLinkedIssues}
                        cardProperties={cardProperties}
                        dragging={draggingKey === row.key}
                        onDragStart={
                          onMoveTask
                            ? (event) => {
                                setDraggingKey(row.key);
                                event.dataTransfer.setData("text/plain", row.key);
                                event.dataTransfer.effectAllowed = "move";
                              }
                            : undefined
                        }
                        onDragEnd={
                          onMoveTask
                            ? () => {
                                setDraggingKey(null);
                                setOverStatus(null);
                              }
                            : undefined
                        }
                      />
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TaskBoardCard({
  row,
  showLinkedIssues = true,
  cardProperties = DEFAULT_TASK_CARD_PROPERTIES,
  dragging = false,
  onDragStart,
  onDragEnd,
}: {
  row: TaskRow;
  showLinkedIssues?: boolean;
  cardProperties?: TaskCardProperties;
  dragging?: boolean;
  onDragStart?: (event: DragEvent<HTMLAnchorElement>) => void;
  onDragEnd?: () => void;
}) {
  const { ticket, issue, planNames = [] } = row;
  const timeAgo = useTimeAgo();
  const locale = useLocale();
  const openPreview = useContext(TaskPreviewContext);
  const expectedLaunchLabel = ticket.expectedLaunchedAt
    ? formatDateOnly(
        ticket.expectedLaunchedAt,
        { month: "short", day: "numeric" },
        locale,
      )
    : "";

  return (
    <AppLink
      href={paths.ticketTaskDetail(issue.identifier || issue.issueId)}
      onClick={(event) => handleTaskLinkClick(row, event, openPreview)}
      data-mc="task-board-card"
      data-status={issue.status}
      draggable={Boolean(onDragStart)}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn(
        "group/card block rounded-board-card border-[0.5px] border-board-card-border bg-board-card py-[var(--board-card-padding-y,var(--space-sm,0.75rem))] px-[var(--board-card-padding-x,0.625rem)] shadow-board-card transition-colors outline-none hover:border-foreground/15 hover:bg-board-card-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring",
        dragging && "opacity-30",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {cardProperties.priority && issue.priority && (
            <PriorityIcon priority={issue.priority} />
          )}
          <span className="truncate text-caption tabular-nums text-muted-foreground">
            {issue.identifier}
          </span>
        </div>
        {showLinkedIssues && cardProperties.ticket && (
          <span className="inline-flex min-w-0 shrink-0 items-center gap-1 truncate text-micro text-muted-foreground">
            <ListTodo className="size-3 shrink-0" />
            <span className="truncate">{ticket.ticketNumber}</span>
          </span>
        )}
      </div>

      <p className="mt-1 line-clamp-2 text-body leading-snug font-medium cjk:leading-normal">
        {issue.title}
      </p>

      {cardProperties.description && issue.description && (
        <p className="mt-1 line-clamp-2 text-caption leading-snug text-muted-foreground">
          {issue.description}
        </p>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {cardProperties.project && (
          <CardChip>
            <FolderKanban className="size-3" />
            <span className="truncate">{issue.projectName}</span>
          </CardChip>
        )}
        {cardProperties.planning &&
          planNames.map((planName) => (
            <CardChip key={planName}>
              <Milestone className="size-3" />
              <span className="truncate" title={planName} data-mc="task-plan-chip">
                {planName}
              </span>
            </CardChip>
          ))}
        {cardProperties.version && issue.versionName && (
          <CardChip>
            <Layers className="size-3" />
            <span className="truncate">{issue.versionName}</span>
          </CardChip>
        )}
        {cardProperties.expectedLaunch && expectedLaunchLabel && (
          <CardChip>
            <CalendarDays className="size-3" />
            <span className="truncate tabular-nums">{expectedLaunchLabel}</span>
          </CardChip>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        {cardProperties.assignee ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
            <InitialAvatar name={issue.assignee} size="sm" />
            <span className="truncate">{issue.assignee}</span>
          </span>
        ) : (
          <span />
        )}
        {issue.lastSyncedAt && (
          <span className="shrink-0 text-micro tabular-nums text-muted-foreground">
            {timeAgo(normalizeTicketTime(issue.lastSyncedAt))}
          </span>
        )}
      </div>
    </AppLink>
  );
}

function TaskListView({
  rows,
  hiddenStatuses = [],
  showLinkedIssues = true,
  cardProperties = DEFAULT_TASK_CARD_PROPERTIES,
}: {
  rows: TaskRow[];
  hiddenStatuses?: IssueStatus[];
  showLinkedIssues?: boolean;
  cardProperties?: TaskCardProperties;
}) {
  const labels = useTicketLabels();
  const [collapsed, setCollapsed] = useState<Set<IssueStatus>>(new Set());
  const statuses = TASK_STATUS_ORDER.filter(
    (status) =>
      !hiddenStatuses.includes(status) &&
      rows.some((row) => row.issue.status === status),
  );

  return (
    <div className="min-h-0 flex-1 overflow-auto px-2 pb-6">
      <div className="space-y-1">
        {statuses.map((status) => {
          const groupRows = rows.filter((row) => row.issue.status === status);
          const expanded = !collapsed.has(status);
          return (
            <section key={status} aria-label={labels.issueStatus[status]}>
              <button
                type="button"
                data-slot="issue-group-header"
                data-mc="issue-group-header"
                data-status={status}
                onClick={() => {
                  setCollapsed((current) => {
                    const next = new Set(current);
                    if (next.has(status)) next.delete(status);
                    else next.add(status);
                    return next;
                  });
                }}
                aria-expanded={expanded}
                className="flex h-9 w-full items-center gap-2 rounded-md px-3 text-left transition-colors hover:bg-surface-hover/60"
              >
                <ChevronRight
                  className={cn(
                    "size-3.5 shrink-0 text-faint-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none",
                    expanded && "rotate-90",
                  )}
                />
                <IssueStatusIcon status={status} className="size-4" />
                <span className="text-body font-medium text-foreground">
                  {labels.issueStatus[status]}
                </span>
                <span className="text-caption tabular-nums text-muted-foreground">
                  {groupRows.length}
                </span>
              </button>
              {expanded && (
                <div className="mt-0.5 overflow-hidden rounded-lg border border-border bg-surface">
                  {groupRows.map((row, index) => (
                    <TaskListRow
                      key={row.key}
                      row={row}
                      parity={index % 2 === 0 ? "even" : "odd"}
                      showLinkedIssues={showLinkedIssues}
                      cardProperties={cardProperties}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function TaskListRow({
  row,
  parity,
  showLinkedIssues = true,
  cardProperties = DEFAULT_TASK_CARD_PROPERTIES,
}: {
  row: TaskRow;
  parity: "even" | "odd";
  showLinkedIssues?: boolean;
  cardProperties?: TaskCardProperties;
}) {
  const { t } = useT("tickets");
  const { ticket, issue } = row;
  const timeAgo = useTimeAgo();
  const openPreview = useContext(TaskPreviewContext);

  return (
    <AppLink
      href={paths.ticketTaskDetail(issue.identifier || issue.issueId)}
      onClick={(event) => handleTaskLinkClick(row, event, openPreview)}
      data-slot="issue-list-row"
      data-mc="issue-row"
      data-status={issue.status}
      data-parity={parity}
      className="group/row relative isolate flex h-[var(--issue-row-height)] items-center gap-2 border-b border-border px-[var(--issue-row-padding-x,1rem)] text-body transition-[background-color,color,opacity] duration-150 ease-ui-out last:border-b-0 hover:bg-issue-row-hover motion-reduce:transition-none"
    >
      {issue.priority ? (
        <PriorityIcon priority={issue.priority} />
      ) : (
        <span className="size-3.5 shrink-0" />
      )}
      <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
        {issue.identifier}
      </span>
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        {issue.title}
      </span>
      {showLinkedIssues && (
        <span className="hidden shrink-0 items-center gap-1 text-caption text-muted-foreground md:inline-flex">
          <ListTodo className="size-3" />
          {ticket.ticketNumber}
        </span>
      )}
      <span className="hidden shrink-0 items-center gap-1 text-caption text-muted-foreground lg:inline-flex">
        <FolderKanban className="size-3" />
        {issue.projectName}
      </span>
      {cardProperties.expectedLaunch && (
        <span className="hidden shrink-0 items-center gap-1 text-caption tabular-nums text-muted-foreground xl:inline-flex">
          <CalendarDays className="size-3" />
          {ticket.expectedLaunchedAt ||
            t(($) => $.detail.no_expected_launch_time)}
        </span>
      )}
      <span className="inline-flex max-w-32 shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
        <InitialAvatar name={issue.assignee} size="sm" />
        <span className="truncate">{issue.assignee}</span>
      </span>
      {issue.lastSyncedAt && (
        <span className="hidden shrink-0 text-caption tabular-nums text-muted-foreground xl:inline">
          {timeAgo(normalizeTicketTime(issue.lastSyncedAt))}
        </span>
      )}
    </AppLink>
  );
}

function TaskTableView({
  rows,
  grouping = "none",
  hiddenStatuses = [],
  showLinkedIssues = true,
  cardProperties = DEFAULT_TASK_CARD_PROPERTIES,
}: {
  rows: TaskRow[];
  grouping?: TaskTableGrouping;
  hiddenStatuses?: IssueStatus[];
  showLinkedIssues?: boolean;
  cardProperties?: TaskCardProperties;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const openPreview = useContext(TaskPreviewContext);
  const visible = rows.filter((row) => !hiddenStatuses.includes(row.issue.status));
  if (visible.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-16 text-body text-muted-foreground">
        {t(($) => $.tasks.empty_column)}
      </div>
    );
  }

  let groups: { key: string; label: string | null; rows: TaskRow[] }[];
  if (grouping === "status") {
    groups = TASK_STATUS_ORDER.filter((status) => !hiddenStatuses.includes(status))
      .map((status) => ({
        key: status,
        label: labels.issueStatus[status],
        rows: visible.filter((row) => row.issue.status === status),
      }))
      .filter((group) => group.rows.length > 0);
  } else if (grouping === "assignee") {
    const names = Array.from(new Set(visible.map((row) => row.issue.assignee)));
    groups = names.map((name) => ({
      key: name,
      label: name,
      rows: visible.filter((row) => row.issue.assignee === name),
    }));
  } else if (grouping === "project") {
    const names = Array.from(
      new Set(visible.map((row) => row.issue.projectName || t(($) => $.common.no_project))),
    );
    groups = names.map((name) => ({
      key: name,
      label: name,
      rows: visible.filter(
        (row) =>
          (row.issue.projectName || t(($) => $.common.no_project)) === name,
      ),
    }));
  } else {
    groups = [{ key: "all", label: null, rows: visible }];
  }

  const columnCount =
    2 +
    (cardProperties.priority ? 1 : 0) +
    (cardProperties.assignee ? 1 : 0) +
    (cardProperties.project ? 1 : 0) +
    (cardProperties.planning ? 1 : 0) +
    (cardProperties.version ? 1 : 0) +
    (cardProperties.expectedLaunch ? 1 : 0);

  return (
    <div className="min-h-0 flex-1 overflow-auto px-2 pb-6">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full min-w-[780px] border-collapse text-left text-caption">
          <thead className="sticky top-0 z-10 bg-surface">
            <tr className="h-9 border-b border-border text-muted-foreground">
              <th className="px-3 font-medium">{t(($) => $.common.title)}</th>
              <th className="w-28 px-3 font-medium">{t(($) => $.common.status)}</th>
              {cardProperties.priority && (
                <th className="w-24 px-3 font-medium">{t(($) => $.common.priority)}</th>
              )}
              {cardProperties.assignee && (
                <th className="w-32 px-3 font-medium">{t(($) => $.common.assignee)}</th>
              )}
              {cardProperties.project && (
                <th className="w-32 px-3 font-medium">{t(($) => $.common.project)}</th>
              )}
              {cardProperties.planning && (
                <th className="w-36 px-3 font-medium">{t(($) => $.detail.planning)}</th>
              )}
              {cardProperties.version && (
                <th className="w-28 px-3 font-medium">{t(($) => $.common.version)}</th>
              )}
              {cardProperties.expectedLaunch && (
                <th className="w-32 px-3 font-medium">
                  {t(($) => $.table.expected_launch)}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <Fragment key={group.key}>
                {group.label && (
                  <tr
                    data-mc="issue-group-header"
                    data-status={grouping === "status" ? group.key : undefined}
                    className="bg-muted/40"
                  >
                    <td colSpan={columnCount} className="h-9 px-4 py-1.5">
                      <span className="inline-flex items-center gap-2 text-caption font-medium">
                        {group.label}
                        <span className="font-normal tabular-nums text-muted-foreground">
                          {group.rows.length}
                        </span>
                      </span>
                    </td>
                  </tr>
                )}
                {group.rows.map((row, index) => {
                  const { ticket, issue, planNames = [] } = row;
                  return (
                    <tr
                      key={row.key}
                      data-mc="issue-row"
                      data-status={issue.status}
                      data-parity={index % 2 === 0 ? "even" : "odd"}
                      className="h-[var(--issue-row-height)] border-b border-border last:border-b-0 hover:bg-issue-row-hover"
                    >
                      <td className="px-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <AppLink
                            href={paths.ticketTaskDetail(issue.identifier || issue.issueId)}
                            onClick={(event) =>
                              handleTaskLinkClick(row, event, openPreview)
                            }
                            className="min-w-[7ch] shrink-0 whitespace-nowrap text-caption tabular-nums text-muted-foreground hover:text-foreground"
                          >
                            {issue.identifier}
                          </AppLink>
                          <AppLink
                            href={paths.ticketTaskDetail(issue.identifier || issue.issueId)}
                            onClick={(event) =>
                              handleTaskLinkClick(row, event, openPreview)
                            }
                            className="min-w-0 flex-1 truncate font-medium text-foreground hover:text-brand"
                          >
                            {issue.title}
                          </AppLink>
                          {showLinkedIssues && cardProperties.ticket && (
                            <span className="inline-flex shrink-0 items-center gap-1 text-micro tabular-nums text-muted-foreground">
                              <ListTodo className="size-3" />
                              {ticket.ticketNumber}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3">
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <IssueStatusIcon status={issue.status} />
                          <span className="truncate">{labels.issueStatus[issue.status]}</span>
                        </span>
                      </td>
                      {cardProperties.priority && (
                        <td className="px-3">
                          {issue.priority ? (
                            <span className="inline-flex min-w-0 items-center gap-1.5">
                              <PriorityIcon priority={issue.priority} />
                              <span className="truncate">{labels.priority[issue.priority]}</span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{t(($) => $.common.none)}</span>
                          )}
                        </td>
                      )}
                      {cardProperties.assignee && (
                        <td className="px-3">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <InitialAvatar name={issue.assignee} size="xs" />
                            <span className="truncate">{issue.assignee}</span>
                          </span>
                        </td>
                      )}
                      {cardProperties.project && (
                        <td className="px-3">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                            <FolderKanban className="size-3.5 shrink-0" />
                            <span className="truncate">{issue.projectName}</span>
                          </span>
                        </td>
                      )}
                      {cardProperties.planning && (
                        <td className="px-3">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                            <Milestone className="size-3.5 shrink-0" />
                            <span className="truncate">
                              {planNames.length > 0 ? planNames.join("、") : t(($) => $.detail.no_plan)}
                            </span>
                          </span>
                        </td>
                      )}
                      {cardProperties.version && (
                        <td className="px-3">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                            <Layers className="size-3.5 shrink-0" />
                            <span className="truncate">
                              {issue.versionName || t(($) => $.detail.no_version)}
                            </span>
                          </span>
                        </td>
                      )}
                      {cardProperties.expectedLaunch && (
                        <td className="px-3">
                          <span className="inline-flex min-w-0 items-center gap-1.5 tabular-nums text-muted-foreground">
                            <CalendarDays className="size-3.5 shrink-0" />
                            <span className="truncate">
                              {ticket.expectedLaunchedAt ||
                                t(($) => $.detail.no_expected_launch_time)}
                            </span>
                          </span>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TaskSwimlaneView({
  rows,
  grouping = "status",
  hiddenStatuses = [],
  showLinkedIssues = true,
  cardProperties = DEFAULT_TASK_CARD_PROPERTIES,
}: {
  rows: TaskRow[];
  grouping?: TaskSwimlaneGrouping;
  hiddenStatuses?: IssueStatus[];
  showLinkedIssues?: boolean;
  cardProperties?: TaskCardProperties;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const visible = rows.filter((row) => !hiddenStatuses.includes(row.issue.status));
  if (visible.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-16 text-body text-muted-foreground">
        {t(($) => $.tasks.empty_column)}
      </div>
    );
  }

  let lanes: { key: string; label: string; icon: ReactNode; rows: TaskRow[] }[];
  if (grouping === "assignee") {
    const names = Array.from(new Set(visible.map((row) => row.issue.assignee)));
    lanes = names.map((name) => ({
      key: name,
      label: name,
      icon: <InitialAvatar name={name} size="xs" />,
      rows: visible.filter((row) => row.issue.assignee === name),
    }));
  } else if (grouping === "project") {
    const names = Array.from(
      new Set(visible.map((row) => row.issue.projectName || t(($) => $.common.no_project))),
    );
    lanes = names.map((name) => ({
      key: name,
      label: name,
      icon: <FolderKanban className="size-4 text-muted-foreground" />,
      rows: visible.filter(
        (row) =>
          (row.issue.projectName || t(($) => $.common.no_project)) === name,
      ),
    }));
  } else {
    lanes = TASK_STATUS_ORDER.filter((status) => !hiddenStatuses.includes(status)).map(
      (status) => ({
        key: status,
        label: labels.issueStatus[status],
        icon: <IssueStatusIcon status={status} />,
        rows: visible.filter((row) => row.issue.status === status),
      }),
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto p-2">
      <div className="space-y-3">
        {lanes.map((lane) => (
          <section key={lane.key} className="rounded-board-column bg-board-column p-2">
            <header
              data-mc={grouping === "status" ? "issue-group-header" : undefined}
              data-status={grouping === "status" ? lane.key : undefined}
              className="mb-2 flex items-center gap-2 px-1.5"
            >
              {lane.icon}
              <span className="truncate text-body font-medium">{lane.label}</span>
              <span className="shrink-0 rounded-full bg-background px-1.5 py-0.5 text-micro font-medium tabular-nums text-muted-foreground">
                {lane.rows.length}
              </span>
            </header>
            <div className="flex gap-2 overflow-x-auto p-1">
              {lane.rows.length === 0 ? (
                <p className="px-2 py-5 text-caption text-muted-foreground">
                  {t(($) => $.tasks.empty_column)}
                </p>
              ) : (
                lane.rows.map((row) => (
                  <div key={row.key} style={{ width: 280 }} className="shrink-0">
                    <TaskBoardCard
                      row={row}
                      showLinkedIssues={showLinkedIssues}
                      cardProperties={cardProperties}
                    />
                  </div>
                ))
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function CardChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex max-w-[160px] items-center gap-1 rounded-full bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground">
      {children}
    </span>
  );
}
