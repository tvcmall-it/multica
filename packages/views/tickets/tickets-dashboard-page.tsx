"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Progress } from "@multica/ui/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@multica/ui/components/ui/tabs";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  BarChart3,
  Check,
  ChevronDown,
  CircleAlert,
  Clock,
  Flag,
  FolderKanban,
  Layers,
  RefreshCw,
  Target,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ticketPaths as paths } from "./routes";
import { AppLink, useNavigation } from "../navigation";
import { useT } from "../i18n";
import { ReadonlyContent } from "../editor";
import { PageHeader } from "../layout/page-header";
import { KpiCard } from "./components/kpi-card";
import { TicketRow } from "./components/ticket-list";
import {
  IssueStatusIcon,
  RELEASE_TONE,
  RUN_TONE,
  StatusBadge,
  TicketStatusIcon,
  useTicketLabels,
} from "./labels";
import {
  findProject,
  listExecutionIssues,
  listPlans,
  listProjects,
  listReleases,
  listTickets,
  listVersions,
  MOCK_TODAY,
} from "./mock-data";
import {
  getPlanProgress,
  isTicketDone,
  isTicketOverdue,
} from "./progress";
import { TicketWorkbenchShell } from "./workbench-shell";
import type { TicketSource } from "./types";

const SOURCE_ORDER: TicketSource[] = ["business", "product", "developer", "customer", "system"];

type DashboardTab = "overview" | "risks";

export function TicketsDashboardPage() {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const projects = listProjects();
  const { searchParams, replace } = useNavigation();
  const [projectId, setProjectId] = useState("");
  const tab: DashboardTab = searchParams.get("tab") === "risks" ? "risks" : "overview";
  const setTab = (next: DashboardTab) => {
    replace(
      next === "risks"
        ? `${paths.ticketsDashboard()}?tab=risks`
        : paths.ticketsDashboard(),
    );
  };
  const [refreshKey, setRefreshKey] = useState(0);

  void refreshKey;
  const tickets = listTickets().filter((ticket) => !projectId || ticket.projectId === projectId);
  const plans = listPlans(projectId || undefined);
  const versions = listVersions(projectId || undefined);
  const releases = listReleases().filter((release) => !projectId || release.projectId === projectId);
  const execution = listExecutionIssues(projectId || undefined);

  const pendingReview = tickets.filter((ticket) => ticket.status === "pending");
  const acceptedTickets = tickets.filter((ticket) => ticket.status === "accepted");
  const scheduledTickets = tickets.filter((ticket) => ticket.status === "scheduled");
  const inProgress = tickets.filter((ticket) => ticket.status === "in_progress");
  const launched = tickets.filter((ticket) => isTicketDone(ticket.status));
  const deferred = tickets.filter((ticket) => ticket.status === "deferred");
  const overdue = tickets.filter((ticket) => isTicketOverdue(ticket, MOCK_TODAY));
  const failedIssues = execution.filter(
    ({ issue }) => issue.run?.status === "failed" || issue.syncStatus === "failed",
  );
  const activePlan = plans.find((plan) => plan.status === "active") ?? plans[0];
  const currentVersion =
    versions.find((version) => version.status === "ready") ??
    versions.find((version) => version.status === "active") ??
    versions.find((version) => version.status === "planning");
  const latestRelease = releases.find((release) => release.status === "succeeded") ?? releases[0];

  const planProgress = activePlan ? getPlanProgress(activePlan, tickets.filter((ticket) => ticket.projectId === activePlan.projectId)) : null;

  const issueRunCount = execution.filter(({ issue }) => issue.run?.status === "running").length;

  return (
    <TicketWorkbenchShell active="dashboard">
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as DashboardTab)}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <PageHeader>
          <div className="flex min-w-0 flex-1 items-center gap-2 self-stretch">
            <h1 className="flex min-w-0 items-center gap-2 px-2 text-body font-medium">
              <BarChart3 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{t(($) => $.dashboard.title)}</span>
            </h1>
            <TabsList variant="line" className="shrink-0 gap-0 p-0 group-data-horizontal/tabs:h-full">
              <TabsTrigger value="overview" className="h-full rounded-none px-2.5">
                {t(($) => $.dashboard.tab_overview)}
              </TabsTrigger>
              <TabsTrigger value="risks" className="h-full rounded-none px-2.5">
                {t(($) => $.dashboard.tab_risks)}
              </TabsTrigger>
            </TabsList>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-caption text-muted-foreground">
                    <FolderKanban className="size-3.5" />
                    {findProject(projectId)?.name ?? t(($) => $.common.all_projects)}
                    <ChevronDown className="size-3" />
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => setProjectId("")}
                    className="justify-between"
                  >
                    {t(($) => $.common.all_projects)}
                    {!projectId && <Check />}
                  </DropdownMenuItem>
                  {projects.map((project) => (
                    <DropdownMenuItem
                      key={project.id}
                      onClick={() => setProjectId(project.id)}
                      className="justify-between"
                    >
                      {project.name}
                      {projectId === project.id && <Check />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <IconButton
              label={t(($) => $.dashboard.refresh)}
              tooltipSide="bottom"
              className="text-muted-foreground"
              onClick={() => setRefreshKey((key) => key + 1)}
            >
              <RefreshCw />
            </IconButton>
          </div>
        </PageHeader>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-6xl p-6">
            <TabsContent value="overview" className="space-y-5">
              <div className="grid grid-cols-1 divide-y rounded-lg border bg-card sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
                <KpiCard
                  label={t(($) => $.dashboard.kpi_pending)}
                  value={pendingReview.length}
                  hint={t(($) => $.dashboard.kpi_pending_hint)}
                  accent="brand"
                />
                <KpiCard
                  label={t(($) => $.dashboard.kpi_accepted)}
                  value={acceptedTickets.length}
                  hint={t(($) => $.dashboard.kpi_accepted_hint)}
                />
                <KpiCard
                  label={t(($) => $.dashboard.kpi_in_progress)}
                  value={inProgress.length}
                  hint={t(($) => $.dashboard.kpi_in_progress_hint, {
                    running: issueRunCount,
                  })}
                />
                <KpiCard
                  label={t(($) => $.dashboard.kpi_launched)}
                  value={launched.length}
                  hint={t(($) => $.dashboard.kpi_launched_hint, { total: tickets.length })}
                  accent="success"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <SummaryCard
                  icon={Layers}
                  label={t(($) => $.dashboard.current_version)}
                  value={
                    currentVersion
                      ? `${currentVersion.versionNumber} · ${labels.versionStatus[currentVersion.status]}`
                      : t(($) => $.dashboard.no_active_version)
                  }
                  hint={currentVersion?.name}
                  href={paths.ticketVersions()}
                />
                <SummaryCard
                  icon={Flag}
                  label={t(($) => $.dashboard.scheduled_count)}
                  value={scheduledTickets.length}
                  hint={t(($) => $.dashboard.scheduled_hint)}
                  href={paths.tickets()}
                />
                <SummaryCard
                  icon={Clock}
                  label={t(($) => $.dashboard.overdue)}
                  value={overdue.length}
                  tone={overdue.length > 0 ? "danger" : "default"}
                  hint={t(($) => $.dashboard.overdue_hint)}
                  href={`${paths.tickets()}?scope=all`}
                />
                <SummaryCard
                  icon={CircleAlert}
                  label={t(($) => $.dashboard.agent_failed)}
                  value={failedIssues.length}
                  tone={failedIssues.length > 0 ? "danger" : "default"}
                  hint={t(($) => $.dashboard.agent_failed_hint)}
                  href={paths.tickets()}
                />
              </div>

              <section className="rounded-lg border bg-card p-5">
                <h2 className="text-caption font-medium uppercase tracking-wider text-muted-foreground">
                  {t(($) => $.dashboard.pipeline_title)}
                </h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                  <PipelineStage
                    label={t(($) => $.dashboard.stage_pending)}
                    count={pendingReview.length}
                    hint={t(($) => $.dashboard.stage_pending_hint)}
                  />
                  <PipelineStage
                    label={t(($) => $.dashboard.stage_accepted)}
                    count={acceptedTickets.length}
                    hint={t(($) => $.dashboard.stage_accepted_hint)}
                  />
                  <PipelineStage
                    label={t(($) => $.dashboard.stage_scheduled)}
                    count={scheduledTickets.length}
                    hint={t(($) => $.dashboard.stage_scheduled_hint)}
                  />
                  <PipelineStage
                    label={t(($) => $.dashboard.stage_in_progress)}
                    count={inProgress.length}
                    hint={t(($) => $.dashboard.stage_in_progress_hint, { running: issueRunCount })}
                  />
                  <PipelineStage
                    label={t(($) => $.dashboard.stage_launched)}
                    count={launched.length}
                    hint={t(($) => $.dashboard.stage_launched_hint)}
                  />
                  <PipelineStage
                    label={t(($) => $.dashboard.stage_deferred)}
                    count={deferred.length}
                    hint={t(($) => $.dashboard.stage_deferred_hint)}
                  />
                </div>
              </section>

              <section className="rounded-lg border bg-card p-5">
                <h2 className="text-caption font-medium uppercase tracking-wider text-muted-foreground">
                  {t(($) => $.dashboard.source_title)}
                </h2>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {SOURCE_ORDER.map((source) => (
                    <div
                      key={source}
                      className="rounded-lg border border-border bg-background px-3 py-2"
                    >
                      <p className="truncate text-caption text-muted-foreground">
                        {labels.source[source]}
                      </p>
                      <p className="mt-0.5 text-title-sm font-semibold tabular-nums text-foreground">
                        {tickets.filter((ticket) => ticket.source === source).length}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              <div>
                <section className="rounded-lg border bg-card p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-2 text-title-sm font-semibold">
                      <Target className="size-4 text-muted-foreground" />
                      {t(($) => $.dashboard.plan_section)}
                    </h2>
                    <Button variant="ghost" size="xs" nativeButton={false} render={<AppLink href={paths.ticketsPlanning()} />}>
                      {t(($) => $.dashboard.view_planning)}
                    </Button>
                  </div>
                  {activePlan && planProgress ? (
                    <>
                      <p className="mt-3 text-body font-medium text-foreground">{activePlan.name}</p>
                      <p className="mt-1 text-caption text-muted-foreground">{activePlan.objective}</p>
                      <div className="mt-4 flex items-center justify-between text-caption">
                        <span className="text-muted-foreground">
                          {t(($) => $.dashboard.committed_detail, {
                            done: planProgress.committedDone,
                            total: planProgress.committedTotal,
                          })}
                        </span>
                        <span className="font-medium tabular-nums text-foreground">
                          {planProgress.committedPercent}%
                        </span>
                      </div>
                      <Progress value={planProgress.committedPercent} className="mt-2" />
                      <div className="mt-3 space-y-1.5">
                        {activePlan.items
                          .filter((item) => item.commitment)
                          .slice(0, 3)
                          .map((item) => {
                            const ticket = tickets.find((entry) => entry.id === item.ticketId);
                            if (!ticket) return null;
                            return (
                              <AppLink
                                key={item.ticketId}
                                href={paths.ticketDetail(ticket.id)}
                                className="flex items-center gap-2 rounded-md px-1 py-1 text-body transition-colors hover:bg-surface-hover"
                              >
                                <TicketStatusIcon status={ticket.status} />
                                <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                                  {ticket.ticketNumber}
                                </span>
                                <span className="min-w-0 flex-1 truncate">{ticket.title}</span>
                              </AppLink>
                            );
                          })}
                      </div>
                    </>
                  ) : (
                    <p className="mt-4 text-body text-muted-foreground">
                      {t(($) => $.dashboard.no_plan)}
                    </p>
                  )}
                </section>
              </div>

              <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
                <section className="overflow-hidden rounded-lg border bg-card">
                  <div className="flex items-center justify-between px-4 py-3">
                    <h2 className="text-title-sm font-semibold">
                      {t(($) => $.dashboard.recent_tickets)}
                    </h2>
                    <Button variant="ghost" size="xs" nativeButton={false} render={<AppLink href={paths.tickets()} />}>
                      {t(($) => $.nav.all_tickets)}
                    </Button>
                  </div>
                  <div className="border-t border-border">
                    {tickets.slice(0, 6).map((ticket, index) => (
                      <TicketRow
                        key={ticket.id}
                        ticket={ticket}
                        parity={index % 2 === 0 ? "even" : "odd"}
                      />
                    ))}
                  </div>
                </section>

                <section className="rounded-lg border bg-card p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-title-sm font-semibold">
                      {t(($) => $.dashboard.latest_release)}
                    </h2>
                    <Button variant="ghost" size="xs" nativeButton={false} render={<AppLink href={paths.ticketVersions()} />}>
                      {t(($) => $.nav.versions)}
                    </Button>
                  </div>
                  {latestRelease ? (
                    <div className="mt-3 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-body font-medium">
                          {latestRelease.releaseNumber}
                        </span>
                        <StatusBadge tone={RELEASE_TONE[latestRelease.status]}>
                          {labels.releaseStatus[latestRelease.status]}
                        </StatusBadge>
                        <span className="text-caption text-muted-foreground">
                          {labels.environment[latestRelease.environment]}
                        </span>
                      </div>
                      <p className="text-caption text-muted-foreground">
                        {latestRelease.deployedAt ?? latestRelease.createdAt}
                      </p>
                      {latestRelease.releaseNotes && (
                        <ReadonlyContent
                          content={latestRelease.releaseNotes}
                          className="text-caption text-muted-foreground"
                        />
                      )}
                    </div>
                  ) : (
                    <p className="mt-3 text-body text-muted-foreground">
                      {t(($) => $.dashboard.no_release)}
                    </p>
                  )}
                </section>
              </div>
            </TabsContent>

            <TabsContent value="risks" className="space-y-5">
              <RiskSection
                title={t(($) => $.dashboard.risk_execution)}
                count={failedIssues.length}
                empty={t(($) => $.dashboard.no_risks)}
              >
                {failedIssues.map(({ ticket, issue }) => (
                  <AppLink
                    key={`${ticket.id}-${issue.id}`}
                    href={paths.ticketDetail(ticket.id)}
                    className="flex items-center gap-3 border-b border-border px-4 py-2.5 text-body transition-colors last:border-b-0 hover:bg-surface-hover"
                  >
                    <IssueStatusIcon status={issue.status} />
                    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                      {issue.identifier}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{issue.title}</span>
                    <StatusBadge tone={RUN_TONE[issue.run?.status ?? "failed"]}>
                      {issue.run
                        ? labels.runStatus[issue.run.status]
                        : labels.syncStatus[issue.syncStatus]}
                    </StatusBadge>
                    <span className="shrink-0 text-caption text-muted-foreground">
                      {ticket.ticketNumber}
                    </span>
                  </AppLink>
                ))}
              </RiskSection>

              <RiskSection
                title={t(($) => $.dashboard.risk_deferred)}
                count={deferred.length}
                empty={t(($) => $.dashboard.no_risks)}
              >
                {deferred.map((ticket, index) => (
                  <TicketRow
                    key={ticket.id}
                    ticket={ticket}
                    parity={index % 2 === 0 ? "even" : "odd"}
                  />
                ))}
              </RiskSection>

              <RiskSection
                title={t(($) => $.dashboard.risk_overdue)}
                count={overdue.length}
                empty={t(($) => $.dashboard.no_risks)}
              >
                {overdue.map((ticket, index) => (
                  <TicketRow
                    key={ticket.id}
                    ticket={ticket}
                    parity={index % 2 === 0 ? "even" : "odd"}
                  />
                ))}
              </RiskSection>
            </TabsContent>
          </div>
        </div>
      </Tabs>
    </TicketWorkbenchShell>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  hint,
  href,
  tone = "default",
}: {
  icon: typeof Layers;
  label: string;
  value: string | number;
  hint?: string;
  href: string;
  tone?: "default" | "danger";
}) {
  return (
    <AppLink
      href={href}
      className="flex flex-col gap-1.5 rounded-lg border bg-card p-4 transition-colors hover:border-ring/50 hover:bg-surface-hover/30"
    >
      <span className="flex items-center gap-2 text-caption text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </span>
      <span
        className={cn(
          "truncate text-title-sm font-semibold tabular-nums",
          tone === "danger" ? "text-destructive" : "text-foreground",
        )}
      >
        {value}
      </span>
      {hint && <span className="truncate text-caption text-muted-foreground">{hint}</span>}
    </AppLink>
  );
}

function PipelineStage({
  label,
  count,
  hint,
}: {
  label: string;
  count: number;
  hint: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-background px-3 py-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="mt-1 text-title font-semibold tabular-nums text-foreground">{count}</p>
      <p className="mt-0.5 truncate text-caption text-muted-foreground">{hint}</p>
    </div>
  );
}

function RiskSection({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center gap-2 px-4 py-3">
        <h2 className="text-title-sm font-semibold">{title}</h2>
        <span className="rounded-full bg-muted px-1.5 py-0.5 text-micro font-medium tabular-nums text-muted-foreground">
          {count}
        </span>
      </div>
      <div className="border-t border-border">
        {count === 0 ? (
          <p className="px-4 py-8 text-center text-body text-muted-foreground">{empty}</p>
        ) : (
          children
        )}
      </div>
    </section>
  );
}
