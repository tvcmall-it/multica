"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  WorkspaceSlugProvider,
} from "@multica/core/paths";
import { setCurrentWorkspace } from "@multica/core/platform";
import { workspaceListOptions } from "@multica/core/workspace/queries";
import { ArrowLeft } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useT } from "../i18n";
import { AppLink } from "../navigation";
import { listExecutionIssues, listProjects } from "./mock-data";
import { ticketPaths } from "./routes";
import { resolveTicketWorkspace } from "./workspace-issues";
import { TicketWorkbenchShell } from "./workbench-shell";
import { TicketTaskDetail } from "./components/ticket-task-detail";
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
 * Ticket-module task detail page. The ticket module only resolves which
 * external workspace backs the task (plus the linked ticket row); the task
 * itself is loaded and rendered by the independent TicketTaskDetail component
 * from the canonical IssueDetail data source.
 */
export function TicketTaskDetailPage({ taskId }: { taskId: string }) {
  const { t } = useT("tickets");
  const task = useMemo(() => findTicketTask(taskId), [taskId]);
  const { data: workspaces = [], isLoading } = useQuery(workspaceListOptions());
  const workspace = task
    ? workspaces.find((item) => item.slug === task.issue.workspaceSlug) ??
      resolveTicketWorkspace(
        listProjects().find((project) => project.id === task.ticket.projectId),
        workspaces,
      )
    : undefined;

  // Workspace-scoped core queries resolve the active workspace from this
  // singleton header state, so sync it before mounting the detail component.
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
        <TicketTaskDetail
          key={task.issue.identifier || task.issue.issueId}
          taskId={task.issue.identifier || task.issue.issueId}
          ticket={task.ticket}
          mode="page"
        />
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
