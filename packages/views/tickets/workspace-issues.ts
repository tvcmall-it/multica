import type {
  Issue,
  IssuePriority,
  MemberWithUser,
  Workspace,
} from "@multica/core/types";
import type { IssueStatus, LinkedIssue, Project, TicketPriority } from "./types";

export const TICKET_TO_REMOTE_PRIORITY: Record<TicketPriority, IssuePriority> = {
  p0: "urgent",
  p1: "high",
  p2: "medium",
  p3: "low",
};

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s*项目$/u, "")
    .replace(/[\s_-]+/g, "");
}

/**
 * Resolves the external Multica workspace backing a project. Projects only
 * keep the slug/name of their workspace; matching tolerates display names
 * such as "IC 项目" vs workspace "IC" or "auto_marketing" vs "auto-marketing".
 */
export function resolveProjectWorkspace(
  project: Project | undefined,
  workspaces: Workspace[] | undefined,
): Workspace | undefined {
  if (!project || !workspaces?.length) return undefined;
  const keys = new Set(
    [
      project.workspaceSlug,
      project.workspaceName,
      project.name,
      project.key,
    ]
      .map(normalizeKey)
      .filter(Boolean),
  );
  return workspaces.find((workspace) => {
    return (
      keys.has(normalizeKey(workspace.slug)) ||
      keys.has(normalizeKey(workspace.name))
    );
  });
}

/**
 * Default workspace for ticket requirements when the project's configured
 * workspace cannot be matched in the current account. Prefer the workspace
 * literally named/slugged "T" (the common internal workspace), then fall back
 * to the first available workspace.
 */
export function defaultTicketWorkspace(
  workspaces: Workspace[] | undefined,
): Workspace | undefined {
  if (!workspaces?.length) return undefined;
  return (
    workspaces.find(
      (workspace) =>
        normalizeKey(workspace.slug) === "t" ||
        normalizeKey(workspace.name) === "t",
    ) ?? workspaces[0]
  );
}

/** Project workspace first, then the account's default workspace (T). */
export function resolveTicketWorkspace(
  project: Project | undefined,
  workspaces: Workspace[] | undefined,
): Workspace | undefined {
  return resolveProjectWorkspace(project, workspaces) ?? defaultTicketWorkspace(workspaces);
}

export function mapRemoteIssueStatus(
  issue: Pick<Issue, "status" | "status_category">,
): IssueStatus {
  const builtIn: Record<string, IssueStatus> = {
    todo: "todo",
    backlog: "todo",
    in_progress: "in_progress",
    in_review: "in_review",
    done: "done",
    cancelled: "cancelled",
    blocked: "in_progress",
  };
  const mapped = builtIn[issue.status];
  if (mapped) return mapped;

  switch (issue.status_category) {
    case "started":
      return "in_progress";
    case "done":
      return "done";
    case "closed":
      return "cancelled";
    default:
      return "todo";
  }
}

export function mapRemoteIssuePriority(
  priority: IssuePriority | undefined,
): TicketPriority | undefined {
  switch (priority) {
    case "urgent":
      return "p0";
    case "high":
      return "p1";
    case "medium":
      return "p2";
    case "low":
      return "p3";
    default:
      return undefined;
  }
}

export function mapWorkspaceIssue(
  issue: Issue,
  project: Project,
  workspace: Workspace,
  members: MemberWithUser[],
): LinkedIssue {
  const member =
    issue.assignee_type === "member" && issue.assignee_id
      ? members.find(
          (item) =>
            item.user_id === issue.assignee_id || item.id === issue.assignee_id,
        )
      : undefined;
  const assignee = member?.name
    ? member.name
    : issue.assignee_type === "agent"
      ? "Agent"
      : issue.assignee_type === "squad"
        ? "Squad"
        : "未分配";

  return {
    id: `remote-${issue.id}`,
    issueId: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    description: issue.description ?? undefined,
    workspaceSlug: workspace.slug,
    workspaceName: workspace.name,
    projectId: project.id,
    projectName: project.name,
    status: mapRemoteIssueStatus(issue),
    priority: mapRemoteIssuePriority(issue.priority),
    assignee,
    role: "development",
    isPrimary: true,
    syncStatus: "synced",
    lastSyncedAt: issue.updated_at,
  };
}
