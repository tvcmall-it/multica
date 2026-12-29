import { normalizeTicketTime } from "./time";
import type { TicketActivity, TicketMessage } from "./types";

/** Minimum consecutive process events before a non-trailing block folds. */
export const TICKET_ACTIVITY_GROUP_FOLD_MIN = 3;

/** Trailing activity block shows at most this many recent events by default. */
export const TICKET_TRAILING_ACTIVITY_VISIBLE_LIMIT = 4;

export type TicketTimelineItem =
  | { kind: "activity"; id: string; at: string; activity: TicketActivity }
  | { kind: "comment"; id: string; at: string; message: TicketMessage };

export type TicketTimelineCommentItem = Extract<TicketTimelineItem, { kind: "comment" }>;

export type TicketTimelineGroup =
  | { type: "comment"; id: string; item: TicketTimelineCommentItem }
  | { type: "activities"; id: string; activities: TicketActivity[] };

function timelineSortTime(value: string): number {
  const time = Date.parse(normalizeTicketTime(value));
  return Number.isNaN(time) ? 0 : time;
}

export function sortTicketTimelineItems(
  items: readonly TicketTimelineItem[],
): TicketTimelineItem[] {
  return [...items].sort(
    (a, b) =>
      timelineSortTime(b.at) - timelineSortTime(a.at) ||
      b.id.localeCompare(a.id),
  );
}

/** Ticket comments are rendered as discussion cards; the legacy comment
 * activity row mirrors the same event and would duplicate it (Issues keeps
 * comments out of the process-activity track). */
export function isTicketCommentActivity(activity: TicketActivity): boolean {
  return activity.action === "comment";
}

/**
 * Flat chronological stream for the Activity filter. Issues mixes process
 * events with clickable comment rows ("commented: …" / "replied: …"), and
 * counts both toward the Activity tab.
 */
export function buildTicketActivityStream(
  activities: readonly TicketActivity[],
  messages: readonly TicketMessage[],
): TicketTimelineItem[] {
  return sortTicketTimelineItems([
    ...activities
      .filter((activity) => !isTicketCommentActivity(activity))
      .map((activity) => ({
        kind: "activity" as const,
        id: activity.id,
        at: activity.at,
        activity,
      })),
    ...messages
      .filter((message) => !message.deletedAt)
      .map((message) => ({
        kind: "comment" as const,
        id: message.id,
        at: message.at,
        message,
      })),
  ]);
}

/**
 * Group chronological top-level items into standalone comments and consecutive
 * activity blocks. Tickets have no quiet runs, so only activity rows fold.
 */
export function groupTicketTimeline(
  items: readonly TicketTimelineItem[],
): TicketTimelineGroup[] {
  const groups: TicketTimelineGroup[] = [];
  for (const item of items) {
    if (item.kind === "activity") {
      const last = groups[groups.length - 1];
      if (last?.type === "activities") {
        last.activities.push(item.activity);
      } else {
        groups.push({
          type: "activities",
          id: `activities-${item.id}`,
          activities: [item.activity],
        });
      }
    } else {
      groups.push({ type: "comment", id: item.id, item });
    }
  }
  return groups;
}

export interface TicketActivityGroupDisplayState {
  /** Whether the group can be folded into a summary header. */
  collapsible: boolean;
  /** Whether activity rows are currently shown. */
  expanded: boolean;
  /** Whether the disclosure summary header row renders above the rows. */
  showHeader: boolean;
  /** Older events hidden behind "Show N more activities" (trailing block only). */
  hiddenOlderCount: number;
  /** Activities rendered right now, in reverse chronological order. */
  visibleActivities: readonly TicketActivity[];
}

/**
 * Mirrors Issues' `resolveProcessGroupDisplay` for ticket activities:
 * - 1–2 activities never fold and show no redundant header.
 * - Non-trailing blocks with 3+ activities collapse by default.
 * - Trailing blocks show up to 4 recent activities directly; longer ones show
 *   the latest 4 plus a "show older" control, then expose the summary header.
 */
export function resolveTicketActivityGroupDisplay({
  activities,
  isTrailing,
  preserveExpanded = false,
  manuallyExpanded,
  manuallyCollapsed,
  showOlder,
}: {
  activities: readonly TicketActivity[];
  isTrailing: boolean;
  /**
   * True when this block was trailing right before the reader posted a comment
   * below it: keep its expanded state and visible window instead of collapsing
   * in front of them, while still exposing a summary header so it can be
   * folded manually.
   */
  preserveExpanded?: boolean;
  manuallyExpanded: boolean;
  manuallyCollapsed: boolean;
  showOlder: boolean;
}): TicketActivityGroupDisplayState {
  const count = activities.length;

  if (count < TICKET_ACTIVITY_GROUP_FOLD_MIN) {
    return {
      collapsible: false,
      expanded: true,
      showHeader: false,
      hiddenOlderCount: 0,
      visibleActivities: activities,
    };
  }

  if (isTrailing || preserveExpanded) {
    if (isTrailing && count <= TICKET_TRAILING_ACTIVITY_VISIBLE_LIMIT) {
      return {
        collapsible: false,
        expanded: true,
        showHeader: false,
        hiddenOlderCount: 0,
        visibleActivities: activities,
      };
    }

    const expanded = manuallyExpanded ? true : !manuallyCollapsed;
    if (!expanded) {
      return {
        collapsible: true,
        expanded: false,
        showHeader: true,
        hiddenOlderCount: 0,
        visibleActivities: [],
      };
    }

    const hiddenOlderCount =
      showOlder || count <= TICKET_TRAILING_ACTIVITY_VISIBLE_LIMIT
        ? 0
        : count - TICKET_TRAILING_ACTIVITY_VISIBLE_LIMIT;
    return {
      collapsible: true,
      expanded: true,
      // Keep the single "Show N more" control uncluttered until older entries
      // are revealed, then surface the summary header so the block can fold.
      showHeader: hiddenOlderCount === 0,
      hiddenOlderCount,
      visibleActivities:
        hiddenOlderCount > 0
          ? activities.slice(0, TICKET_TRAILING_ACTIVITY_VISIBLE_LIMIT)
          : activities,
    };
  }

  const expanded = manuallyExpanded && !manuallyCollapsed;
  return {
    collapsible: true,
    expanded,
    showHeader: true,
    hiddenOlderCount: 0,
    visibleActivities: expanded ? activities : [],
  };
}

export interface TicketActivityGroupSummary {
  /** Unique human actors participating in the group, in first-seen order. */
  actors: string[];
  /** Latest ticket status transition target in the group, when present. */
  statusTo: string | null;
  firstAt: string;
  lastAt: string;
  count: number;
}

function isSystemActorName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return (
    !normalized ||
    normalized === "system" ||
    normalized === "multica" ||
    normalized === "系统" ||
    normalized === "监控系统"
  );
}

export function summarizeTicketActivityGroup(
  activities: readonly TicketActivity[],
): TicketActivityGroupSummary {
  const seen = new Set<string>();
  const actors: string[] = [];
  let statusTo: string | null = null;
  let latestStatusTime = -Infinity;
  let firstAt = "";
  let firstTime = Infinity;
  let lastAt = "";
  let lastTime = -Infinity;

  for (const activity of activities) {
    const actor = activity.actor.trim();
    if (!isSystemActorName(actor) && !seen.has(actor)) {
      seen.add(actor);
      actors.push(actor);
    }
    const time = timelineSortTime(activity.at);
    if (time < firstTime) {
      firstTime = time;
      firstAt = activity.at;
    }
    if (time > lastTime) {
      lastTime = time;
      lastAt = activity.at;
    }
    if (activity.action === "status_changed") {
      const to = activity.meta?.to;
      if (typeof to === "string" && to && time >= latestStatusTime) {
        latestStatusTime = time;
        statusTo = to;
      }
    }
  }

  return {
    actors,
    statusTo,
    firstAt,
    lastAt,
    count: activities.length,
  };
}
