"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import {
  BarChart3,
  Bell,
  Bot,
  CircleAlert,
  CircleUser,
  FileText,
  FolderKanban,
  Inbox,
  Layers,
  ListChecks,
  ListTodo,
  Milestone,
  Search,
  Send,
  Settings as SettingsIcon,
  Shield,
  SquarePen,
  Users,
  type IconComponent,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useAuthStore } from "@multica/core/auth";
import { paths } from "@multica/core/paths";
import { ticketPaths } from "./routes";
import { AppLink, useOptionalNavigation } from "../navigation";
import { useT } from "../i18n";
import {
  PANEL_ROW_CLASS,
  PanelBody,
  PanelCount,
  PanelHeader,
  PanelLink,
  PanelList,
  PanelSection,
  panelRowAnchor,
  panelRowStateClass,
} from "../layout/panel-nav";
import { RAIL_ICON_BUTTON_CLASS } from "../layout/rail-styles";
import { AccountMenu } from "../layout/account-menu";
import { CreateTicketDialog } from "./components/create-ticket-dialog";
import { TicketSettingsSidebar } from "./components/ticket-settings-layout";
import { TicketSearchDialog } from "./components/ticket-search-dialog";
import { IssuesEntryIcon } from "./components/ticket-icons";
import { InitialAvatar } from "./labels";
import { refreshTicketSummaryFromApi } from "./api-sync";
import { useSurveyInboxItems } from "./survey-inbox";
import {
  getTicketSummary,
  listPlans,
  listProjects,
  listTickets,
  listVersions,
} from "./mock-data";
import {
  getCurrentTicketMember,
  listMembers,
  roleHasPermission,
  ticketRoleCanEnterIssues,
  ticketRoleCanManagePermissions,
  ticketRoleIsRestrictedNav,
} from "./permissions-data";

function readLastWorkspaceSlug(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)last_workspace_slug=([^;]+)/);
  if (!match?.[1]) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export type WorkbenchSection =
  | "dashboard"
  | "planning"
  | "tickets"
  | "versions"
  | "permissions"
  | "settings";

export function TicketWorkbenchShell({
  children,
  active,
}: {
  children: ReactNode;
  active: WorkbenchSection;
}) {
  const { t } = useT("tickets");
  const { t: tInbox } = useT("inbox");
  const user = useAuthStore((state) => state.user);
  const navigation = useOptionalNavigation();
  const projectParam = navigation?.searchParams.get("project") ?? "";
  const scopeParam = navigation?.searchParams.get("scope") ?? "";
  const tabParam = navigation?.searchParams.get("tab") ?? "";
  const pathname = navigation?.pathname ?? "";
  const tasksView = navigation?.searchParams.get("view") ?? "";
  const onTasksPage =
    pathname === ticketPaths.ticketsTasks() ||
    pathname.startsWith(`${ticketPaths.ticketsTasks()}/`);
  const surveyPathPrefix = `${ticketPaths.ticketsSurveys()}/`;
  const onSurveyListPage = pathname === ticketPaths.ticketsSurveys();
  const onSurveyPage = pathname.startsWith(surveyPathPrefix);
  let activeSurveyToken = "";
  if (onSurveyPage) {
    const rawToken = pathname.slice(surveyPathPrefix.length);
    try {
      activeSurveyToken = decodeURIComponent(rawToken);
    } catch {
      activeSurveyToken = rawToken;
    }
  }
  const tasksHref = (view?: "my_work" | "working" | "subscribed") =>
    view ? `${ticketPaths.ticketsTasks()}?view=${view}` : ticketPaths.ticketsTasks();
  const userName = user?.name || user?.email || "";
  const [lastWorkspaceSlug, setLastWorkspaceSlug] = useState("");
  const [, setSummaryRevision] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [createExpanded, setCreateExpanded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const { items: surveyInboxItems } = useSurveyInboxItems(active === "tickets");
  const surveyInboxRows = useMemo(
    () =>
      [...surveyInboxItems].sort((a, b) => {
        const at = Date.parse(a.createdAt);
        const bt = Date.parse(b.createdAt);
        return (Number.isNaN(bt) ? 0 : bt) - (Number.isNaN(at) ? 0 : at);
      }),
    [surveyInboxItems],
  );
  const formatSurveyInboxTime = (value: string): string => {
    const time = Date.parse(value);
    if (Number.isNaN(time)) return "";
    const minutes = Math.max(0, Math.floor((Date.now() - time) / 60_000));
    if (minutes < 1) return tInbox(($) => $.list.time.just_now);
    if (minutes < 60) return tInbox(($) => $.list.time.minutes, { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return tInbox(($) => $.list.time.hours, { count: hours });
    return tInbox(($) => $.list.time.days, { count: Math.floor(hours / 24) });
  };
  useEffect(() => {
    setLastWorkspaceSlug(readLastWorkspaceSlug());
  }, []);
  useEffect(() => {
    if (getTicketSummary()) return;
    let activeRequest = true;
    void refreshTicketSummaryFromApi().then((ok) => {
      if (activeRequest && ok) setSummaryRevision((value) => value + 1);
    });
    return () => {
      activeRequest = false;
    };
  }, [active]);
  const issuesHref = lastWorkspaceSlug
    ? paths.workspace(lastWorkspaceSlug).issues()
    : "/issues";
  const projects = listProjects();
  const tickets = listTickets();
  const ticketSummary = getTicketSummary();
  const plans = listPlans();
  const versions = listVersions();
  const memberCount = listMembers().length;
  const activeTickets = tickets.filter((ticket) => !ticket.archivedAt);
  const allTicketCount = ticketSummary?.total ?? activeTickets.length;
  const noProjectCount =
    ticketSummary?.noProject ??
    activeTickets.filter((ticket) => !ticket.projectId).length;
  const spaceTitle =
    active === "dashboard"
      ? t(($) => $.nav.dashboard)
      : active === "planning"
        ? t(($) => $.nav.planning)
        : active === "versions"
          ? t(($) => $.nav.versions)
          : active === "permissions"
            ? t(($) => $.nav.permissions)
            : active === "settings"
              ? t(($) => $.nav.settings)
              : t(($) => $.nav.tickets);

  const currentMember = getCurrentTicketMember({
    id: user?.id,
    name: user?.name,
    email: user?.email,
  });
  const canViewPermissions = ticketRoleCanManagePermissions(
    currentMember?.role,
  );
  const sameMember = (
    id: string | undefined,
    name: string | undefined,
    email?: string,
  ): boolean => {
    if (!currentMember) return false;
    if (id && (id === currentMember.id || id === currentMember.userId)) return true;
    if (name && (name === currentMember.name || name === currentMember.email)) return true;
    if (email && currentMember.email) {
      return email.toLowerCase() === currentMember.email.toLowerCase();
    }
    return false;
  };
  const surveyCount = ticketSummary?.surveyCount ?? 0;
  const summaryAssignedCount = ticketSummary?.assignedCount;
  const summarySubmittedCount = ticketSummary?.submittedCount;
  const assignedToMeCount =
    summaryAssignedCount ??
    activeTickets.filter(
      (ticket) =>
        ticket.assigneeType !== "agent" &&
        ticket.assigneeType !== "none" &&
        sameMember(ticket.assigneeMemberId, ticket.assignee),
    ).length;
  const submittedByMeCount =
    summarySubmittedCount ??
    activeTickets.filter((ticket) =>
      sameMember(ticket.reporterId, ticket.reporterName, ticket.reporterEmail),
    ).length;
  const restrictedNav = ticketRoleIsRestrictedNav(currentMember?.role);
  const canEnterIssues = ticketRoleCanEnterIssues(currentMember?.role);
  const canSubmitTicket = roleHasPermission(
    currentMember?.role,
    "submit_ticket",
  );
  const restrictedRedirect =
    restrictedNav &&
    (active !== "tickets" ||
      (pathname === ticketPaths.tickets() && scopeParam !== "submitted") ||
      pathname === ticketPaths.ticketsTasks() ||
      pathname.startsWith(`${ticketPaths.ticketsTasks()}/`));
  useEffect(() => {
    if (!restrictedRedirect) return;
    navigation?.replace(`${ticketPaths.tickets()}?scope=submitted`);
  }, [navigation, restrictedRedirect]);

  const railItems: Array<{
    id: WorkbenchSection;
    href: string;
    icon: IconComponent;
    label: string;
    badge?: number;
  }> = [
    {
      id: "dashboard",
      href: ticketPaths.ticketsDashboard(),
      icon: BarChart3,
      label: t(($) => $.nav.dashboard),
    },
    {
      id: "planning",
      href: ticketPaths.ticketsPlanning(),
      icon: Milestone,
      label: t(($) => $.nav.planning),
    },
    {
      id: "tickets",
      href: restrictedNav
        ? `${ticketPaths.tickets()}?scope=submitted`
        : ticketPaths.tickets(),
      icon: ListTodo,
      label: t(($) => $.nav.tickets),
    },
    {
      id: "versions",
      href: ticketPaths.ticketVersions(),
      icon: Layers,
      label: t(($) => $.nav.versions),
    },
    {
      id: "permissions",
      href: ticketPaths.ticketPermissions(),
      icon: Shield,
      label: t(($) => $.nav.permissions),
    },
  ];
  const visibleRailItems = restrictedNav
    ? railItems.filter((item) => item.id === "tickets")
    : canViewPermissions
      ? railItems
      : railItems.filter((item) => item.id !== "permissions");

  if (restrictedRedirect) return null;

  const surveyInboxSection = (
                  <PanelSection
                    label={tInbox(($) => $.page.title)}
                    icon={<Inbox className="size-3.5" />}
                  >
                    {surveyInboxRows.length > 0 && (
                      <PanelList data-mc="survey-inbox-list">
                        {surveyInboxRows.map((survey) => {
                          const active = activeSurveyToken === survey.token;
                          return (
                            <li key={survey.id}>
                              <AppLink
                                href={ticketPaths.ticketSurvey(survey.token)}
                                aria-current={active ? "page" : undefined}
                                data-mc="survey-inbox-row"
                                {...panelRowAnchor(active)}
                                className={cn(
                                  PANEL_ROW_CLASS,
                                  panelRowStateClass(active),
                                  "min-h-8 gap-1.5 py-1 pr-2 pl-[2.375rem] text-caption",
                                  survey.completed && "text-muted-foreground",
                                )}
                              >
                                <ListChecks
                                  className={cn(
                                    "size-3.5 shrink-0",
                                    survey.completed
                                      ? "text-muted-foreground"
                                      : "text-warning",
                                  )}
                                />
                                <span className="min-w-0 flex-1 truncate">
                                  {survey.title}
                                </span>
                                <span className="shrink-0 whitespace-nowrap text-micro tabular-nums text-muted-foreground">
                                  {formatSurveyInboxTime(survey.createdAt)}
                                </span>
                              </AppLink>
                            </li>
                          );
                        })}
                      </PanelList>
                    )}
                  </PanelSection>
  );

  return (
    <div className="flex h-svh bg-page-canvas md:bg-app-shell">
      <nav
        aria-label={t(($) => $.nav.rail_label)}
        data-slot="app-rail"
        data-mc="app-rail"
        className="no-scrollbar hidden h-full w-14 shrink-0 flex-col items-center overflow-x-hidden overflow-y-auto pt-[15px] pb-2.5 md:flex"
      >
        <TooltipHint label={t(($) => $.nav.workbench)} side="right">
          <AppLink
            href={ticketPaths.ticketsDashboard()}
            aria-label={t(($) => $.nav.workbench)}
            className="inline-flex size-[34px] shrink-0 items-center justify-center rounded-[var(--avatar-radius,var(--radius-lg))] border border-surface-border bg-surface-raised text-body font-semibold text-foreground shadow-surface outline-none transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
          >
            {t(($) => $.nav.workbench).trim().slice(0, 1).toUpperCase()}
          </AppLink>
        </TooltipHint>

        <div className="my-2 flex flex-col items-center gap-1">
          {canSubmitTicket && (
            <TooltipHint label={t(($) => $.nav.submit_ticket)} side="right">
              <button
                type="button"
                aria-label={t(($) => $.nav.submit_ticket)}
                className={RAIL_ICON_BUTTON_CLASS}
                onClick={() => {
                  setCreateExpanded(true);
                  setCreateOpen(true);
                }}
              >
                <SquarePen />
              </button>
            </TooltipHint>
          )}
          <TooltipHint label={t(($) => $.nav.search_tickets)} side="right">
            <button
              type="button"
              aria-label={t(($) => $.nav.search_tickets)}
              aria-expanded={searchOpen}
              className={RAIL_ICON_BUTTON_CLASS}
              onClick={() => setSearchOpen(true)}
            >
              <Search />
            </button>
          </TooltipHint>
        </div>

        <ul className="flex flex-col items-center gap-0.5">
          {visibleRailItems.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <li key={item.id}>
                <TooltipHint label={item.label} side="right">
                  <AppLink
                    href={item.href}
                    aria-label={item.label}
                    aria-current={isActive ? "page" : undefined}
                    className="group relative flex size-12 shrink-0 flex-col items-center justify-center gap-1 rounded-rail-item text-rail-item transition-colors outline-none hover:bg-rail-item-hover hover:text-rail-item-active-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring aria-[current=page]:bg-rail-item-active aria-[current=page]:font-medium aria-[current=page]:text-rail-item-active-foreground"
                  >
                    <Icon className="size-5" />
            <span className="max-w-full truncate px-0.5 text-micro">
                      {item.label}
                    </span>
                    {item.badge ? (
                      <span
                        aria-hidden
                        className="absolute top-1 right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-micro font-medium text-brand-foreground ring-2 ring-app-shell"
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </AppLink>
                </TooltipHint>
              </li>
            );
          })}
        </ul>

        <div className="mt-auto flex flex-col items-center gap-1 pt-2">
          {canEnterIssues && (
            <TooltipHint label={t(($) => $.nav.enter_issues)} side="right">
              <a
                href={issuesHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t(($) => $.nav.enter_issues)}
                className={RAIL_ICON_BUTTON_CLASS}
              >
                <IssuesEntryIcon />
              </a>
            </TooltipHint>
          )}
          {!restrictedNav && (
            <TooltipHint label={t(($) => $.nav.settings)} side="right">
              <AppLink
                href={ticketPaths.ticketSettings()}
                aria-label={t(($) => $.nav.settings)}
                aria-current={active === "settings" ? "page" : undefined}
                className={RAIL_ICON_BUTTON_CLASS}
              >
                <SettingsIcon />
              </AppLink>
            </TooltipHint>
          )}
          <AccountMenu
            variant="icon"
            minimal
            settingsBaseHref={
              lastWorkspaceSlug
                ? paths.workspace(lastWorkspaceSlug).settings()
                : ticketPaths.ticketSettings()
            }
          />
        </div>
      </nav>

      <main
        data-mc="page"
        className="relative flex min-h-0 min-w-0 flex-1 flex-row overflow-hidden bg-page-canvas md:my-2 md:mr-2 md:rounded-page md:shadow-page md:ring-1 md:ring-page-border"
      >
        <aside
          data-slot="space-panel"
          data-mc="sidebar"
          data-state="expanded"
          className="relative hidden w-[clamp(200px,var(--sidebar-panel-width,280px),320px)] shrink-0 justify-end overflow-hidden md:flex"
        >
          <div className="flex h-full w-[clamp(200px,var(--sidebar-panel-width,280px),320px)] shrink-0 flex-col overflow-hidden border-r border-border">
            <PanelHeader title={spaceTitle} as="h1" />
            {active === "settings" ? (
              <TicketSettingsSidebar
                activeTab={tabParam === "requirements" ? "requirements" : "runtime"}
              />
            ) : (
            <PanelBody>
              {active === "dashboard" && (
                <PanelSection label={t(($) => $.nav.section_views)}>
                  <PanelList>
                    <PanelLink
                      href={ticketPaths.ticketsDashboard()}
                      label={t(($) => $.dashboard.tab_overview)}
                      active={tabParam !== "risks"}
                      icon={<BarChart3 />}
                    />
                    <PanelLink
                      href={`${ticketPaths.ticketsDashboard()}?tab=risks`}
                      label={t(($) => $.dashboard.tab_risks)}
                      active={tabParam === "risks"}
                      icon={<CircleAlert />}
                    />
                  </PanelList>
                </PanelSection>
              )}

              {active === "tickets" && (
                restrictedNav ? (
                  <>
                    {surveyInboxSection}
                    <PanelSection label={t(($) => $.nav.section_views)}>
                      <PanelList>
                        <PanelLink
                          href={`${ticketPaths.tickets()}?scope=submitted`}
                          label={t(($) => $.nav.submitted)}
                          active
                          icon={<Send />}
                          trailing={<PanelCount value={submittedByMeCount} />}
                        />
                      </PanelList>
                    </PanelSection>
                  </>
                ) : (
                <>
                  {surveyInboxSection}

                  <PanelSection label={t(($) => $.nav.section_views)}>
                    <PanelList>
                      <PanelLink
                        href={ticketPaths.tickets()}
                        label={t(($) => $.nav.all_tickets)}
                        active={!onTasksPage && !scopeParam && !projectParam && !onSurveyListPage}
                        icon={<ListTodo />}
                        trailing={<PanelCount value={allTicketCount} />}
                      />
                      <PanelLink
                        href={`${ticketPaths.tickets()}?scope=mine`}
                        label={t(($) => $.nav.mine)}
                        active={!onTasksPage && scopeParam === "mine"}
                        icon={<CircleUser />}
                        trailing={<PanelCount value={assignedToMeCount} />}
                      />
                      <PanelLink
                        href={`${ticketPaths.tickets()}?scope=submitted`}
                        label={t(($) => $.nav.submitted)}
                        active={!onTasksPage && scopeParam === "submitted"}
                        icon={<Send />}
                        trailing={<PanelCount value={submittedByMeCount} />}
                      />
                      <PanelLink
                        href={ticketPaths.ticketsSurveys()}
                        label={t(($) => $.survey_info.title)}
                        active={onSurveyListPage}
                        icon={<FileText />}
                        trailing={<PanelCount value={surveyCount} />}
                      />
                    </PanelList>
                  </PanelSection>

                  <PanelSection label={t(($) => $.nav.section_tasks)}>
                    <PanelList>
                      <PanelLink
                        href={tasksHref()}
                        label={t(($) => $.nav.all_tasks)}
                        active={
                          onTasksPage && !["my_work", "working", "subscribed"].includes(tasksView)
                        }
                        icon={<ListTodo />}
                      />
                      <PanelLink
                        href={tasksHref("my_work")}
                        label={t(($) => $.nav.my_work)}
                        active={onTasksPage && tasksView === "my_work"}
                        icon={<CircleUser />}
                      />
                      <PanelLink
                        href={tasksHref("working")}
                        label={t(($) => $.nav.running)}
                        active={onTasksPage && tasksView === "working"}
                        icon={<Bot />}
                      />
                      <PanelLink
                        href={tasksHref("subscribed")}
                        label={t(($) => $.nav.subscribed)}
                        active={onTasksPage && tasksView === "subscribed"}
                        icon={<Bell />}
                      />
                    </PanelList>
                  </PanelSection>

                  <PanelSection label={t(($) => $.nav.section_projects)}>
                    <PanelList>
                      {projects.map((project) => {
                        const count = ticketSummary
                          ? (ticketSummary.projects[project.id] ?? 0)
                          : tickets.filter(
                              (ticket) => ticket.projectId === project.id,
                            ).length;
                        return (
                          <PanelLink
                            key={project.id}
                            href={`${ticketPaths.tickets()}?project=${encodeURIComponent(project.id)}`}
                            label={project.name}
                            active={projectParam === project.id}
                            icon={<FolderKanban />}
                            trailing={<PanelCount value={count} />}
                          />
                        );
                      })}
                      {noProjectCount > 0 && (
                        <PanelLink
                          href={`${ticketPaths.tickets()}?project=__none__`}
                          label={t(($) => $.common.no_project)}
                          active={projectParam === "__none__"}
                          icon={<FolderKanban />}
                          trailing={<PanelCount value={noProjectCount} />}
                        />
                      )}
                    </PanelList>
                  </PanelSection>
                </>
                )
              )}

              {active === "planning" && (
                <>
                  <PanelSection label={t(($) => $.nav.section_planning)}>
                    <PanelList>
                      <PanelLink
                        href={ticketPaths.ticketsPlanning()}
                        label={t(($) => $.nav.all_plans)}
                        active={!projectParam}
                        icon={<Milestone />}
                        trailing={<PanelCount value={plans.length} />}
                      />
                    </PanelList>
                  </PanelSection>

                  <PanelSection label={t(($) => $.nav.section_projects)}>
                    <PanelList>
                      {projects.map((project) => {
                        const count = plans.filter(
                          (plan) => plan.projectId === project.id,
                        ).length;
                        return (
                          <PanelLink
                            key={project.id}
                            href={`${ticketPaths.ticketsPlanning()}?project=${encodeURIComponent(project.id)}`}
                            label={project.name}
                            active={projectParam === project.id}
                            icon={<FolderKanban />}
                            trailing={<PanelCount value={count} />}
                          />
                        );
                      })}
                    </PanelList>
                  </PanelSection>
                </>
              )}

              {active === "versions" && (
                <>
                  <PanelSection label={t(($) => $.nav.section_views)}>
                    <PanelList>
                      <PanelLink
                        href={ticketPaths.ticketVersions()}
                        label={t(($) => $.nav.all_versions)}
                        active={!projectParam}
                        icon={<Layers />}
                        trailing={<PanelCount value={versions.length} />}
                      />
                    </PanelList>
                  </PanelSection>

                  <PanelSection label={t(($) => $.nav.section_projects)}>
                    <PanelList>
                      {projects.map((project) => {
                        const count = versions.filter(
                          (version) => version.projectId === project.id,
                        ).length;
                        return (
                          <PanelLink
                            key={project.id}
                            href={`${ticketPaths.ticketVersions()}?project=${encodeURIComponent(project.id)}`}
                            label={project.name}
                            active={projectParam === project.id}
                            icon={<FolderKanban />}
                            trailing={<PanelCount value={count} />}
                          />
                        );
                      })}
                    </PanelList>
                  </PanelSection>
                </>
              )}

              {active === "permissions" && (
                <PanelSection label={t(($) => $.nav.section_permissions)}>
                  <PanelList>
                    <PanelLink
                      href={`${ticketPaths.ticketPermissions()}?tab=members`}
                      label={t(($) => $.permissions.tabs.members)}
                      active={tabParam !== "roles"}
                      icon={<Users />}
                      trailing={<PanelCount value={memberCount} />}
                    />
                    <PanelLink
                      href={`${ticketPaths.ticketPermissions()}?tab=roles`}
                      label={t(($) => $.permissions.tabs.roles)}
                      active={tabParam === "roles"}
                      icon={<Shield />}
                    />
                  </PanelList>
                </PanelSection>
              )}
            </PanelBody>
            )}
          </div>
        </aside>

        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 md:hidden">
            <AppLink
              href={ticketPaths.ticketsDashboard()}
              aria-label={t(($) => $.nav.workbench)}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-surface-border bg-surface-raised text-caption font-semibold text-foreground shadow-surface"
            >
              {t(($) => $.nav.workbench).trim().slice(0, 1).toUpperCase()}
            </AppLink>
            <nav
              aria-label={t(($) => $.nav.section_delivery)}
              className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
            >
              {visibleRailItems.map((item) => {
                const isActive = active === item.id;
                return (
                  <AppLink
                    key={item.id}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "shrink-0 rounded-md px-2 py-1 text-caption font-medium transition-colors",
                      isActive
                        ? "bg-surface-selected text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </AppLink>
                );
              })}
              {!restrictedNav && (
                <AppLink
                  href={ticketPaths.ticketSettings()}
                  aria-current={active === "settings" ? "page" : undefined}
                  className={cn(
                    "shrink-0 rounded-md px-2 py-1 text-caption font-medium transition-colors",
                    active === "settings"
                      ? "bg-surface-selected text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(($) => $.nav.settings)}
                </AppLink>
              )}
            </nav>
            <InitialAvatar name={userName || "?"} size="md" />
          </div>
          {children}
        </div>
      </main>
      <TicketSearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onCreateTicket={() => {
          setCreateExpanded(false);
          setCreateOpen(true);
        }}
        canCreate={canSubmitTicket}
        restricted={restrictedNav}
      />
      <CreateTicketDialog
        open={createOpen && canSubmitTicket}
        onOpenChange={setCreateOpen}
        initialExpanded={createExpanded}
        onCreated={(ticket) => {
          toast.success(
            t(($) => $.detail.ticket_created, { ticket: ticket.ticketNumber }),
          );
          window.dispatchEvent(
            new CustomEvent("multica:ticket-created", { detail: ticket }),
          );
        }}
      />
    </div>
  );
}
