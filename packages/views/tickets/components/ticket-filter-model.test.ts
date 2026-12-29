// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addDaysDateOnly, todayDateOnly } from "@multica/core/issues/date";
import {
  advancedFilterFromSimple,
  clearTicketFilterDimension,
  computeTicketFacetCounts,
  countActiveTicketFilters,
  createEmptyTicketFilterState,
  createTicketFilterCondition,
  createTicketFilterGroup,
  matchesTicketFilter,
  simpleFromAdvancedFilter,
  type TicketFilterContext,
  type TicketFilterState,
} from "./ticket-filter-model";
import { getTicketAgentSettings, listProjects, listTickets } from "../mock-data";
import { listMembers } from "../permissions-data";
import type { Ticket } from "../types";

function context(): TicketFilterContext {
  return {
    members: listMembers(),
    agents: getTicketAgentSettings().agents,
    projects: listProjects(),
    currentUser: { name: "林可", email: "linke@example.com" },
  };
}

function seedTicket(id: string): Ticket {
  const ticket = listTickets().find((item) => item.id === id);
  if (!ticket) throw new Error(`missing seed ticket ${id}`);
  return ticket;
}

describe("ticket filter model", () => {
  it("hides archived tickets unless includeArchived is enabled", () => {
    const ctx = context();
    const archived = { ...seedTicket("TKT-101"), archivedAt: "2026-12-29T00:00:00Z" };
    expect(
      matchesTicketFilter(archived, createEmptyTicketFilterState(), ctx),
    ).toBe(false);
    expect(
      matchesTicketFilter(
        archived,
        { ...createEmptyTicketFilterState(), includeArchived: true },
        ctx,
      ),
    ).toBe(true);
  });

  it("filters simple dimensions and facets", () => {
    const ctx = context();
    const tickets = listTickets();
    const accepted = {
      ...createEmptyTicketFilterState(),
      statusFilters: ["accepted" as const],
    };
    const acceptedTickets = tickets.filter((ticket) =>
      matchesTicketFilter(ticket, accepted, ctx),
    );
    expect(acceptedTickets.some((ticket) => ticket.id === "WEB-203")).toBe(true);
    expect(acceptedTickets.some((ticket) => ticket.id === "TKT-101")).toBe(false);

    const notAccepted = { ...accepted, negatedFilters: ["status" as const] };
    expect(
      matchesTicketFilter(seedTicket("TKT-101"), notAccepted, ctx),
    ).toBe(true);
    expect(
      matchesTicketFilter(seedTicket("WEB-203"), notAccepted, ctx),
    ).toBe(false);

    const zhou = ctx.members.find((member) => member.name === "周远");
    expect(zhou).toBeTruthy();
    const assignee = {
      ...createEmptyTicketFilterState(),
      assigneeFilters: [`member:${zhou!.id}`],
    };
    expect(
      matchesTicketFilter(seedTicket("TKT-101"), assignee, ctx),
    ).toBe(true);
    expect(
      matchesTicketFilter(seedTicket("TKT-101"), {
        ...assignee,
        negatedFilters: ["assignee"],
      }, ctx),
    ).toBe(false);

    const counts = computeTicketFacetCounts(tickets, ctx);
    expect(counts.status.get("accepted")).toBeGreaterThan(0);
    expect(counts.assignee.get(`member:${zhou!.id}`)).toBeGreaterThan(0);
    expect(counts.project.get("proj-web")).toBeGreaterThan(0);
    expect(counts.type.get("bug")).toBeGreaterThan(0);
  });

  it("supports independent agent, creator and core filters", () => {
    const ctx: TicketFilterContext = {
      ...context(),
      agents: [{ id: "agent-1", name: "需求澄清专家" }],
    };
    const base = seedTicket("TKT-101");
    const withAgent: Ticket = {
      ...base,
      agentId: "agent-1",
      agentName: "需求澄清专家",
      isCore: true,
    };
    const unassigned: Ticket = {
      ...base,
      id: "TKT-950",
      assignee: "未分配",
      assigneeType: "none",
      assigneeMemberId: undefined,
      agentId: undefined,
      agentName: undefined,
    };
    expect(
      matchesTicketFilter(withAgent, {
        ...createEmptyTicketFilterState(),
        agentFilters: ["agent:agent-1"],
      }, ctx),
    ).toBe(true);
    expect(
      matchesTicketFilter(unassigned, {
        ...createEmptyTicketFilterState(),
        includeNoAgent: true,
      }, ctx),
    ).toBe(true);
    expect(
      matchesTicketFilter(withAgent, {
        ...createEmptyTicketFilterState(),
        includeNoAgent: true,
      }, ctx),
    ).toBe(false);
    expect(
      matchesTicketFilter(withAgent, {
        ...createEmptyTicketFilterState(),
        coreFilters: ["core"],
      }, ctx),
    ).toBe(true);
    expect(
      matchesTicketFilter(base, {
        ...createEmptyTicketFilterState(),
        coreFilters: ["core"],
      }, ctx),
    ).toBe(base.isCore);

    const linke = ctx.members.find((member) => member.name === "林可");
    expect(linke).toBeTruthy();
    const created: Ticket = {
      ...base,
      reporterId: linke!.id,
      reporterName: "林可",
      reporterEmail: linke!.email,
    };
    expect(
      matchesTicketFilter(created, {
        ...createEmptyTicketFilterState(),
        creatorFilters: [`member:${linke!.id}`],
      }, ctx),
    ).toBe(true);
  });

  it("filters expected launch date buckets", () => {
    const ctx = context();
    const today = todayDateOnly();
    const base = seedTicket("TKT-101");
    expect(
      matchesTicketFilter(
        { ...base, expectedLaunchedAt: today },
        { ...createEmptyTicketFilterState(), expectedLaunchFilters: ["today"] },
        ctx,
      ),
    ).toBe(true);
    expect(
      matchesTicketFilter(
        { ...base, expectedLaunchedAt: addDaysDateOnly(-2) },
        {
          ...createEmptyTicketFilterState(),
          expectedLaunchFilters: ["overdue"],
        },
        ctx,
      ),
    ).toBe(true);
    expect(
      matchesTicketFilter(
        { ...base, expectedLaunchedAt: undefined },
        { ...createEmptyTicketFilterState(), expectedLaunchFilters: ["none"] },
        ctx,
      ),
    ).toBe(true);
  });

  it("filters created date presets", () => {
    const ctx = context();
    const today = todayDateOnly();
    const base = seedTicket("TKT-101");
    const now = new Date();
    const todayIso = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      12,
    ).toISOString();
    const yesterday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 2,
      12,
    );
    expect(
      matchesTicketFilter(
        { ...base, createdAt: todayIso },
        {
          ...createEmptyTicketFilterState(),
          dateFilter: { field: "created_at", preset: "today" },
        },
        ctx,
      ),
    ).toBe(true);
    expect(
      matchesTicketFilter(
        { ...base, createdAt: yesterday.toISOString() },
        {
          ...createEmptyTicketFilterState(),
          dateFilter: { field: "created_at", preset: "today" },
        },
        ctx,
      ),
    ).toBe(false);
    const from = addDaysDateOnly(-2);
    expect(
      matchesTicketFilter(
        { ...base, updatedAt: yesterday.toISOString() },
        {
          ...createEmptyTicketFilterState(),
          dateFilter: {
            field: "updated_at",
            from,
            to: today,
          },
        },
        ctx,
      ),
    ).toBe(true);
  });

  it("evaluates relation filters against the viewer", () => {
    const ctx = context();
    const base = {
      ...seedTicket("TKT-101"),
      assignee: "林可",
      reporterName: "林可",
      reporterEmail: "linke@example.com",
      subscribed: true,
    };
    for (const relation of ["assigned", "created", "subscribed"] as const) {
      expect(
        matchesTicketFilter(base, {
          ...createEmptyTicketFilterState(),
          relationFilters: [relation],
        }, ctx),
      ).toBe(true);
    }
  });

  it("round-trips simple filters through the advanced tree and blocks lossy trees", () => {
    const fresh = createEmptyTicketFilterState();
    const simple: TicketFilterState = {
      ...fresh,
      statusFilters: ["in_progress"],
      priorityFilters: ["p0"],
      includeNoProject: true,
      negatedFilters: ["priority"],
    };
    const tree = advancedFilterFromSimple(simple, simple.negatedFilters);
    const roundTrip = simpleFromAdvancedFilter(tree);
    expect(roundTrip).not.toBeNull();
    expect(roundTrip?.statusFilters).toEqual(["in_progress"]);
    expect(roundTrip?.priorityFilters).toEqual(["p0"]);
    expect(roundTrip?.includeNoProject).toBe(true);
    expect(roundTrip?.negatedFilters).toEqual(["priority"]);

    const anyTree = createTicketFilterGroup("any", [
      createTicketFilterCondition("status", ["accepted"]),
      createTicketFilterCondition("priority", ["p0"]),
    ]);
    expect(simpleFromAdvancedFilter(anyTree)).toBeNull();

    const grouped = createTicketFilterGroup("all", [
      createTicketFilterGroup("any", [
        createTicketFilterCondition("status", ["accepted"]),
      ]),
    ]);
    expect(simpleFromAdvancedFilter(grouped)).toBeNull();

    const repeated = createTicketFilterGroup("all", [
      createTicketFilterCondition("status", ["accepted"]),
      createTicketFilterCondition("status", ["pending"]),
    ]);
    expect(simpleFromAdvancedFilter(repeated)).toBeNull();
  });

  it("matches advanced groups, negation and emptiness", () => {
    const ctx = context();
    const ticket102 = seedTicket("TKT-102");
    const ticket101 = seedTicket("TKT-101");

    const all = createTicketFilterGroup("all", [
      createTicketFilterCondition("priority", ["p0"]),
      createTicketFilterCondition("status", ["in_progress"]),
    ]);
    expect(
      matchesTicketFilter(ticket102, {
        ...createEmptyTicketFilterState(),
        advancedFilter: all,
      }, ctx),
    ).toBe(true);
    expect(
      matchesTicketFilter(ticket101, {
        ...createEmptyTicketFilterState(),
        advancedFilter: all,
      }, ctx),
    ).toBe(false);

    const any = createTicketFilterGroup("any", [
      createTicketFilterCondition("priority", ["p0"]),
      createTicketFilterCondition("priority", ["p1"]),
    ]);
    expect(
      matchesTicketFilter(ticket101, {
        ...createEmptyTicketFilterState(),
        advancedFilter: any,
      }, ctx),
    ).toBe(true);

    const unassigned: Ticket = {
      ...ticket101,
      assignee: "未分配",
      assigneeType: "none",
      assigneeMemberId: undefined,
    };
    const emptyAssignee = createTicketFilterGroup("all", [
      createTicketFilterCondition("assignee", ["none"]),
    ]);
    expect(
      matchesTicketFilter(unassigned, {
        ...createEmptyTicketFilterState(),
        advancedFilter: emptyAssignee,
      }, ctx),
    ).toBe(true);
    expect(
      matchesTicketFilter(ticket101, {
        ...createEmptyTicketFilterState(),
        advancedFilter: emptyAssignee,
      }, ctx),
    ).toBe(false);
    const notEmptyAssignee = createTicketFilterGroup("all", [
      createTicketFilterCondition("assignee", ["none"], true),
    ]);
    expect(
      matchesTicketFilter(ticket101, {
        ...createEmptyTicketFilterState(),
        advancedFilter: notEmptyAssignee,
      }, ctx),
    ).toBe(true);
  });

  it("counts and clears dimensions", () => {
    const ctx = context();
    let filters: TicketFilterState = {
      ...createEmptyTicketFilterState(),
      statusFilters: ["accepted"],
      priorityFilters: ["p0"],
      includeNoProject: true,
      dateFilter: { field: "created_at", preset: "today" },
      advancedFilter: createTicketFilterGroup("all", [
        createTicketFilterCondition("source", ["business"]),
      ]),
    };
    expect(countActiveTicketFilters(filters)).toBe(5);
    filters = clearTicketFilterDimension(filters, "status");
    expect(filters.statusFilters).toEqual([]);
    expect(countActiveTicketFilters(filters)).toBe(4);
    expect(
      matchesTicketFilter(seedTicket("TKT-102"), filters, ctx),
    ).toBe(false);
  });
});
