import { roleHasPermission, type TeamMember } from "./permissions-data";
import type { Ticket } from "./types";

export interface TicketEditIdentity {
  id?: string;
  name?: string;
  email?: string;
}

/**
 * Whether the actor is the ticket reporter. API tickets carry the reporter's
 * ticket_member id; legacy/imported rows without a member id fall back to the
 * reporter email.
 */
export function isTicketReporter(
  ticket: Pick<Ticket, "reporterId" | "reporterEmail" | "reporterName">,
  member: TeamMember | undefined,
  identity?: TicketEditIdentity | null,
): boolean {
  if (ticket.reporterId) return member?.id === ticket.reporterId;
  const reporterEmail = ticket.reporterEmail?.trim().toLowerCase();
  const actorEmail = (member?.email || identity?.email || "").trim().toLowerCase();
  if (reporterEmail && actorEmail) return reporterEmail === actorEmail;
  const reporterName = ticket.reporterName?.trim();
  const actorName = member?.name || identity?.name;
  return Boolean(reporterName && actorName && reporterName === actorName);
}

/**
 * Only the reporter may change ticket content, and only while the ticket is
 * still pending acceptance. Other roles never edit content after submission.
 */
export function canEditTicketContent(
  ticket: Pick<Ticket, "status" | "reporterId" | "reporterEmail" | "reporterName">,
  member: TeamMember | undefined,
  identity?: TicketEditIdentity | null,
): boolean {
  if (ticket.status !== "pending") return false;
  if (!roleHasPermission(member?.role, "submit_ticket")) return false;
  return isTicketReporter(ticket, member, identity);
}

/**
 * While a ticket is pending acceptance, the reporter may edit assignment
 * fields as part of ticket content, and reviewers (owner, admin, product)
 * may triage the related project and assignee. Once accepted, assignment is
 * locked with the rest of the ticket content.
 */
export function canEditTicketAssignment(
  ticket: Pick<Ticket, "status" | "reporterId" | "reporterEmail" | "reporterName">,
  member: TeamMember | undefined,
  identity?: TicketEditIdentity | null,
): boolean {
  if (ticket.status !== "pending") return false;
  return (
    canEditTicketContent(ticket, member, identity) ||
    roleHasPermission(member?.role, "review_ticket")
  );
}
