import type { LinkedIssue, ProductPlan, ProjectVersion, Requirement, Ticket, TicketStatus } from "./types";

export type IssueDeliveryState =
  | "not_started"
  | "in_progress"
  | "partial"
  | "all_done";

export interface IssueProgress {
  total: number;
  done: number;
  percent: number;
  delivery: IssueDeliveryState;
}

export function getIssueProgress(ticket: { linkedIssues: LinkedIssue[] }): IssueProgress {
  const total = ticket.linkedIssues.length;
  const done = ticket.linkedIssues.filter(
    (issue) => issue.status === "done",
  ).length;
  const hasActive = ticket.linkedIssues.some(
    (issue) =>
      issue.status === "in_progress" || issue.status === "in_review",
  );

  let delivery: IssueDeliveryState;
  if (total === 0 || (done === 0 && !hasActive)) {
    delivery = "not_started";
  } else if (done === total) {
    delivery = "all_done";
  } else if (done > 0) {
    delivery = "partial";
  } else {
    delivery = "in_progress";
  }

  return {
    total,
    done,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
    delivery,
  };
}

const DONE_STATUSES: ReadonlySet<TicketStatus> = new Set(["launched"]);

export function isTicketDone(status: TicketStatus): boolean {
  return DONE_STATUSES.has(status);
}

export function isTicketOverdue(
  ticket: Pick<Ticket, "expectedLaunchedAt" | "status">,
  today: string,
): boolean {
  if (DONE_STATUSES.has(ticket.status) || ticket.status === "deferred") {
    return false;
  }
  const expected = ticket.expectedLaunchedAt?.slice(0, 10);
  return Boolean(expected && expected < today);
}

export interface PlanProgress {
  committedTotal: number;
  committedDone: number;
  committedPercent: number;
  candidateTotal: number;
  deferred: number;
}

/** Completion only counts committed items; cancelled items are left out of the denominator. */
export function getPlanProgress(plan: ProductPlan, tickets: Ticket[]): PlanProgress {
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  let committedTotal = 0;
  let committedDone = 0;
  let candidateTotal = 0;
  let deferred = 0;
  for (const item of plan.items) {
    const ticket = byId.get(item.ticketId);
    if (!ticket) continue;
    if (ticket.status === "deferred") deferred += 1;
    if (!item.commitment) {
      candidateTotal += 1;
      continue;
    }
    committedTotal += 1;
    if (isTicketDone(ticket.status)) committedDone += 1;
  }
  return {
    committedTotal,
    committedDone,
    committedPercent:
      committedTotal === 0 ? 0 : Math.round((committedDone / committedTotal) * 100),
    candidateTotal,
    deferred,
  };
}

export interface VersionProgress {
  ticketTotal: number;
  ticketDone: number;
  ticketDeferred: number;
  issueTotal: number;
  issueDone: number;
  issueFailed: number;
  percent: number;
}

export function getVersionProgress(
  version: ProjectVersion,
  tickets: Ticket[],
  requirements: Requirement[],
): VersionProgress {
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  let ticketDone = 0;
  let ticketDeferred = 0;
  let issueTotal = 0;
  let issueDone = 0;
  let issueFailed = 0;
  for (const ticketId of version.ticketIds) {
    const ticket = byId.get(ticketId);
    if (!ticket) continue;
    if (isTicketDone(ticket.status)) ticketDone += 1;
    if (ticket.status === "deferred") ticketDeferred += 1;
    for (const requirement of requirements.filter((item) => item.ticketId === ticketId)) {
      for (const issue of requirement.linkedIssues) {
        if (issue.versionId && issue.versionId !== version.id) continue;
        issueTotal += 1;
        if (issue.status === "done") issueDone += 1;
        if (issue.run?.status === "failed" || issue.syncStatus === "failed") issueFailed += 1;
      }
    }
  }
  const ticketTotal = version.ticketIds.length;
  return {
    ticketTotal,
    ticketDone,
    ticketDeferred,
    issueTotal,
    issueDone,
    issueFailed,
    percent: issueTotal > 0 ? Math.round((issueDone / issueTotal) * 100) : 0,
  };
}
