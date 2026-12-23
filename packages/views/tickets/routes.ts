const encode = (value: string) => encodeURIComponent(value);

/**
 * Global routes owned by the ticket module. Kept local so the shared
 * @multica/core/paths surface does not need to know about tickets.
 */
export const ticketPaths = {
  tickets: () => "/tickets",
  ticketDetail: (id: string) => `/tickets/${encode(id)}`,
  ticketsDashboard: () => "/tickets/dashboard",
  ticketsPlanning: () => "/tickets/planning",
  ticketVersions: () => "/tickets/versions",
  ticketPermissions: () => "/tickets/permissions",
  ticketSettings: () => "/tickets/settings",
};
