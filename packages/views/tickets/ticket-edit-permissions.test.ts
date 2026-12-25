import { describe, expect, it } from "vitest";
import { canEditTicketContent, isTicketReporter } from "./ticket-edit-permissions";
import type { TeamMember } from "./permissions-data";
import type { Ticket } from "./types";

const business: TeamMember = {
  id: "m-1",
  name: "提报人",
  email: "reporter@example.com",
  role: "business",
  department: "",
  projectIds: [],
  status: "active",
  lastActiveAt: "",
  joinedAt: "",
};

const admin: TeamMember = {
  ...business,
  id: "m-2",
  name: "管理员",
  email: "admin@example.com",
  role: "admin",
};

function ticket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: "t-1",
    ticketNumber: "TKT-1",
    title: "Title",
    description: "",
    type: "feature",
    priority: "p2",
    status: "pending",
    source: "business",
    businessImpact: "",
    expectedOutcome: "",
    isCore: false,
    acceptanceFeedback: "",
    assignee: "未分配",
    reporterId: "m-1",
    reporterName: "提报人",
    reporterEmail: "reporter@example.com",
    dueDate: "",
    estimatedPoints: 0,
    createdAt: "",
    updatedAt: "",
    planIds: [],
    activities: [],
    messages: [],
    attachments: [],
    ...overrides,
  };
}

describe("ticket edit permissions", () => {
  it("matches the reporter by member id, falling back to email", () => {
    expect(isTicketReporter(ticket(), business)).toBe(true);
    expect(isTicketReporter(ticket(), admin)).toBe(false);
    expect(
      isTicketReporter(
        ticket({ reporterId: undefined }),
        { ...business, id: "m-9", email: "reporter@example.com" },
      ),
    ).toBe(true);
  });

  it("allows only the reporter to edit content while pending", () => {
    expect(canEditTicketContent(ticket(), business)).toBe(true);
    expect(canEditTicketContent(ticket(), admin)).toBe(false);
    expect(canEditTicketContent(ticket({ status: "accepted" }), business)).toBe(false);
    expect(canEditTicketContent(ticket({ status: "needs_info" }), business)).toBe(false);
    expect(
      canEditTicketContent(
        ticket(),
        { ...business, role: "viewer" },
      ),
    ).toBe(false);
  });
});
