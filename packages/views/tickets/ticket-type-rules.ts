import type { TicketSource, TicketType } from "./types";

/**
 * Source-specific ticket type catalogs.
 *
 * Business/customer requesters report outcomes (new capability, improvement,
 * or a defect); product adds discovery/work items; engineering adds technical
 * debt and engineering research while keeping bugs and tasks.
 */
export const TICKET_TYPES_BY_SOURCE: Record<
  TicketSource,
  readonly TicketType[]
> = {
  business: ["feature", "improvement", "bug"],
  customer: ["feature", "improvement", "bug"],
  product: ["feature", "improvement", "bug", "research", "task"],
  developer: ["bug", "tech_debt", "research", "task"],
  system: ["bug", "task"],
};

export function ticketTypesForSource(source: TicketSource): TicketType[] {
  return [...TICKET_TYPES_BY_SOURCE[source]];
}

export function defaultTicketTypeForSource(source: TicketSource): TicketType {
  switch (source) {
    case "developer":
      return "tech_debt";
    case "system":
      return "task";
    default:
      return "feature";
  }
}

export function isTicketTypeAllowedForSource(
  source: TicketSource,
  type: TicketType,
): boolean {
  return TICKET_TYPES_BY_SOURCE[source].includes(type);
}
