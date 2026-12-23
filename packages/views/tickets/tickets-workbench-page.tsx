"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, ListTodo, Plus, X } from "@multica/ui/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Button } from "@multica/ui/components/ui/button";
import { useAuthStore } from "@multica/core/auth";
import { ticketPaths as paths } from "./routes";
import { useNavigation } from "../navigation";
import { useT } from "../i18n";
import {
  CollectionCreateButton,
  CollectionFilterButton,
  CollectionPageHeader,
  CollectionPageState,
  CollectionSearch,
  CollectionScopeItems,
} from "../layout/collection-page";
import {
  PriorityIcon,
  TicketStatusIcon,
  useTicketLabels,
} from "./labels";
import { CreateTicketDialog, type CreateTicketDialogDefaults } from "./components/create-ticket-dialog";
import { TicketBoardView } from "./components/ticket-board";
import { TicketDisplayControls } from "./components/ticket-display-controls";
import { TicketListView } from "./components/ticket-list";
import { TicketSwimlaneView } from "./components/ticket-swimlane";
import { TicketTableView } from "./components/ticket-table";
import {
  DEFAULT_CARD_PROPERTIES,
  sortTicketList,
  type TicketCardProperties,
  type TicketSortBy,
  type TicketSortDirection,
  type TicketSwimlaneGrouping,
  type TicketTableGrouping,
  type TicketViewMode,
} from "./components/view-config";
import { TicketWorkbenchShell } from "./workbench-shell";
import {
  appendTicketEvent,
  listProjects,
  listTickets,
  MOCK_CURRENT_USER,
  updateTicket,
} from "./mock-data";
import type { Ticket, TicketPriority, TicketSource, TicketStatus } from "./types";

type TicketScope = "all" | "mine" | "submitted";

const STATUS_FILTERS: TicketStatus[] = [
  "pending",
  "accepted",
  "scheduled",
  "in_progress",
  "launched",
  "deferred",
];

const PRIORITY_FILTERS: TicketPriority[] = ["p0", "p1", "p2", "p3"];
const SOURCE_FILTERS: TicketSource[] = ["business", "product", "developer", "customer", "system"];

export function TicketsWorkbenchPage() {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const user = useAuthStore((state) => state.user);
  const { searchParams, push, replace } = useNavigation();
  const scopeParam = searchParams.get("scope");
  const scope: TicketScope =
    scopeParam === "mine" ? "mine" : scopeParam === "submitted" ? "submitted" : "all";
  const projectParam = searchParams.get("project") ?? "";

  const [tickets, setTickets] = useState<Ticket[]>(() => listTickets());
  const [view, setView] = useState<TicketViewMode>("table");
  const [sortBy, setSortBy] = useState<TicketSortBy>("updated");
  const [sortDirection, setSortDirection] = useState<TicketSortDirection>("desc");
  const [showLinkedIssues, setShowLinkedIssues] = useState(true);
  const [swimlaneGrouping, setSwimlaneGrouping] = useState<TicketSwimlaneGrouping>("status");
  const [tableGrouping, setTableGrouping] = useState<TicketTableGrouping>("none");
  const [hiddenStatuses, setHiddenStatuses] = useState<TicketStatus[]>([]);
  const [cardProperties, setCardProperties] = useState<TicketCardProperties>(DEFAULT_CARD_PROPERTIES);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TicketStatus | "all">("all");
  const [priorityFilter, setPriorityFilter] = useState<TicketPriority | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<TicketSource | "all">("all");
  const [projectFilter, setProjectFilter] = useState(projectParam);
  const [createOpen, setCreateOpen] = useState(false);
  const [createDefaults, setCreateDefaults] = useState<CreateTicketDialogDefaults>({});

  useEffect(() => {
    setProjectFilter(projectParam);
  }, [projectParam]);

  const searchString = searchParams.toString();

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    if (params.get("new") !== "1") return;
    setCreateDefaults({
      projectId: projectParam || undefined,
    });
    setCreateOpen(true);
    params.delete("new");
    const query = params.toString();
    replace(query ? `${paths.tickets()}?${query}` : paths.tickets());
    // Only react to the create hint arriving in the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchString]);

  const projects = listProjects();
  const currentUserName = user?.name || user?.email || MOCK_CURRENT_USER;

  const scopedTickets = useMemo(() => {
    return tickets.filter((ticket) => {
      if (projectFilter === "__none__") {
        if (ticket.projectId) return false;
      } else if (projectFilter && ticket.projectId !== projectFilter) {
        return false;
      }
      if (scope === "mine" && ticket.assignee !== currentUserName && ticket.assignee !== MOCK_CURRENT_USER) {
        return false;
      }
      if (scope === "submitted" && ticket.reporterName !== currentUserName) {
        return false;
      }
      if (statusFilter !== "all" && ticket.status !== statusFilter) return false;
      if (priorityFilter !== "all" && ticket.priority !== priorityFilter) return false;
      if (sourceFilter !== "all" && ticket.source !== sourceFilter) return false;
      return true;
    });
  }, [currentUserName, priorityFilter, projectFilter, scope, sourceFilter, statusFilter, tickets]);

  const visibleTickets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scopedTickets.filter((ticket) => {
      if (!needle) return true;
      const project = projects.find((item) => item.id === ticket.projectId)?.name ?? "";
      return [ticket.ticketNumber, ticket.title, ticket.reporterName, project]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [projects, query, scopedTickets]);

  const sortedTickets = useMemo(
    () => sortTicketList(visibleTickets, sortBy, sortDirection),
    [sortBy, sortDirection, visibleTickets],
  );

  const toggleStatusVisibility = (status: TicketStatus, visible: boolean) => {
    setHiddenStatuses((current) =>
      visible
        ? current.filter((item) => item !== status)
        : current.includes(status)
          ? current
          : [...current, status],
    );
  };

  const toggleCardProperty = (key: keyof TicketCardProperties, visible: boolean) => {
    setCardProperties((current) => ({ ...current, [key]: visible }));
  };

  const activeFilterCount =
    (statusFilter !== "all" ? 1 : 0) +
    (priorityFilter !== "all" ? 1 : 0) +
    (sourceFilter !== "all" ? 1 : 0) +
    (projectFilter ? 1 : 0) +
    (query.trim() ? 1 : 0);

  const resetFilters = () => {
    setStatusFilter("all");
    setPriorityFilter("all");
    setSourceFilter("all");
    setProjectFilter("");
    setQuery("");
  };

  const scopeLabel =
    scope === "mine"
      ? t(($) => $.nav.mine)
      : scope === "submitted"
        ? t(($) => $.nav.submitted)
        : t(($) => $.nav.all_tickets);

  const openCreate = (defaults?: CreateTicketDialogDefaults) => {
    setCreateDefaults({
      projectId:
        projectFilter && projectFilter !== "__none__" ? projectFilter : undefined,
      ...defaults,
    });
    setCreateOpen(true);
  };

  const handleMoveTicket = (ticketId: string, status: TicketStatus) => {
    const ticket = tickets.find((item) => item.id === ticketId);
    if (!ticket || ticket.status === status) return;
    if (status === "launched" && !ticket.actualLaunchedAt) {
      toast.error(t(($) => $.detail.launch_date_required));
      return;
    }
    if (status === "deferred" && !ticket.acceptanceFeedback.trim()) {
      toast.error(t(($) => $.detail.feedback_required));
      return;
    }
    const updated = updateTicket(ticketId, { status });
    if (updated) {
      appendTicketEvent(ticketId, {
        actor: currentUserName,
        action: "status_changed",
        detail: labels.status[status],
      });
      setTickets(listTickets());
      toast.success(t(($) => $.detail.status_changed, { status: labels.status[status] }));
    }
  };

  return (
    <TicketWorkbenchShell active="tickets">
      <div className="flex min-h-0 flex-1 flex-col">
        <CollectionPageHeader
          icon={ListTodo}
          title={scopeLabel}
          menu={
            <CollectionScopeItems
              value={scope}
              options={[
                { value: "all", label: t(($) => $.nav.all_tickets), count: tickets.length },
                { value: "mine", label: t(($) => $.nav.mine) },
                { value: "submitted", label: t(($) => $.nav.submitted) },
              ]}
              onChange={(value) => {
                const next = value === "all" ? paths.tickets() : `${paths.tickets()}?scope=${value}`;
                push(next);
              }}
            />
          }
          tools={
            <>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <CollectionFilterButton count={activeFilterCount - (query.trim() ? 1 : 0)} />
                  }
                />
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t(($) => $.common.project)}</DropdownMenuLabel>
                    <FilterItem
                      active={projectFilter === ""}
                      onClick={() => setProjectFilter("")}
                    >
                      {t(($) => $.common.all)}
                    </FilterItem>
                    <FilterItem
                      active={projectFilter === "__none__"}
                      onClick={() => setProjectFilter("__none__")}
                    >
                      {t(($) => $.common.no_project)}
                    </FilterItem>
                    {projects.map((project) => (
                      <FilterItem
                        key={project.id}
                        active={projectFilter === project.id}
                        onClick={() => setProjectFilter(project.id)}
                      >
                        {project.name}
                      </FilterItem>
                    ))}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t(($) => $.common.status)}</DropdownMenuLabel>
                    <FilterItem
                      active={statusFilter === "all"}
                      onClick={() => setStatusFilter("all")}
                    >
                      {t(($) => $.common.all)}
                    </FilterItem>
                    {STATUS_FILTERS.map((status) => (
                      <FilterItem
                        key={status}
                        active={statusFilter === status}
                        onClick={() => setStatusFilter(status)}
                      >
                        <TicketStatusIcon status={status} className="size-3.5" />
                        {labels.status[status]}
                      </FilterItem>
                    ))}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t(($) => $.common.priority)}</DropdownMenuLabel>
                    <FilterItem
                      active={priorityFilter === "all"}
                      onClick={() => setPriorityFilter("all")}
                    >
                      {t(($) => $.common.all)}
                    </FilterItem>
                    {PRIORITY_FILTERS.map((priority) => (
                      <FilterItem
                        key={priority}
                        active={priorityFilter === priority}
                        onClick={() => setPriorityFilter(priority)}
                      >
                        <PriorityIcon priority={priority} />
                        {labels.priority[priority]}
                      </FilterItem>
                    ))}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t(($) => $.common.source)}</DropdownMenuLabel>
                    <FilterItem
                      active={sourceFilter === "all"}
                      onClick={() => setSourceFilter("all")}
                    >
                      {t(($) => $.common.all)}
                    </FilterItem>
                    {SOURCE_FILTERS.map((source) => (
                      <FilterItem
                        key={source}
                        active={sourceFilter === source}
                        onClick={() => setSourceFilter(source)}
                      >
                        {labels.source[source]}
                      </FilterItem>
                    ))}
                  </DropdownMenuGroup>
                  {activeFilterCount > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={resetFilters}>
                        <X />
                        {t(($) => $.common.reset)}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <CollectionSearch
                value={query}
                onChange={setQuery}
                label={t(($) => $.workbench.search_placeholder)}
              />
            </>
          }
          actions={
            <>
              <TicketDisplayControls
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
              <CollectionCreateButton
                label={t(($) => $.workbench.new_ticket)}
                onClick={() => openCreate()}
              />
            </>
          }
        />

        {visibleTickets.length === 0 ? (
          <CollectionPageState
            icon={ListTodo}
            title={
              query.trim() || activeFilterCount > 0
                ? t(($) => $.workbench.empty_filtered_title)
                : t(($) => $.workbench.empty_title)
            }
            description={
              query.trim() || activeFilterCount > 0
                ? t(($) => $.workbench.empty_filtered_desc)
                : t(($) => $.workbench.empty_desc)
            }
            actions={
              query.trim() || activeFilterCount > 0 ? (
                <Button size="sm" variant="outline" onClick={resetFilters}>
                  {t(($) => $.common.reset)}
                </Button>
              ) : (
                <Button size="sm" onClick={() => openCreate()}>
                  <Plus />
                  {t(($) => $.workbench.new_ticket)}
                </Button>
              )
            }
          />
        ) : view === "board" ? (
          <TicketBoardView
            tickets={sortedTickets}
            onCreate={(defaults) => openCreate({ status: defaults.status })}
            onMoveTicket={handleMoveTicket}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
          />
        ) : view === "table" ? (
          <TicketTableView
            tickets={sortedTickets}
            grouping={tableGrouping}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
          />
        ) : view === "swimlane" ? (
          <TicketSwimlaneView
            tickets={sortedTickets}
            grouping={swimlaneGrouping}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
          />
        ) : (
          <TicketListView
            tickets={sortedTickets}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
          />
        )}
      </div>

      <CreateTicketDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        defaults={createDefaults}
        onCreated={(ticket) => {
          setTickets(listTickets());
          toast.success(t(($) => $.detail.ticket_created, { ticket: ticket.ticketNumber }));
        }}
      />
    </TicketWorkbenchShell>
  );
}

function FilterItem({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenuItem onClick={onClick} className="justify-between">
      <span className="flex items-center gap-2">{children}</span>
      {active && <Check />}
    </DropdownMenuItem>
  );
}
