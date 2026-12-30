"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  WorkspaceSlugProvider,
} from "@multica/core/paths";
import { setCurrentWorkspace } from "@multica/core/platform";
import { workspaceListOptions } from "@multica/core/workspace/queries";
import { listExecutionIssues, listProjects } from "./mock-data";
import { resolveTicketWorkspace } from "./workspace-issues";
import { TicketWorkbenchShell } from "./workbench-shell";
import { TicketTaskDetail } from "./components/ticket-task-detail";
import { TicketTaskSnapshotDetail } from "./components/ticket-task-snapshot-detail";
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
  const task = useMemo(() => findTicketTask(taskId), [taskId]);
  const { data: workspaces = [] } = useQuery(workspaceListOptions());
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

  if (task && workspace) {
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

  // Ticket members without workspace membership still get the task snapshot
  // through the ticket-scoped API instead of a blank/unavailable page.
  return (
    <TicketWorkbenchShell active="tickets">
      <TicketTaskSnapshotDetail taskId={taskId} mode="page" />
    </TicketWorkbenchShell>
  );
}
