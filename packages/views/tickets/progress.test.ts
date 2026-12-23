// @vitest-environment node
import { describe, expect, it } from "vitest";
import { getIssueProgress } from "./progress";
import type { IssueStatus, LinkedIssue } from "./types";

function issue(status: IssueStatus): LinkedIssue {
  return {
    id: `issue-${status}`,
    issueId: `issue-${status}`,
    identifier: `MUL-${status}`,
    title: status,
    workspaceSlug: "workspace",
    workspaceName: "Workspace",
    projectId: "project",
    projectName: "Project",
    status,
    assignee: "Unassigned",
    role: "development",
    isPrimary: true,
    syncStatus: "synced",
    lastSyncedAt: "12/18 11:00",
  };
}

describe("getIssueProgress", () => {
  it("reports not_started when there are no linked issues", () => {
    expect(getIssueProgress({ linkedIssues: [] })).toEqual({
      total: 0,
      done: 0,
      percent: 0,
      delivery: "not_started",
    });
  });

  it("reports not_started when every issue is still todo", () => {
    expect(
      getIssueProgress({ linkedIssues: [issue("todo"), issue("todo")] }),
    ).toEqual({
      total: 2,
      done: 0,
      percent: 0,
      delivery: "not_started",
    });
  });

  it("reports in_progress when at least one issue is active", () => {
    expect(
      getIssueProgress({ linkedIssues: [issue("in_progress"), issue("todo")] }),
    ).toEqual({
      total: 2,
      done: 0,
      percent: 0,
      delivery: "in_progress",
    });
  });

  it("reports partial when only some issues are done", () => {
    expect(
      getIssueProgress({ linkedIssues: [issue("done"), issue("in_review")] }),
    ).toEqual({
      total: 2,
      done: 1,
      percent: 50,
      delivery: "partial",
    });
  });

  it("reports all_done only when every issue is done", () => {
    expect(
      getIssueProgress({ linkedIssues: [issue("done"), issue("done")] }),
    ).toEqual({
      total: 2,
      done: 2,
      percent: 100,
      delivery: "all_done",
    });
  });

  it("does not count cancelled issues as done", () => {
    expect(
      getIssueProgress({ linkedIssues: [issue("done"), issue("cancelled")] }),
    ).toEqual({
      total: 2,
      done: 1,
      percent: 50,
      delivery: "partial",
    });
  });
});
