"use client";

import { useEffect, useState, type ReactNode } from "react";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import {
  BarChart3,
  CircleAlert,
  CircleUser,
  FolderKanban,
  Layers,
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
  PanelBody,
  PanelCount,
  PanelHeader,
  PanelLink,
  PanelList,
  PanelSection,
} from "../layout/panel-nav";
import { RAIL_ICON_BUTTON_CLASS } from "../layout/rail-styles";
import { IssuesEntryIcon } from "./components/ticket-icons";
import { InitialAvatar } from "./labels";
import { listPlans, listProjects, listTickets, listVersions } from "./mock-data";
import { listMembers } from "./permissions-data";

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
  const { t: tLayout } = useT("layout");
  const user = useAuthStore((state) => state.user);
  const navigation = useOptionalNavigation();
  const projectParam = navigation?.searchParams.get("project") ?? "";
  const scopeParam = navigation?.searchParams.get("scope") ?? "";
  const tabParam = navigation?.searchParams.get("tab") ?? "";
  const userName = user?.name || user?.email || "";
  const [lastWorkspaceSlug, setLastWorkspaceSlug] = useState("");
  useEffect(() => {
    setLastWorkspaceSlug(readLastWorkspaceSlug());
  }, []);
  const issuesHref = lastWorkspaceSlug
    ? paths.workspace(lastWorkspaceSlug).issues()
    : "/issues";
  const projects = listProjects();
  const tickets = listTickets();
  const plans = listPlans();
  const versions = listVersions();
  const memberCount = listMembers().length;
  const noProjectCount = tickets.filter((ticket) => !ticket.projectId).length;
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
      href: ticketPaths.tickets(),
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
    {
      id: "settings",
      href: ticketPaths.ticketSettings(),
      icon: SettingsIcon,
      label: t(($) => $.nav.settings),
    },
  ];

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
          <TooltipHint label={t(($) => $.nav.submit_ticket)} side="right">
            <AppLink
              href={`${ticketPaths.tickets()}?new=1`}
              aria-label={t(($) => $.nav.submit_ticket)}
              className={RAIL_ICON_BUTTON_CLASS}
            >
              <SquarePen />
            </AppLink>
          </TooltipHint>
          <TooltipHint label={t(($) => $.nav.search_tickets)} side="right">
            <button
              type="button"
              aria-label={t(($) => $.nav.search_tickets)}
              className={RAIL_ICON_BUTTON_CLASS}
              onClick={() => {
                navigation?.push(ticketPaths.tickets());
                window.setTimeout(() => {
                  const root = document.querySelector<HTMLElement>(
                    "[data-collection-search]",
                  );
                  if (!root) return;
                  if (root.getAttribute("data-collection-search") === "closed") {
                    root.querySelector<HTMLButtonElement>("button")?.click();
                  }
                  window.setTimeout(() => {
                    root.querySelector<HTMLInputElement>("input")?.focus();
                  }, 40);
                }, 120);
              }}
            >
              <Search />
            </button>
          </TooltipHint>
        </div>

        <ul className="flex flex-col items-center gap-0.5">
          {railItems.map((item) => {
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
          <TooltipHint label={t(($) => $.nav.enter_issues)} side="right">
            <AppLink
              href={issuesHref}
              aria-label={t(($) => $.nav.enter_issues)}
              className={RAIL_ICON_BUTTON_CLASS}
            >
              <IssuesEntryIcon />
            </AppLink>
          </TooltipHint>
          <span aria-hidden="true" className="my-1 h-px w-6 bg-border/60" />
          <TooltipHint label={userName || tLayout(($) => $.account.trigger)} side="right">
            {userName ? (
              <span className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-surface text-caption font-medium text-foreground">
                {userName.trim().slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <span className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-surface text-muted-foreground">
                <CircleUser className="size-4" />
              </span>
            )}
          </TooltipHint>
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
                <>
                  <PanelSection label={t(($) => $.nav.section_views)}>
                    <PanelList>
                      <PanelLink
                        href={ticketPaths.tickets()}
                        label={t(($) => $.nav.all_tickets)}
                        active={!scopeParam && !projectParam}
                        icon={<ListTodo />}
                        trailing={<PanelCount value={tickets.length} />}
                      />
                      <PanelLink
                        href={`${ticketPaths.tickets()}?scope=mine`}
                        label={t(($) => $.nav.mine)}
                        active={scopeParam === "mine"}
                        icon={<CircleUser />}
                      />
                      <PanelLink
                        href={`${ticketPaths.tickets()}?scope=submitted`}
                        label={t(($) => $.nav.submitted)}
                        active={scopeParam === "submitted"}
                        icon={<Send />}
                      />
                    </PanelList>
                  </PanelSection>

                  <PanelSection label={t(($) => $.nav.section_projects)}>
                    <PanelList>
                      {projects.map((project) => {
                        const count = tickets.filter(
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

              {active === "settings" && (
                <PanelSection label={t(($) => $.nav.section_settings)}>
                  <PanelList>
                    <PanelLink
                      href={ticketPaths.ticketSettings()}
                      label={t(($) => $.nav.settings)}
                      active
                      icon={<SettingsIcon />}
                    />
                  </PanelList>
                </PanelSection>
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
              {railItems.map((item) => {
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
            </nav>
            <InitialAvatar name={userName || "?"} size="md" />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
