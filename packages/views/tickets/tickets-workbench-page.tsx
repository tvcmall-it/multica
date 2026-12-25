"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ListTodo, Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useAuthStore } from "@multica/core/auth";
import { ticketPaths as paths } from "./routes";
import { useNavigation } from "../navigation";
import { useT } from "../i18n";
import {
  CollectionCreateButton,
  CollectionPageHeader,
  CollectionPageState,
  CollectionSearch,
  CollectionScopeItems,
} from "../layout/collection-page";
import { useTicketLabels } from "./labels";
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
import { invalidateTicketScopeCache, loadTicketScope } from "./api-sync";
import {
  TicketFilterChipsBar,
  TicketFilterMenu,
  useTicketFilterContext,
} from "./components/ticket-filter";
import {
  countActiveTicketFilters,
  createEmptyTicketFilterState,
  matchesTicketFilter,
  type TicketFilterState,
} from "./components/ticket-filter-model";
import {
  appendTicketEvent,
  listProjects,
  listTickets,
  MOCK_CURRENT_USER,
  updateTicket,
} from "./mock-data";
import type { Ticket, TicketStatus } from "./types";
import {
  getCurrentTicketMember,
  roleHasPermission,
  ticketRoleIsRestrictedNav,
} from "./permissions-data";

type TicketScope = "all" | "mine" | "submitted";

function initialTicketFilter(projectParam: string): TicketFilterState {
  const state = createEmptyTicketFilterState();
  if (projectParam === "__none__") return { ...state, includeNoProject: true };
  if (projectParam) return { ...state, projectFilters: [projectParam] };
  return state;
}

export function TicketsWorkbenchPage() {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const user = useAuthStore((state) => state.user);
  const currentMember = getCurrentTicketMember({
    id: user?.id,
    name: user?.name,
    email: user?.email,
  });
  const restrictedNav = ticketRoleIsRestrictedNav(currentMember?.role);
  const canSubmitTicket = roleHasPermission(
    currentMember?.role,
    "submit_ticket",
  );
  const { searchParams, push, replace } = useNavigation();
  const scopeParam = searchParams.get("scope");
  const scope: TicketScope =
    scopeParam === "mine" ? "mine" : scopeParam === "submitted" ? "submitted" : "all";
  const projectParam = searchParams.get("project") ?? "";

  const [tickets, setTickets] = useState<Ticket[]>(() => listTickets());
  const loadedScopeRef = useRef<TicketScope>(scope);
  const [view, setView] = useState<TicketViewMode>("table");
  const [sortBy, setSortBy] = useState<TicketSortBy>("updated");
  const [sortDirection, setSortDirection] = useState<TicketSortDirection>("desc");
  const [showLinkedIssues, setShowLinkedIssues] = useState(true);
  const [swimlaneGrouping, setSwimlaneGrouping] = useState<TicketSwimlaneGrouping>("status");
  const [tableGrouping, setTableGrouping] = useState<TicketTableGrouping>("none");
  const [hiddenStatuses, setHiddenStatuses] = useState<TicketStatus[]>([]);
  const [cardProperties, setCardProperties] = useState<TicketCardProperties>(DEFAULT_CARD_PROPERTIES);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<TicketFilterState>(() =>
    initialTicketFilter(projectParam),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [createDefaults, setCreateDefaults] = useState<CreateTicketDialogDefaults>({});
  const filterContext = useTicketFilterContext();

  useEffect(() => {
    setFilters((current) => {
      const projectFilters =
        projectParam && projectParam !== "__none__" ? [projectParam] : [];
      const includeNoProject = projectParam === "__none__";
      if (
        current.includeNoProject === includeNoProject &&
        current.projectFilters.length === projectFilters.length &&
        current.projectFilters.every((value, index) => value === projectFilters[index])
      ) {
        return current;
      }
      return { ...current, projectFilters, includeNoProject };
    });
  }, [projectParam]);

  useEffect(() => {
    const handleTicketCreated = () => {
      invalidateTicketScopeCache(scope);
      setTickets(listTickets());
    };
    window.addEventListener("multica:ticket-created", handleTicketCreated);
    return () =>
      window.removeEventListener("multica:ticket-created", handleTicketCreated);
  }, [scope]);

  useEffect(() => {
    if (loadedScopeRef.current === scope) return;
    loadedScopeRef.current = scope;
    let active = true;
    void loadTicketScope(scope)
      .then((items) => {
        if (active) setTickets(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [scope]);

  const searchString = searchParams.toString();

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    if (params.get("new") !== "1" || !canSubmitTicket) return;
    setCreateDefaults({});
    setCreateOpen(true);
    params.delete("new");
    const query = params.toString();
    replace(query ? `${paths.tickets()}?${query}` : paths.tickets());
    // Only react to the create hint arriving in the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSubmitTicket, searchString]);

  const projects = listProjects();
  const currentUserName = user?.name || user?.email || MOCK_CURRENT_USER;

  const filterMatchedTickets = useMemo(
    () =>
      tickets.filter((ticket) =>
        matchesTicketFilter(ticket, filters, filterContext),
      ),
    [filterContext, filters, tickets],
  );

  const visibleTickets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return filterMatchedTickets.filter((ticket) => {
      if (!needle) return true;
      const project = projects.find((item) => item.id === ticket.projectId)?.name ?? "";
      return [ticket.ticketNumber, ticket.title, ticket.reporterName, project]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [filterMatchedTickets, projects, query]);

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

  const activeFilterCount = countActiveTicketFilters(filters);

  const resetFilters = () => {
    setFilters(createEmptyTicketFilterState());
    setQuery("");
  };

  const scopeLabel =
    scope === "mine"
      ? t(($) => $.nav.mine)
      : scope === "submitted"
        ? t(($) => $.nav.submitted)
        : t(($) => $.nav.all_tickets);

  const openCreate = (defaults?: CreateTicketDialogDefaults) => {
    if (!canSubmitTicket) return;
    setCreateDefaults({ ...defaults });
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
            restrictedNav ? undefined : (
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
            )
          }
          tools={
            <>
              <TicketFilterMenu
                filters={filters}
                onChange={setFilters}
                tickets={tickets}
              />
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
              {canSubmitTicket && (
                <CollectionCreateButton
                  label={t(($) => $.workbench.new_ticket)}
                  onClick={() => openCreate()}
                />
              )}
            </>
          }
        />

        <TicketFilterChipsBar filters={filters} onChange={setFilters} tickets={tickets} />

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
              ) : canSubmitTicket ? (
                <Button size="sm" onClick={() => openCreate()}>
                  <Plus />
                  {t(($) => $.workbench.new_ticket)}
                </Button>
              ) : undefined
            }
          />
        ) : view === "board" ? (
          <TicketBoardView
            tickets={sortedTickets}
            onCreate={canSubmitTicket ? () => openCreate() : undefined}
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
        open={createOpen && canSubmitTicket}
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
