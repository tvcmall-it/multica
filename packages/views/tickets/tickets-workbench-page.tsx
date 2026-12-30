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
import { invalidateTicketScopeCache, loadTicketScope, refreshTicketFromApi } from "./api-sync";
import { subscribeTicketEvents } from "./api";
import { getTicketViewPreference, putTicketViewPreference } from "./api";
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
  setTicketArchived,
  updateTicket,
} from "./mock-data";
import type { Ticket, TicketStatus } from "./types";
import {
  getCurrentTicketMember,
  roleHasPermission,
  ticketRoleIsRestrictedNav,
} from "./permissions-data";

type TicketScope = "all" | "mine" | "submitted";

const TICKET_VIEW_MODES: TicketViewMode[] = ["board", "list", "table", "swimlane"];
const TICKET_SORTS: TicketSortBy[] = ["updated", "created", "priority", "expected_launch", "title"];
const TICKET_DIRECTIONS: TicketSortDirection[] = ["asc", "desc"];
const TICKET_CARD_KEYS: (keyof TicketCardProperties)[] = [
  "priority", "description", "assignee", "expectedLaunch", "project", "type", "source", "version", "linkedIssues", "core",
];

function preferenceString(value: unknown, allowed: readonly string[]): string | undefined {
  return typeof value === "string" && allowed.includes(value) ? value : undefined;
}

function preferenceContext(scope: TicketScope, projectId: string): string {
  return projectId ? `tickets:project:${projectId}` : `tickets:${scope}`;
}

function readTicketPreferenceCache(key: string): Record<string, unknown> | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

interface TicketViewPreferences {
  view: TicketViewMode;
  sortBy: TicketSortBy;
  sortDirection: TicketSortDirection;
  showLinkedIssues: boolean;
  swimlaneGrouping: TicketSwimlaneGrouping;
  tableGrouping: TicketTableGrouping;
  hiddenStatuses: TicketStatus[];
  cardProperties: TicketCardProperties;
}

function parseTicketViewPreferences(
  prefs: Record<string, unknown>,
  viewOverride?: TicketViewMode,
): TicketViewPreferences {
  const remoteView = preferenceString(prefs.viewMode, TICKET_VIEW_MODES) as TicketViewMode | undefined;
  const remoteSort = preferenceString(prefs.sortBy, TICKET_SORTS) as TicketSortBy | undefined;
  const remoteDirection = preferenceString(prefs.sortDirection, TICKET_DIRECTIONS) as TicketSortDirection | undefined;
  const swimlane = preferenceString(prefs.swimlaneGrouping, ["status", "source", "assignee"]) as TicketSwimlaneGrouping | undefined;
  const table = preferenceString(prefs.tableGrouping, ["none", "status", "source"]) as TicketTableGrouping | undefined;
  const visibleColumns = Array.isArray(prefs.visibleColumns)
    ? new Set(prefs.visibleColumns.filter((value): value is string => typeof value === "string"))
    : null;
  // cardProperties carries defaults for columns added after the preference
  // was saved (e.g. expectedLaunch), so prefer it over the legacy
  // visibleColumns key list.
  let cardProperties: TicketCardProperties;
  if (prefs.cardProperties && typeof prefs.cardProperties === "object" && !Array.isArray(prefs.cardProperties)) {
    cardProperties = { ...DEFAULT_CARD_PROPERTIES, ...(prefs.cardProperties as Partial<TicketCardProperties>) };
  } else if (visibleColumns) {
    cardProperties = Object.fromEntries(
      TICKET_CARD_KEYS.map((key) => [key, visibleColumns.has(key)]),
    ) as unknown as TicketCardProperties;
  } else {
    cardProperties = DEFAULT_CARD_PROPERTIES;
  }
  return {
    view: viewOverride ?? remoteView ?? "table",
    sortBy: remoteSort ?? "updated",
    sortDirection: remoteDirection ?? "desc",
    showLinkedIssues:
      typeof prefs.showLinkedIssues === "boolean" ? prefs.showLinkedIssues : true,
    swimlaneGrouping: swimlane ?? "status",
    tableGrouping: table ?? "none",
    hiddenStatuses: Array.isArray(prefs.hiddenStatuses)
      ? prefs.hiddenStatuses.filter((value): value is TicketStatus => typeof value === "string")
      : [],
    cardProperties,
  };
}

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
  const requestedView = preferenceString(searchParams.get("view"), TICKET_VIEW_MODES) as TicketViewMode | undefined;
  const preferenceScope = preferenceContext(scope, projectParam);
  const preferenceCacheKey = `tickets.view.${user?.id ?? "anonymous"}.${preferenceScope}`;
  const cachedPreference = useMemo(
    () => readTicketPreferenceCache(preferenceCacheKey) ?? {},
    [preferenceCacheKey],
  );
  const initialPreferences = useMemo(
    () => parseTicketViewPreferences(cachedPreference, requestedView),
    [cachedPreference, requestedView],
  );

  const [tickets, setTickets] = useState<Ticket[]>(() => listTickets());
  const loadedScopeRef = useRef<TicketScope>(scope);
  const [appliedPreferenceKey, setAppliedPreferenceKey] = useState(preferenceCacheKey);
  const [preferenceReadyKey, setPreferenceReadyKey] = useState<string | null>(null);
  const requestedViewRef = useRef(requestedView);
  requestedViewRef.current = requestedView;
  const [view, setView] = useState<TicketViewMode>(initialPreferences.view);
  const [sortBy, setSortBy] = useState<TicketSortBy>(initialPreferences.sortBy);
  const [sortDirection, setSortDirection] = useState<TicketSortDirection>(initialPreferences.sortDirection);
  const [showLinkedIssues, setShowLinkedIssues] = useState(initialPreferences.showLinkedIssues);
  const [swimlaneGrouping, setSwimlaneGrouping] = useState<TicketSwimlaneGrouping>(initialPreferences.swimlaneGrouping);
  const [tableGrouping, setTableGrouping] = useState<TicketTableGrouping>(initialPreferences.tableGrouping);
  const [hiddenStatuses, setHiddenStatuses] = useState<TicketStatus[]>(initialPreferences.hiddenStatuses);
  const [cardProperties, setCardProperties] = useState<TicketCardProperties>(initialPreferences.cardProperties);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<TicketFilterState>(() =>
    initialTicketFilter(projectParam),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [createDefaults, setCreateDefaults] = useState<CreateTicketDialogDefaults>({});
  const preferenceGeneration = useRef(0);
  const filterContext = useTicketFilterContext();
  const preferenceReady = preferenceReadyKey === preferenceCacheKey;

  // Switching scope/view context must not paint the previous scope's view
  // while the new scope's preference loads. Apply the local cache for the new
  // context synchronously before the next commit.
  if (appliedPreferenceKey !== preferenceCacheKey) {
    setAppliedPreferenceKey(preferenceCacheKey);
    setPreferenceReadyKey(null);
    const next = parseTicketViewPreferences(cachedPreference, requestedView);
    setView(next.view);
    setSortBy(next.sortBy);
    setSortDirection(next.sortDirection);
    setShowLinkedIssues(next.showLinkedIssues);
    setSwimlaneGrouping(next.swimlaneGrouping);
    setTableGrouping(next.tableGrouping);
    setHiddenStatuses(next.hiddenStatuses);
    setCardProperties(next.cardProperties);
  }

  useEffect(() => {
    const generation = ++preferenceGeneration.current;
    setPreferenceReadyKey(null);
    const apply = (prefs: Record<string, unknown>) => {
      if (generation !== preferenceGeneration.current) return;
      const next = parseTicketViewPreferences(prefs, requestedViewRef.current);
      setView(next.view);
      setSortBy(next.sortBy);
      setSortDirection(next.sortDirection);
      setShowLinkedIssues(next.showLinkedIssues);
      setSwimlaneGrouping(next.swimlaneGrouping);
      setTableGrouping(next.tableGrouping);
      setHiddenStatuses(next.hiddenStatuses);
      setCardProperties(next.cardProperties);
      setPreferenceReadyKey(preferenceCacheKey);
    };
    const cached = readTicketPreferenceCache(preferenceCacheKey) ?? {};
    void getTicketViewPreference(preferenceScope)
      .then((response) => {
        const remotePrefs = response.prefs ?? {};
        apply(Object.keys(remotePrefs).length > 0 ? remotePrefs : cached);
      })
      .catch(() => apply(cached));
  }, [preferenceCacheKey, preferenceScope]);

  useEffect(() => {
    if (requestedView) {
      setView(requestedView);
      return;
    }
    const cached = readTicketPreferenceCache(preferenceCacheKey);
    if (cached) {
      setView(parseTicketViewPreferences(cached).view);
    }
  }, [preferenceCacheKey, requestedView]);

  useEffect(() => {
    if (!preferenceReady || typeof window === "undefined") return;
    const prefs: Record<string, unknown> = {
      viewMode: view,
      sortBy,
      sortDirection,
      groupBy: view === "swimlane" ? swimlaneGrouping : tableGrouping,
      swimlaneGrouping,
      tableGrouping,
      showLinkedIssues,
      hiddenStatuses,
      cardProperties,
      visibleColumns: TICKET_CARD_KEYS.filter((key) => cardProperties[key]),
    };
    window.localStorage.setItem(preferenceCacheKey, JSON.stringify(prefs));
    const timer = window.setTimeout(() => {
      void putTicketViewPreference(preferenceScope, prefs).catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
  }, [cardProperties, hiddenStatuses, preferenceCacheKey, preferenceReady, preferenceScope, showLinkedIssues, sortBy, sortDirection, swimlaneGrouping, tableGrouping, view]);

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
    let active = true;
    const unsubscribe = subscribeTicketEvents({
      onEvent: (event) => {
        if (event.event !== "ticket:updated") return;
        void refreshTicketFromApi(event.data.ticket_id).then((updated) => {
          if (!active || !updated) return;
          setTickets((current) => {
            const index = current.findIndex(
              (item) =>
                item.id === updated.id ||
                item.ticketNumber === updated.ticketNumber,
            );
            if (index === -1) return current;
            const next = [...current];
            next[index] = updated;
            return next;
          });
        });
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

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

  const canArchiveTicket = roleHasPermission(
    currentMember?.role,
    "review_ticket",
  );

  const handleArchiveTicket = (ticketId: string) => {
    if (!canArchiveTicket) return;
    const updated = setTicketArchived(ticketId, true, currentMember?.id);
    if (!updated) return;
    appendTicketEvent(ticketId, {
      actor: currentUserName,
      action: "field_changed",
      meta: {
        fields: ["archived_at"],
        values: { archived_at: updated.archivedAt ?? "" },
      },
    });
    setTickets(listTickets());
    toast.success(t(($) => $.actions.archived_toast));
  };

  const handleUnarchiveTicket = (ticketId: string) => {
    if (!canArchiveTicket) return;
    const updated = setTicketArchived(ticketId, false, currentMember?.id);
    if (!updated) return;
    appendTicketEvent(ticketId, {
      actor: currentUserName,
      action: "field_changed",
      meta: { fields: ["archived_at"], values: { archived_at: "" } },
    });
    setTickets(listTickets());
    toast.success(t(($) => $.actions.unarchived_toast));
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
                onViewModeChange={(mode) => {
                  setView(mode);
                  const params = new URLSearchParams(searchParams.toString());
                  params.set("view", mode);
                  push(`${paths.tickets()}?${params.toString()}`);
                }}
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
            onArchive={canArchiveTicket ? handleArchiveTicket : undefined}
            onUnarchive={canArchiveTicket ? handleUnarchiveTicket : undefined}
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
            onArchive={canArchiveTicket ? handleArchiveTicket : undefined}
            onUnarchive={canArchiveTicket ? handleUnarchiveTicket : undefined}
            hiddenStatuses={hiddenStatuses}
            showLinkedIssues={showLinkedIssues}
            cardProperties={cardProperties}
          />
        ) : (
          <TicketListView
            tickets={sortedTickets}
            onArchive={canArchiveTicket ? handleArchiveTicket : undefined}
            onUnarchive={canArchiveTicket ? handleUnarchiveTicket : undefined}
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
