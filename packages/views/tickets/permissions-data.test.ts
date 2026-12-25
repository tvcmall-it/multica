// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  canMemberViewTicket,
  findMemberByEmail,
  listMembers,
  listRolePermissions,
  resetRolePermissions,
  setRolePermission,
} from "./permissions-data";
import type { TicketVisibilityTarget } from "./permissions-data";

const ticket = (
  overrides: Partial<TicketVisibilityTarget> & { title: string },
): TicketVisibilityTarget & { title: string } => ({ ...overrides });

const tickets = [
  ticket({ title: "ticket-platform-business", projectId: "proj-ticket", reporterId: "u-wangmin", reporterName: "王敏" }),
  ticket({ title: "ticket-platform-customer", projectId: "proj-ticket", reporterId: "u-liuyang", reporterName: "刘洋" }),
  ticket({ title: "ticket-web", projectId: "proj-web", reporterId: "u-linke", reporterName: "林可" }),
  ticket({ title: "ticket-no-project", reporterId: "u-sunyue", reporterName: "孙悦" }),
];

describe("role data scope", () => {
  it("project managers see every project and ticket", () => {
    const lina = findMemberByEmail("lina@example.com")!;
    expect(lina.role).toBe("product");
    expect(lina.projectIds).toEqual(["proj-web"]);
    expect(tickets.every((item) => canMemberViewTicket(lina, item))).toBe(true);
  });

  it("project-scoped roles only see tickets in their bound projects", () => {
    const zhou = findMemberByEmail("zhouyuan@example.com")!;
    expect(zhou.role).toBe("developer");
    expect(zhou.projectIds).toEqual(["proj-ticket", "proj-ops"]);
    const visible = tickets.filter((item) => canMemberViewTicket(zhou, item));
    expect(visible.map((item) => item.title)).toEqual([
      "ticket-platform-business",
      "ticket-platform-customer",
    ]);
  });

  it("business members only see tickets they submitted", () => {
    const liuyang = findMemberByEmail("liuyang@customer.example.com")!;
    const visible = tickets.filter((item) => canMemberViewTicket(liuyang, item));
    expect(visible.map((item) => item.title)).toEqual(["ticket-platform-customer"]);
  });

  it("business leads see their own tickets plus subordinate business tickets", () => {
    const wangmin = findMemberByEmail("wangmin@example.com")!;
    expect(wangmin.role).toBe("business_lead");
    const visible = tickets.filter((item) => canMemberViewTicket(wangmin, item));
    expect(visible.map((item) => item.title)).toEqual([
      "ticket-platform-business",
      "ticket-platform-customer",
    ]);
  });

  it("owner and admin see every project and ticket", () => {
    const owner = findMemberByEmail("chenan@example.com")!;
    expect(tickets.every((item) => canMemberViewTicket(owner, item))).toBe(true);
    expect(listMembers().length).toBeGreaterThanOrEqual(9);
  });
});

describe("project-level role permissions", () => {
  it("layers project overrides over the global matrix and clears cleanly", () => {
    const globalBefore = listRolePermissions();
    expect(listRolePermissions("proj-web").product.manage_plan).toBe(
      globalBefore.product.manage_plan,
    );
    setRolePermission("product", "manage_plan", false, "proj-web");
    expect(listRolePermissions("proj-web").product.manage_plan).toBe(false);
    expect(listRolePermissions().product.manage_plan).toBe(true);
    expect(listRolePermissions("proj-ticket").product.manage_plan).toBe(true);
    resetRolePermissions("proj-web");
    expect(listRolePermissions("proj-web").product.manage_plan).toBe(
      globalBefore.product.manage_plan,
    );
  });
});
