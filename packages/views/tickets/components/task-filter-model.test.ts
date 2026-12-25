// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  computeTaskFacetCounts,
  countActiveTaskFilters,
  createEmptyTaskFilterState,
  matchesTaskFilter,
  toggleTaskFilterValue,
  type TaskFilterContext,
  type TaskFilterItem,
} from "./task-filter-model";
import { listExecutionIssues, listProjects } from "../mock-data";
import { listMembers } from "../permissions-data";

function context(): TaskFilterContext {
  return { members: listMembers(), projects: listProjects() };
}

function tasks(): TaskFilterItem[] {
  return listExecutionIssues().map(({ ticket, issue }) => ({
    ticket,
    issue,
    planNames: ticket.planIds.includes("plan-2026-12")
      ? ["2026 年 12 月规划"]
      : [],
  }));
}

describe("task filter model", () => {
  it("filters status, priority and planning with negation", () => {
    const ctx = context();
    const rows = tasks();
    const inProgress = toggleTaskFilterValue(
      createEmptyTaskFilterState(),
      "status",
      "in_progress",
    );
    const matched = rows.filter((row) => matchesTaskFilter(row, inProgress, ctx));
    expect(matched.length).toBeGreaterThan(0);
    expect(matched.every((row) => row.issue.status === "in_progress")).toBe(true);

    const notInProgress = {
      ...inProgress,
      negatedFilters: ["status" as const],
    };
    const excluded = rows.filter((row) => matchesTaskFilter(row, notInProgress, ctx));
    expect(excluded.some((row) => row.issue.status === "in_progress")).toBe(false);

    const planning = {
      ...createEmptyTaskFilterState(),
      planningFilters: ["none"],
    };
    const unplanned = rows.filter((row) => matchesTaskFilter(row, planning, ctx));
    expect(unplanned.length).toBeGreaterThan(0);
    expect(unplanned.every((row) => (row.planNames ?? []).length === 0)).toBe(true);

    const planned = {
      ...createEmptyTaskFilterState(),
      planningFilters: ["2026 年 12 月规划"],
    };
    expect(rows.some((row) => matchesTaskFilter(row, planned, ctx))).toBe(true);
  });

  it("counts active filters and facets", () => {
    const ctx = context();
    const rows = tasks();
    const filters = toggleTaskFilterValue(
      toggleTaskFilterValue(createEmptyTaskFilterState(), "status", "todo"),
      "project",
      "none",
    );
    expect(countActiveTaskFilters(filters)).toBe(2);
    const counts = computeTaskFacetCounts(rows, ctx);
    expect(counts.status.get("todo") ?? 0).toBeGreaterThan(0);
    expect(counts.project.get("none") ?? 0).toBeGreaterThanOrEqual(0);
    expect(counts.planning.size).toBeGreaterThan(0);
  });
});
