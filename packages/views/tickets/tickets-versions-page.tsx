"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Input } from "@multica/ui/components/ui/input";
import { Progress } from "@multica/ui/components/ui/progress";
import {
  Check,
  ChevronDown,
  CircleAlert,
  ExternalLink,
  FolderKanban,
  Layers,
  Plus,
  Rocket,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ticketPaths as paths } from "./routes";
import {
  ContentEditor,
  ReadonlyContent,
  type ContentEditorRef,
} from "../editor";
import { useT } from "../i18n";
import { useNavigation } from "../navigation";
import { uploadTicketEditorFile } from "./components/ticket-editor-upload";
import { CollectionPageState } from "../layout/collection-page";
import { PageHeader } from "../layout/page-header";
import {
  IssueStatusIcon,
  PriorityIcon,
  RELEASE_TONE,
  StatusBadge,
  VERSION_TONE,
  useTicketLabels,
} from "./labels";
import { PillButton } from "./components/pill-button";
import { TicketRow } from "./components/ticket-list";
import {
  addRelease,
  findProject,
  listProjects,
  listReleases,
  listRequirements,
  listTicketIssues,
  listTickets,
  listVersions,
  updateRelease,
  updateVersion,
  updateVersionTickets,
} from "./mock-data";
import { getVersionProgress } from "./progress";
import { TicketWorkbenchShell } from "./workbench-shell";
import type {
  ProjectVersion,
  Release,
  ReleaseEnvironment,
  Ticket,
  VersionStatus,
} from "./types";

const VERSION_STATUSES: VersionStatus[] = [
  "planning",
  "active",
  "ready",
  "released",
  "cancelled",
];

export function TicketsVersionsPage() {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const projects = listProjects();
  const { searchParams, replace } = useNavigation();
  const projectParam = searchParams.get("project") ?? "";
  const [projectId, setProjectId] = useState(() => {
    return projects.some((project) => project.id === projectParam)
      ? projectParam
      : (projects[0]?.id ?? "");
  });
  const [versions, setVersions] = useState<ProjectVersion[]>(() => listVersions());
  const [tickets, setTickets] = useState<Ticket[]>(() =>
    listTickets().filter((ticket) => !ticket.archivedAt),
  );
  const [releases, setReleases] = useState<Release[]>(() => listReleases());
  const [selectedVersionId, setSelectedVersionId] = useState<string>("");
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseEnv, setReleaseEnv] = useState<ReleaseEnvironment>("production");
  const [releaseNumber, setReleaseNumber] = useState("");
  const [releaseNotes, setReleaseNotes] = useState("");
  const releaseNotesRef = useRef<ContentEditorRef>(null);

  const projectVersions = versions.filter((version) => version.projectId === projectId);
  const selectedVersion =
    projectVersions.find((version) => version.id === selectedVersionId) ?? projectVersions[0];

  useEffect(() => {
    if (projectParam && projects.some((project) => project.id === projectParam)) {
      setProjectId(projectParam);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectParam]);

  useEffect(() => {
    if (!selectedVersion) {
      setSelectedVersionId("");
      return;
    }
    if (!projectVersions.some((version) => version.id === selectedVersionId)) {
      setSelectedVersionId(selectedVersion.id);
    }
  }, [projectVersions, selectedVersion, selectedVersionId]);

  const refresh = () => {
    setVersions(listVersions());
    setTickets(listTickets().filter((ticket) => !ticket.archivedAt));
    setReleases(listReleases());
  };

  const openReleaseDialog = (version: ProjectVersion) => {
    setReleaseNumber(version.versionNumber);
    setReleaseNotes(version.releaseNotes);
    setReleaseEnv("production");
    setReleaseOpen(true);
  };

  return (
    <TicketWorkbenchShell active="versions">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[clamp(200px,var(--sidebar-panel-width,280px),320px)] shrink-0 flex-col border-r border-border">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
            <Layers className="size-4 text-muted-foreground" />
            <h1 className="text-title-sm font-semibold">{t(($) => $.versions.title)}</h1>
          </div>
          <div className="border-b border-border p-2">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <PillButton className="h-8 w-full justify-between px-2.5">
                    <FolderKanban className="size-3.5 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-left">
                      {findProject(projectId)?.name}
                    </span>
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  </PillButton>
                }
              />
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuGroup>
                  {projects.map((project) => (
                    <DropdownMenuItem
                      key={project.id}
                      onClick={() => {
                        setProjectId(project.id);
                        setSelectedVersionId("");
                        replace(
                          `${paths.ticketVersions()}?project=${encodeURIComponent(project.id)}`,
                        );
                      }}
                      className="justify-between"
                    >
                      {project.name}
                      {project.id === projectId && <Check />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {projectVersions.length === 0 ? (
              <p className="px-3 py-10 text-center text-caption text-muted-foreground">
                {t(($) => $.versions.empty)}
              </p>
            ) : (
              <ul className="space-y-0.5">
                {projectVersions.map((version) => {
                  const progress = getVersionProgress(version, tickets, listRequirements());
                  const active = version.id === selectedVersion?.id;
                  return (
                    <li key={version.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedVersionId(version.id)}
                        className={cn(
                          "flex w-full flex-col gap-1 rounded-md px-3 py-2 text-left transition-colors",
                          active
                            ? "bg-surface-selected text-foreground"
                            : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
                        )}
                      >
                        <span className="flex items-center gap-2">
                          <span className="text-body font-medium">{version.versionNumber}</span>
                          <span className="min-w-0 flex-1 truncate text-caption">
                            {version.name}
                          </span>
                          <StatusBadge tone={VERSION_TONE[version.status]}>
                            {labels.versionStatus[version.status]}
                          </StatusBadge>
                        </span>
                        <span className="flex items-center gap-2 text-caption text-muted-foreground">
                          <span>{version.targetDate.slice(5)}</span>
                          <span>·</span>
                          <span className="truncate">
                            {t(($) => $.versions.tickets_done, {
                              done: progress.ticketDone,
                              total: progress.ticketTotal,
                            })}
                          </span>
                          <span className="ml-auto tabular-nums">{progress.percent}%</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {!selectedVersion ? (
            <CollectionPageState
              icon={Layers}
              title={t(($) => $.versions.empty_title)}
              description={t(($) => $.versions.empty_desc)}
            />
          ) : (
            <VersionDetail
              version={selectedVersion}
              tickets={tickets}
              releases={releases}
              onRefresh={refresh}
              onCreateRelease={() => openReleaseDialog(selectedVersion)}
            />
          )}
        </div>
      </div>

      {selectedVersion && (
        <Dialog open={releaseOpen} onOpenChange={setReleaseOpen}>
          <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
            <div className="border-b border-border px-4 py-3">
              <DialogTitle className="text-title-sm font-semibold">
                {t(($) => $.versions.create_release_title)}
              </DialogTitle>
              <DialogDescription className="mt-1 text-caption text-muted-foreground">
                {selectedVersion.versionNumber} · {selectedVersion.name}
              </DialogDescription>
            </div>
            <div className="space-y-4 p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="release-number"
                    className="text-caption font-medium text-muted-foreground"
                  >
                    {t(($) => $.versions.release_number)}
                  </label>
                  <Input
                    id="release-number"
                    value={releaseNumber}
                    onChange={(event) => setReleaseNumber(event.target.value)}
                    className="mt-1.5"
                  />
                </div>
                <div>
                  <span className="text-caption font-medium text-muted-foreground">
                    {t(($) => $.versions.release_env)}
                  </span>
                  <div className="mt-1.5">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <PillButton className="h-8 w-full justify-between px-2.5">
                            <span>{labels.environment[releaseEnv]}</span>
                            <ChevronDown className="size-3.5 text-muted-foreground" />
                          </PillButton>
                        }
                      />
                      <DropdownMenuContent align="start" className="w-44">
                        <DropdownMenuGroup>
                          {(["staging", "production"] as ReleaseEnvironment[]).map((env) => (
                            <DropdownMenuItem
                              key={env}
                              onClick={() => setReleaseEnv(env)}
                              className="justify-between"
                            >
                              {labels.environment[env]}
                              {env === releaseEnv && <Check />}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              </div>
              <div>
                <label
                  htmlFor="release-notes"
                  className="text-caption font-medium text-muted-foreground"
                >
                  {t(($) => $.versions.release_notes)}
                </label>
                <div className="mt-1.5 flex min-h-24 flex-col rounded-lg border border-border bg-background px-3 py-2">
                  <ContentEditor
                    key={selectedVersion.id}
                    ref={releaseNotesRef}
                    defaultValue={releaseNotes}
                    placeholder={t(($) => $.versions.release_notes)}
                    ariaLabel={t(($) => $.versions.release_notes)}
                    onUpdate={setReleaseNotes}
                    onUploadFile={uploadTicketEditorFile}
                    disableMentions
                    debounceMs={100}
                    className="min-h-24"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
              <Button variant="ghost" size="sm" onClick={() => setReleaseOpen(false)}>
                {t(($) => $.common.cancel)}
              </Button>
              <Button
                size="sm"
                disabled={!releaseNumber.trim()}
                onClick={() => {
                  const latestNotes = (
                    releaseNotesRef.current?.flushPendingUpdate?.() ??
                    releaseNotesRef.current?.getMarkdown() ??
                    releaseNotes
                  ).trim();
                  addRelease({
                    projectId: selectedVersion.projectId,
                    versionId: selectedVersion.id,
                    releaseNumber: releaseNumber.trim(),
                    environment: releaseEnv,
                    status: "pending",
                    releaseNotes: latestNotes,
                    approvedBy: "陈安",
                  });
                  setReleaseOpen(false);
                  refresh();
                  toast.success(t(($) => $.versions.release_created));
                }}
              >
                {t(($) => $.versions.create_release_submit)}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </TicketWorkbenchShell>
  );
}

function VersionDetail({
  version,
  tickets,
  releases,
  onRefresh,
  onCreateRelease,
}: {
  version: ProjectVersion;
  tickets: Ticket[];
  releases: Release[];
  onRefresh: () => void;
  onCreateRelease: () => void;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const project = findProject(version.projectId);
  const requirements = listRequirements();
  const progress = getVersionProgress(version, tickets, requirements);
  const versionTickets = version.ticketIds
    .map((ticketId) => tickets.find((ticket) => ticket.id === ticketId))
    .filter((ticket): ticket is Ticket => Boolean(ticket));
  const versionReleases = releases.filter((release) => release.versionId === version.id);
  const linkedIssues = versionTickets.flatMap((ticket) =>
    listTicketIssues(ticket.id)
      .filter((issue) => !issue.versionId || issue.versionId === version.id)
      .map((issue) => ({ ticket, issue })),
  );

  return (
    <>
      <PageHeader>
        <div className="flex min-w-0 flex-1 items-center gap-2 self-stretch">
          <h1 className="flex min-w-0 items-center gap-2 px-2 text-body font-medium">
            <Layers aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{version.versionNumber}</span>
            <span className="truncate text-muted-foreground">{version.name}</span>
          </h1>
          <StatusBadge tone={VERSION_TONE[version.status]}>
            {labels.versionStatus[version.status]}
          </StatusBadge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-muted-foreground">
                  {labels.versionStatus[version.status]}
                  <ChevronDown className="size-3" />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuGroup>
                {VERSION_STATUSES.map((status) => (
                  <DropdownMenuItem
                    key={status}
                    onClick={() => {
                      updateVersion(version.id, (current) => ({
                        ...current,
                        status,
                        releasedAt:
                          status === "released"
                            ? (current.releasedAt ?? "2026-12-18")
                            : current.releasedAt,
                      }));
                      onRefresh();
                    }}
                    className="justify-between"
                  >
                    {labels.versionStatus[status]}
                    {status === version.status && <Check />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="outline" className="h-7" onClick={onCreateRelease}>
            <Plus />
            {t(($) => $.versions.create_release)}
          </Button>
        </div>
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl space-y-6 p-6">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <section className="rounded-card border border-surface-border bg-surface p-5 shadow-surface">
              <h2 className="text-caption font-medium text-muted-foreground">
                {t(($) => $.versions.description)}
              </h2>
              <p className="mt-2 text-body-lg leading-relaxed text-foreground">
                {version.description}
              </p>
              <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-caption text-muted-foreground">
                <div className="flex items-center gap-1.5">
                  <dt>{t(($) => $.versions.owner)}</dt>
                  <dd className="text-foreground">{version.owner}</dd>
                </div>
                <div className="flex items-center gap-1.5">
                  <dt>{t(($) => $.common.project)}</dt>
                  <dd className="text-foreground">{project?.name}</dd>
                </div>
                <div className="flex items-center gap-1.5">
                  <dt>{t(($) => $.versions.start_date)}</dt>
                  <dd className="text-foreground">{version.startDate}</dd>
                </div>
                <div className="flex items-center gap-1.5">
                  <dt>{t(($) => $.versions.target_date)}</dt>
                  <dd className="text-foreground">{version.targetDate}</dd>
                </div>
                {version.releasedAt && (
                  <div className="flex items-center gap-1.5">
                    <dt>{t(($) => $.versions.released_at)}</dt>
                    <dd className="text-foreground">{version.releasedAt}</dd>
                  </div>
                )}
              </dl>
            </section>

            <section className="rounded-card border border-surface-border bg-surface p-5 shadow-surface">
              <h2 className="text-caption font-medium text-muted-foreground">
                {t(($) => $.versions.progress_title)}
              </h2>
              <div className="mt-2 flex items-end gap-2">
                <span className="text-display font-semibold leading-none tabular-nums">
                  {progress.percent}%
                </span>
                <span className="pb-0.5 text-caption text-muted-foreground">
                  {t(($) => $.versions.issues_done, {
                    done: progress.issueDone,
                    total: progress.issueTotal,
                  })}
                </span>
              </div>
              <Progress value={progress.percent} className="mt-4" />
              <div className="mt-4 grid grid-cols-3 gap-3 text-caption">
                <div className="rounded-lg border border-border bg-background px-3 py-2">
                  <p className="text-muted-foreground">{t(($) => $.versions.tickets_done, {
                    done: progress.ticketDone,
                    total: progress.ticketTotal,
                  })}</p>
                  <p className="mt-0.5 text-title-sm font-semibold tabular-nums">
                    {progress.ticketDone}/{progress.ticketTotal}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background px-3 py-2">
                  <p className="text-muted-foreground">{t(($) => $.versions.deferred_count)}</p>
                  <p className="mt-0.5 text-title-sm font-semibold tabular-nums text-muted-foreground">
                    {progress.ticketDeferred}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background px-3 py-2">
                  <p className="text-muted-foreground">{t(($) => $.versions.failed_count)}</p>
                  <p className="mt-0.5 text-title-sm font-semibold tabular-nums text-destructive">
                    {progress.issueFailed}
                  </p>
                </div>
              </div>
              {version.status === "active" && (
                <div className="mt-4 flex justify-end">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      updateVersion(version.id, (current) => ({ ...current, status: "ready" }));
                      onRefresh();
                      toast.success(t(($) => $.versions.mark_ready_toast));
                    }}
                  >
                    {t(($) => $.versions.mark_ready)}
                  </Button>
                </div>
              )}
            </section>
          </div>

          <section>
            <h2 className="text-title-sm font-semibold">
              {t(($) => $.versions.tickets_title)}
              <span className="ml-2 rounded-xs bg-muted px-1 text-caption font-medium text-muted-foreground tabular-nums">
                {versionTickets.length}
              </span>
            </h2>
            {versionTickets.length === 0 ? (
              <div className="mt-3 rounded-lg border border-dashed border-border px-4 py-10 text-center text-body text-muted-foreground">
                {t(($) => $.versions.no_tickets)}
              </div>
            ) : (
              <div className="mt-3 overflow-hidden rounded-lg border border-border bg-surface">
                {versionTickets.map((ticket, index) => (
                  <TicketRow
                    key={ticket.id}
                    ticket={ticket}
                    parity={index % 2 === 0 ? "even" : "odd"}
                    showProject={false}
                    trailing={
                      <button
                        type="button"
                        aria-label={t(($) => $.versions.remove_ticket)}
                        onClick={() => {
                          updateVersionTickets(
                            version.id,
                            versionTickets.map((item) => item.id).filter((id) => id !== ticket.id),
                          );
                          onRefresh();
                        }}
                        className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    }
                  />
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="text-title-sm font-semibold">
              {t(($) => $.versions.issues_title)}
              <span className="ml-2 rounded-xs bg-muted px-1 text-caption font-medium text-muted-foreground tabular-nums">
                {linkedIssues.length}
              </span>
            </h2>
            {linkedIssues.length === 0 ? (
              <div className="mt-3 rounded-lg border border-dashed border-border px-4 py-8 text-center text-body text-muted-foreground">
                {t(($) => $.versions.no_issues)}
              </div>
            ) : (
              <div className="mt-3 divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
                {linkedIssues.map(({ ticket, issue }) => (
                  <div
                    key={`${ticket.id}-${issue.id}`}
                    className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-caption"
                  >
                    <PriorityIcon priority={ticket.priority} />
                    <span className="tabular-nums text-muted-foreground">{issue.identifier}</span>
                    <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">
                      {issue.title}
                    </span>
                    <span className="text-muted-foreground">{ticket.ticketNumber}</span>
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <IssueStatusIcon status={issue.status} />
                      {labels.issueStatus[issue.status]}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-title-sm font-semibold">
                {t(($) => $.versions.releases_title)}
                <span className="ml-2 rounded-xs bg-muted px-1 text-caption font-medium text-muted-foreground tabular-nums">
                  {versionReleases.length}
                </span>
              </h2>
              <Button size="sm" variant="outline" onClick={onCreateRelease}>
                <Plus />
                {t(($) => $.versions.create_release)}
              </Button>
            </div>
            {versionReleases.length === 0 ? (
              <div className="mt-3 rounded-lg border border-dashed border-border px-4 py-8 text-center text-body text-muted-foreground">
                {t(($) => $.versions.no_releases)}
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                {versionReleases.map((release) => (
                  <article
                    key={release.id}
                    className="rounded-card border border-surface-border bg-surface p-4 shadow-surface"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Rocket className="size-4 text-muted-foreground" />
                      <span className="text-body font-medium">{release.releaseNumber}</span>
                      <StatusBadge tone={RELEASE_TONE[release.status]}>
                        {labels.releaseStatus[release.status]}
                      </StatusBadge>
                      <span className="text-caption text-muted-foreground">
                        {labels.environment[release.environment]}
                      </span>
                      <span className="ml-auto text-caption text-muted-foreground">
                        {release.deployedAt ?? release.createdAt}
                      </span>
                    </div>
                    {release.releaseNotes && (
                      <ReadonlyContent
                        content={release.releaseNotes}
                        className="mt-2 text-body text-muted-foreground"
                      />
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
                      {release.approvedBy && (
                        <span>
                          {t(($) => $.versions.approved_by)} {release.approvedBy}
                        </span>
                      )}
                      {release.deployedBy && (
                        <span>
                          {t(($) => $.versions.deployed_by)} {release.deployedBy}
                        </span>
                      )}
                      {release.deploymentUrl && (
                        <a
                          href={release.deploymentUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-brand hover:underline"
                        >
                          {release.deploymentUrl}
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                    {release.resultSummary && (
                      <p className="mt-2 flex items-center gap-1.5 text-caption text-muted-foreground">
                        {release.status === "failed" && (
                          <CircleAlert className="size-3.5 text-destructive" />
                        )}
                        {release.resultSummary}
                      </p>
                    )}
                    {(release.status === "pending" || release.status === "deploying") && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        <Button
                          size="xs"
                          onClick={() => {
                            updateRelease(release.id, {
                              status: "succeeded",
                              deployedBy: "周远",
                              deployedAt: "2026-12-18 12:30",
                              resultSummary: t(($) => $.versions.result_success),
                            });
                            updateVersion(version.id, (current) => ({
                              ...current,
                              status: "released",
                              releasedAt: current.releasedAt ?? "2026-12-18",
                            }));
                            onRefresh();
                            toast.success(t(($) => $.versions.release_succeeded_toast));
                          }}
                        >
                          {t(($) => $.versions.mark_success)}
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            updateRelease(release.id, {
                              status: "failed",
                              deployedBy: "周远",
                              deployedAt: "2026-12-18 12:30",
                              resultSummary: t(($) => $.versions.result_failed),
                            });
                            onRefresh();
                            toast.error(t(($) => $.versions.release_failed_toast));
                          }}
                        >
                          {t(($) => $.versions.mark_failed)}
                        </Button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
