import type { Ticket, TicketPriority, TicketSource, TicketStatus } from "../types";

export type TicketViewMode = "board" | "list" | "table" | "swimlane";

export type TicketSortBy = "updated" | "created" | "priority" | "due_date" | "title";

export type TicketSortDirection = "asc" | "desc";

export type TicketSwimlaneGrouping = "status" | "source" | "assignee";

export type TicketTableGrouping = "none" | "status" | "source";

export interface TicketCardProperties {
  priority: boolean;
  description: boolean;
  assignee: boolean;
  dueDate: boolean;
  project: boolean;
  type: boolean;
  source: boolean;
  version: boolean;
  linkedIssues: boolean;
  core: boolean;
}

export const DEFAULT_CARD_PROPERTIES: TicketCardProperties = {
  priority: true,
  description: false,
  assignee: true,
  dueDate: true,
  project: true,
  type: true,
  source: true,
  version: true,
  linkedIssues: true,
  core: true,
};

export const TICKET_STATUS_ORDER: TicketStatus[] = [
  "pending",
  "accepted",
  "scheduled",
  "in_progress",
  "launched",
  "deferred",
];

export const TICKET_SOURCE_ORDER: TicketSource[] = [
  "business",
  "product",
  "developer",
  "customer",
  "system",
];

const PRIORITY_RANK: Record<TicketPriority, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

function parseTicketTime(value: string): number {
  const match = value.match(/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (match) {
    return new Date(
      2026,
      Number(match[1]) - 1,
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
    ).getTime();
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function sortTicketList(
  tickets: Ticket[],
  sortBy: TicketSortBy,
  direction: TicketSortDirection,
): Ticket[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...tickets].sort((a, b) => {
    switch (sortBy) {
      case "priority":
        return (PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]) * sign;
      case "due_date":
        return a.dueDate.localeCompare(b.dueDate) * sign;
      case "title":
        return a.title.localeCompare(b.title) * sign;
      case "created":
        return (parseTicketTime(a.createdAt) - parseTicketTime(b.createdAt)) * sign;
      case "updated":
      default:
        return (parseTicketTime(a.updatedAt) - parseTicketTime(b.updatedAt)) * sign;
    }
  });
}
