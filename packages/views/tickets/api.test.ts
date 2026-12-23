// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.fn();

vi.mock("@multica/core/api", () => ({
  api: {
    request: (...args: unknown[]) => requestMock(...args),
  },
}));

import { ticketApi } from "./api";

describe("ticketApi", () => {
  beforeEach(() => {
    requestMock.mockReset();
    requestMock.mockResolvedValue({ items: [], total: 0, next_cursor: "" });
  });

  it("uses the /api/tickets/v1 prefix and encodes query parameters", async () => {
    await ticketApi.listTickets({ status: "pending", priority: "p0", q: "export" });
    expect(requestMock).toHaveBeenCalledWith(
      "/api/tickets/v1/tickets?status=pending&priority=p0&q=export",
      undefined,
    );
  });

  it("sends JSON bodies and Idempotency-Key for from-new-issue", async () => {
    requestMock.mockResolvedValue({ id: "task-1" });
    await ticketApi.addTaskFromNewIssue("TKT-101", { project_id: "p1", title: "Build" }, "key-1");
    expect(requestMock).toHaveBeenCalledTimes(1);
    const [path, init] = requestMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/tickets/v1/tickets/TKT-101/tasks/from-new-issue");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("key-1");
    expect(JSON.parse(String(init.body))).toEqual({ project_id: "p1", title: "Build" });
  });

  it("unwraps list responses", async () => {
    requestMock.mockResolvedValue({ items: [{ id: "p1" }] });
    await expect(ticketApi.listProjects()).resolves.toEqual([{ id: "p1" }]);
  });
});
