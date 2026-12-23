// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Issue, MemberWithUser, Workspace } from "@multica/core/types";
import { findProject } from "./mock-data";
import {
  mapRemoteIssuePriority,
  mapRemoteIssueStatus,
  mapWorkspaceIssue,
  resolveProjectWorkspace,
  resolveTicketWorkspace,
} from "./workspace-issues";

function workspace(input: Partial<Workspace> & Pick<Workspace, "id" | "name" | "slug">): Workspace {
  return {
    description: null,
    context: null,
    settings: {},
    repos: [],
    issue_prefix: "IC",
    avatar_url: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...input,
  };
}

describe("workspace issue integration", () => {
  it("resolves a project to its matching workspace by slug or display name", () => {
    const ic = workspace({ id: "ws-ic", name: "IC", slug: "ic-live-1" });
    const auto = workspace({ id: "ws-auto", name: "auto_marketing", slug: "auto-marketing" });
    expect(resolveProjectWorkspace(findProject("proj-ic"), [ic, auto])?.id).toBe("ws-ic");
    expect(resolveProjectWorkspace(findProject("proj-auto-marketing"), [ic, auto])?.id).toBe("ws-auto");
  });

  it("falls back to the T workspace (or first workspace) when no project workspace matches", () => {
    const other = workspace({ id: "ws-other", name: "Other", slug: "other" });
    const tWorkspace = workspace({ id: "ws-t", name: "T", slug: "t" });
    expect(
      resolveTicketWorkspace(findProject("proj-ic"), [other, tWorkspace])?.id,
    ).toBe("ws-t");
    expect(resolveTicketWorkspace(findProject("proj-ic"), [other])?.id).toBe(
      "ws-other",
    );
  });

  it("maps Multica issue statuses and priorities into ticket requirement values", () => {
    expect(mapRemoteIssueStatus({ status: "in_progress" })).toBe("in_progress");
    expect(mapRemoteIssueStatus({ status: "custom-x", status_category: "done" })).toBe("done");
    expect(mapRemoteIssueStatus({ status: "custom-y", status_category: "closed" })).toBe("cancelled");
    expect(mapRemoteIssuePriority("urgent")).toBe("p0");
    expect(mapRemoteIssuePriority("high")).toBe("p1");
    expect(mapRemoteIssuePriority("none")).toBeUndefined();
  });

  it("maps a real workspace issue into a linked requirement issue", () => {
    const project = findProject("proj-ic")!;
    const ws = workspace({ id: "ws-ic", name: "IC", slug: "ic-live-1" });
    const member = {
      id: "member-1",
      workspace_id: "ws-ic",
      user_id: "user-1",
      role: "member",
      created_at: "2026-12-01T00:00:00Z",
      name: "陈安",
      email: "chen@example.com",
      avatar_url: null,
    } satisfies MemberWithUser;
    const remote = {
      id: "issue-1",
      identifier: "IC-1",
      title: "真实 Issue",
      description: "来自工作空间",
      status: "todo",
      priority: "high",
      assignee_type: "member",
      assignee_id: "user-1",
      updated_at: "2026-12-22T10:00:00Z",
    } as unknown as Issue;
    const linked = mapWorkspaceIssue(remote, project, ws, [member]);
    expect(linked).toMatchObject({
      issueId: "issue-1",
      identifier: "IC-1",
      projectId: "proj-ic",
      workspaceSlug: "ic-live-1",
      status: "todo",
      priority: "p1",
      assignee: "陈安",
    });
  });
});
