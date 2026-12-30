"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  CircleUser,
  FolderKanban,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { formatDateOnly } from "@multica/core/issues/date";
import { ticketApi } from "../api";
import { mapIssueStatus, mapTaskPriority } from "../api-sync";
import { ReadonlyContent } from "../../editor";
import { useLocale, useT } from "../../i18n";
import { AppLink } from "../../navigation";
import { InitialAvatar, IssueStatusIcon, PriorityIcon, useTicketLabels } from "../labels";
import { ticketPaths } from "../routes";

export interface TicketTaskSnapshotDetailProps {
  taskId: string;
  mode?: "page" | "preview";
  onClose?: () => void;
  className?: string;
}

/**
 * Read-only ticket-task detail backed by the ticket module API. Used when the
 * viewer has ticket access but not membership in the source Multica workspace,
 * so opening a task no longer depends on workspace-scoped issue APIs.
 */
export function TicketTaskSnapshotDetail({
  taskId,
  mode = "page",
  onClose,
  className,
}: TicketTaskSnapshotDetailProps) {
  const { t } = useT("tickets");
  const locale = useLocale();
  const labels = useTicketLabels();
  const {
    data: task,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["tickets", "task", taskId],
    queryFn: () => ticketApi.getTask(taskId),
    retry: false,
  });

  const backLabel = mode === "preview" ? t(($) => $.detail.back) : t(($) => $.nav.all_tasks);
  const title = task?.title?.trim() || taskId;
  const identifier = task?.issue_identifier || taskId;

  return (
    <div
      data-testid="ticket-task-snapshot-detail"
      className={cn("flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background", className)}
    >
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border px-2 sm:px-3">
        {mode === "preview" ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={backLabel}
            className="shrink-0 text-muted-foreground"
            onClick={onClose}
          >
            <ArrowLeft />
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={backLabel}
            className="shrink-0 text-muted-foreground"
            nativeButton={false}
            render={<AppLink href={ticketPaths.ticketsTasks()} />}
          >
            <ArrowLeft />
          </Button>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-label">
          {task?.project_name && (
            <>
              <span className="truncate text-muted-foreground">{task.project_name}</span>
              <span className="shrink-0 text-faint-foreground">/</span>
            </>
          )}
          {task?.ticket_number && (
            <>
              <AppLink
                href={ticketPaths.ticketDetail(task.ticket_number)}
                className="shrink-0 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-caption font-medium text-foreground transition-colors hover:bg-accent/40"
              >
                {task.ticket_number}
              </AppLink>
              <span className="shrink-0 text-faint-foreground">/</span>
            </>
          )}
          <span className="shrink-0 font-mono text-caption text-muted-foreground">{identifier}</span>
          <span className="truncate font-medium text-foreground">{title}</span>
        </div>
        {mode === "preview" && (
          <>
            <AppLink
              href={ticketPaths.ticketTaskDetail(identifier)}
              aria-label={t(($) => $.detail.back)}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
            >
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </AppLink>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t(($) => $.detail.back)}
              className="shrink-0 text-muted-foreground"
              onClick={onClose}
            >
              <X />
            </Button>
          </>
        )}
      </header>

      {isLoading ? (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      ) : isError || !task ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <h2 className="text-title font-semibold text-foreground">
            {t(($) => $.tasks.not_found_title)}
          </h2>
          <p className="max-w-md text-body text-muted-foreground">
            {t(($) => $.tasks.not_found_desc)}
          </p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-6">
            <div className="flex flex-col gap-3">
              <h1 className="text-title font-semibold text-foreground">{task.title}</h1>
              <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-1.5 py-0.5">
                  <IssueStatusIcon status={mapIssueStatus(task.status)} className="size-3.5" />
                  <span className="text-foreground">
                    {task.status_name || labels.issueStatus[mapIssueStatus(task.status)]}
                  </span>
                </span>
                {mapTaskPriority(task.priority) && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-1.5 py-0.5">
                    <PriorityIcon priority={mapTaskPriority(task.priority)!} />
                    <span className="text-foreground">
                      {labels.priority[mapTaskPriority(task.priority)!]}
                    </span>
                  </span>
                )}
                <span className="font-mono">{task.issue_identifier}</span>
              </div>
            </div>

            <dl className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-card p-4 text-label sm:grid-cols-2">
              <div className="flex min-w-0 items-center gap-2">
                <CircleUser className="size-4 shrink-0 text-muted-foreground" />
                <dt className="shrink-0 text-muted-foreground">{t(($) => $.common.assignee)}</dt>
                <dd className="flex min-w-0 items-center gap-1.5 text-foreground">
                  {task.assignee_name ? (
                    <>
                      <InitialAvatar name={task.assignee_name} size="xs" />
                      <span className="truncate">{task.assignee_name}</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">{t(($) => $.common.unassigned)}</span>
                  )}
                </dd>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
                <dt className="shrink-0 text-muted-foreground">{t(($) => $.detail.due_date)}</dt>
                <dd className="truncate text-foreground">
                  {task.due_date
                    ? formatDateOnly(task.due_date, { month: "short", day: "numeric", year: "numeric" }, locale) ||
                      task.due_date
                    : t(($) => $.common.none)}
                </dd>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <FolderKanban className="size-4 shrink-0 text-muted-foreground" />
                <dt className="shrink-0 text-muted-foreground">{t(($) => $.detail.related_project)}</dt>
                <dd className="truncate text-foreground">
                  {task.project_name || task.workspace_name || t(($) => $.common.no_project)}
                </dd>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <dt className="shrink-0 text-muted-foreground">{t(($) => $.detail.related_ticket)}</dt>
                <dd className="truncate text-foreground">
                  {task.ticket_number ? `${task.ticket_number} · ${task.ticket_title}` : task.ticket_title}
                </dd>
              </div>
            </dl>

            <section className="flex flex-col gap-2">
              <h2 className="text-label font-medium text-foreground">{t(($) => $.detail.description)}</h2>
              {task.description?.trim() ? (
                <ReadonlyContent content={task.description} />
              ) : (
                <p className="text-body text-muted-foreground">{t(($) => $.common.none)}</p>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
