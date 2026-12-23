// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  groupTicketTimeline,
  resolveTicketActivityGroupDisplay,
  summarizeTicketActivityGroup,
  type TicketTimelineItem,
} from "./timeline-groups";
import type { TicketActivity, TicketMessage } from "./types";

function activity(
  id: string,
  overrides: Partial<TicketActivity> = {},
): TicketActivity {
  return {
    id,
    actor: "陈安",
    action: "issue_created",
    detail: id,
    at: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

function message(id: string): TicketMessage {
  return {
    id,
    author: "support",
    authorName: "陈安",
    body: "hello",
    at: "2026-12-01T11:00:00Z",
  };
}

function item(entry: TicketActivity | TicketMessage): TicketTimelineItem {
  return "action" in entry
    ? { kind: "activity", id: entry.id, at: entry.at, activity: entry }
    : { kind: "comment", id: entry.id, at: entry.at, message: entry };
}

describe("groupTicketTimeline", () => {
  it("merges consecutive activities and splits them around comments", () => {
    const groups = groupTicketTimeline([
      item(activity("a1")),
      item(activity("a2")),
      item(message("m1")),
      item(activity("a3")),
    ]);

    expect(groups).toHaveLength(3);
    expect(groups[0]).toMatchObject({
      type: "activities",
      id: "activities-a1",
      activities: [{ id: "a1" }, { id: "a2" }],
    });
    expect(groups[1]).toMatchObject({ type: "comment", id: "m1" });
    expect(groups[2]).toMatchObject({
      type: "activities",
      id: "activities-a3",
      activities: [{ id: "a3" }],
    });
  });
});

describe("resolveTicketActivityGroupDisplay", () => {
  const base = {
    preserveExpanded: false,
    manuallyExpanded: false,
    manuallyCollapsed: false,
    showOlder: false,
  };

  it("never folds blocks with fewer than three activities", () => {
    const activities = [activity("a1"), activity("a2")];
    const display = resolveTicketActivityGroupDisplay({
      ...base,
      activities,
      isTrailing: false,
    });
    expect(display).toMatchObject({
      collapsible: false,
      expanded: true,
      showHeader: false,
      hiddenOlderCount: 0,
    });
    expect(display.visibleActivities).toEqual(activities);
  });

  it("collapses a non-trailing block of three or more activities by default", () => {
    const activities = [activity("a1"), activity("a2"), activity("a3")];
    const collapsed = resolveTicketActivityGroupDisplay({
      ...base,
      activities,
      isTrailing: false,
    });
    expect(collapsed).toMatchObject({
      collapsible: true,
      expanded: false,
      showHeader: true,
      hiddenOlderCount: 0,
    });
    expect(collapsed.visibleActivities).toEqual([]);

    const expanded = resolveTicketActivityGroupDisplay({
      ...base,
      activities,
      isTrailing: false,
      manuallyExpanded: true,
    });
    expect(expanded).toMatchObject({
      collapsible: true,
      expanded: true,
      showHeader: true,
    });
    expect(expanded.visibleActivities).toEqual(activities);
  });

  it("shows up to four trailing activities directly with no header", () => {
    const activities = [
      activity("a1"),
      activity("a2"),
      activity("a3"),
      activity("a4"),
    ];
    const display = resolveTicketActivityGroupDisplay({
      ...base,
      activities,
      isTrailing: true,
    });
    expect(display).toMatchObject({
      collapsible: false,
      expanded: true,
      showHeader: false,
      hiddenOlderCount: 0,
    });
    expect(display.visibleActivities).toEqual(activities);
  });

  it("windows a long trailing block to the latest four and reveals older on demand", () => {
    const activities = [
      activity("a1"),
      activity("a2"),
      activity("a3"),
      activity("a4"),
      activity("a5"),
      activity("a6"),
    ];
    const windowed = resolveTicketActivityGroupDisplay({
      ...base,
      activities,
      isTrailing: true,
    });
    expect(windowed).toMatchObject({
      collapsible: true,
      expanded: true,
      showHeader: false,
      hiddenOlderCount: 2,
    });
    expect(windowed.visibleActivities.map((entry) => entry.id)).toEqual([
      "a3",
      "a4",
      "a5",
      "a6",
    ]);

    const revealed = resolveTicketActivityGroupDisplay({
      ...base,
      activities,
      isTrailing: true,
      showOlder: true,
    });
    expect(revealed).toMatchObject({
      collapsible: true,
      expanded: true,
      showHeader: true,
      hiddenOlderCount: 0,
    });
    expect(revealed.visibleActivities).toEqual(activities);

    const collapsed = resolveTicketActivityGroupDisplay({
      ...base,
      activities,
      isTrailing: true,
      manuallyCollapsed: true,
    });
    expect(collapsed).toMatchObject({
      expanded: false,
      showHeader: true,
    });
    expect(collapsed.visibleActivities).toEqual([]);
  });

  it("keeps a formally trailing block expanded with its header once a comment arrives", () => {
    const activities = [activity("a1"), activity("a2"), activity("a3")];
    const display = resolveTicketActivityGroupDisplay({
      ...base,
      activities,
      isTrailing: false,
      preserveExpanded: true,
    });
    expect(display).toMatchObject({
      collapsible: true,
      expanded: true,
      showHeader: true,
    });
    expect(display.visibleActivities).toEqual(activities);
  });
});

describe("summarizeTicketActivityGroup", () => {
  it("collects unique human actors and skips system actors", () => {
    const summary = summarizeTicketActivityGroup([
      activity("a1", { actor: "陈安" }),
      activity("a2", { actor: "周远" }),
      activity("a3", { actor: "陈安" }),
      activity("a4", { actor: "Multica" }),
      activity("a5", { actor: "监控系统" }),
    ]);
    expect(summary.actors).toEqual(["陈安", "周远"]);
    expect(summary.count).toBe(5);
  });

  it("reports the latest status transition target and first/last timestamps", () => {
    const summary = summarizeTicketActivityGroup([
      activity("a1", {
        at: "2026-12-01T10:00:00Z",
        action: "status_changed",
        meta: { to: "accepted" },
      }),
      activity("a2", {
        at: "2026-12-01T10:05:00Z",
        action: "status_changed",
        meta: { to: "scheduled" },
      }),
      activity("a3", { at: "2026-12-01T10:10:00Z" }),
    ]);
    expect(summary.statusTo).toBe("scheduled");
    expect(summary.firstAt).toBe("2026-12-01T10:00:00Z");
    expect(summary.lastAt).toBe("2026-12-01T10:10:00Z");
  });
});
