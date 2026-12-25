"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCanonicalIssue } from "@multica/core/issues/canonical-id";
import { useWorkspaceId } from "@multica/core/hooks";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { setCurrentWorkspace } from "@multica/core/platform";
import { workspaceListOptions } from "@multica/core/workspace/queries";
import { ArrowLeft } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useT } from "../i18n";
import { AppLink } from "../navigation";
import {
  IssueDetail,
  IssueDetailSkeleton,
  IssueLoadError,
  IssueNotFound,
} from "../issues/components/issue-detail";
import { IssuePeekHost } from "../issues/components/issue-peek";
import { listExecutionIssues } from "./mock-data";
import { ticketPaths } from "./routes";
import { TicketWorkbenchShell } from "./workbench-shell";
import type { LinkedIssue, Ticket } from "./types";

interface TicketTaskRow {
  ticket: Ticket;
  issue: LinkedIssue;
}

function findTicketTask(id: string): TicketTaskRow | undefined {
  let decoded = id;
  try {
    decoded = decodeURIComponent(id);
  } catch {
    decoded = id;
  }
  const needle = decoded.trim().toUpperCase();
  if (!needle) return undefined;
  return listExecutionIssues().find(
    ({ issue }) =>
      issue.identifier.toUpperCase() === needle ||
      issue.issueId.toUpperCase() === needle,
  );
}

/**
 * Ticket-module task detail. Renders the canonical Issues issue detail surface
 * inside the ticket workbench so opening a task from a ticket or from the
 * "All tasks" views stays in the ticket module instead of navigating to the
 * workspace Issues route.
 */
export function TicketTaskDetailPage({ taskId }: { taskId: string }) {
  const { t } = useT("tickets");
  const task = useMemo(() => findTicketTask(taskId), [taskId]);
  const { data: workspaces = [], isLoading } = useQuery(workspaceListOptions());
  const workspace = task
    ? workspaces.find((item) => item.slug === task.issue.workspaceSlug)
    : undefined;

  // The embedded Issues detail calls the workspace-scoped core API, whose
  // requests read the active workspace from this singleton during render.
  // Sync it before mounting children so their first fetch carries the header,
  // and restore the ticket-only state when leaving the task detail.
  if (workspace) {
    setCurrentWorkspace(workspace.slug, workspace.id);
  }

  if (!task) {
    return (
      <TicketWorkbenchShell active="tickets">
        <TicketTaskDetailState
          title={t(($) => $.tasks.not_found_title)}
          description={t(($) => $.tasks.not_found_desc)}
        />
      </TicketWorkbenchShell>
    );
  }

  if (!workspace) {
    return (
      <TicketWorkbenchShell active="tickets">
        {isLoading ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner className="size-5 text-muted-foreground" />
          </div>
        ) : (
          <TicketTaskDetailState
            title={t(($) => $.tasks.not_found_title)}
            description={t(($) => $.tasks.workspace_unavailable)}
          />
        )}
      </TicketWorkbenchShell>
    );
  }

  return (
    <WorkspaceSlugProvider slug={workspace.slug}>
      <TicketWorkbenchShell active="tickets">
        <TicketTaskIssueDetail task={task} />
      </TicketWorkbenchShell>
    </WorkspaceSlugProvider>
  );
}

function TicketTaskDetailState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const { t } = useT("tickets");
  return (
    <div className="mx-auto flex max-w-lg flex-1 flex-col items-center justify-center px-6 text-center">
      <h1 className="text-title font-semibold">{title}</h1>
      <p className="mt-2 text-body text-muted-foreground">{description}</p>
      <Button
        className="mt-5"
        variant="outline"
        nativeButton={false}
        render={<AppLink href={ticketPaths.ticketsTasks()} />}
      >
        <ArrowLeft />
        {t(($) => $.nav.all_tasks)}
      </Button>
    </div>
  );
}

function TicketTaskIssueDetail({ task }: { task: TicketTaskRow }) {
  const { t: tTickets } = useT("tickets");
  const { t: tIssues } = useT("issues");
  const wsId = useWorkspaceId();
  const routeId = task.issue.identifier || task.issue.issueId;
  const {
    canonicalId,
    issue,
    isResolving,
    notFound,
    loadFailed,
    isRetrying,
    retry,
    hasLoaded,
  } = useCanonicalIssue(wsId, routeId);
  const backToTasks = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={tTickets(($) => $.nav.all_tasks)}
      nativeButton={false}
      render={<AppLink href={ticketPaths.ticketsTasks()} />}
    >
      <ArrowLeft />
    </Button>
  );

  if (loadFailed) {
    return (
      <IssueLoadError
        showBackLink={false}
        leading={backToTasks}
        onRetry={retry}
        isRetrying={isRetrying}
      />
    );
  }

  if (isResolving || (!issue && !notFound)) {
    return <IssueDetailSkeleton leading={backToTasks} />;
  }

  if (notFound || !canonicalId) {
    return <IssueNotFound showBackLink={false} leading={backToTasks} />;
  }

  return (
    <IssuePeekHost
      key={canonicalId}
      scopeLabel={tIssues(($) => $.peek.issue_scope)}
      highlightStepMention
    >
      <IssueDetail
        issueId={canonicalId}
        skipInitialRefetch={hasLoaded}
        leadingAction={backToTasks}
      />
    </IssuePeekHost>
  );
}
