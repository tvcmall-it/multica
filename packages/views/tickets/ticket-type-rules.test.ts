// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  defaultTicketTypeForSource,
  isTicketTypeAllowedForSource,
  ticketTypesForSource,
} from "./ticket-type-rules";

describe("ticket type rules by source", () => {
  it("offers outcome-oriented types for business requesters", () => {
    expect(ticketTypesForSource("business")).toEqual([
      "feature",
      "improvement",
      "bug",
    ]);
    expect(isTicketTypeAllowedForSource("business", "tech_debt")).toBe(false);
  });

  it("adds discovery and work items for product", () => {
    expect(ticketTypesForSource("product")).toContain("research");
    expect(ticketTypesForSource("product")).toContain("task");
    expect(isTicketTypeAllowedForSource("product", "tech_debt")).toBe(false);
  });

  it("adds engineering types for developers", () => {
    expect(ticketTypesForSource("developer")).toEqual([
      "bug",
      "tech_debt",
      "research",
      "task",
    ]);
    expect(defaultTicketTypeForSource("developer")).toBe("tech_debt");
    expect(isTicketTypeAllowedForSource("developer", "feature")).toBe(false);
  });

  it("defaults to feature for business, product and customer sources", () => {
    expect(defaultTicketTypeForSource("business")).toBe("feature");
    expect(defaultTicketTypeForSource("product")).toBe("feature");
    expect(defaultTicketTypeForSource("customer")).toBe("feature");
  });
});
