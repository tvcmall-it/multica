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

  it("persists message reactions with PUT", async () => {
    requestMock.mockResolvedValue({ reactions: [{ emoji: "👍", count: 1, reacted: true }] });
    await ticketApi.setMessageReaction("msg-1", "👍", true);
    const [path, init] = requestMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/tickets/v1/messages/msg-1/reactions");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({ emoji: "👍", reacted: true });
  });

  it("calls requirement collection session endpoints", async () => {
    requestMock.mockResolvedValue({
      configured: true,
      items: [],
      session: {
        id: "collection-1",
        member_id: "m-1",
        agent_id: "agent-1",
        workspace_id: "ws-1",
        actor_user_id: "user-1",
        chat_session_id: "chat-1",
        status: "active",
        created_at: "2026-12-25T10:00:00Z",
        updated_at: "2026-12-25T10:00:00Z",
      },
    });
    await ticketApi.getOrCreateCollectionSession();
    expect(requestMock).toHaveBeenLastCalledWith(
      "/api/tickets/v1/collection/sessions",
      expect.objectContaining({ method: "POST" }),
    );
    await ticketApi.postCollectionMessage("collection-1", { body: "需求" });
    const [postPath, postInit] = requestMock.mock.calls[1] as [string, RequestInit];
    expect(postPath).toBe("/api/tickets/v1/collection/sessions/collection-1/messages");
    expect(JSON.parse(String(postInit.body))).toEqual({ body: "需求" });
    requestMock.mockResolvedValue({ id: "ticket-1", ticket_number: "TKT-501" });
    await ticketApi.commitCollectionSession("collection-1", {
      title: "需求",
      description: "描述",
    });
    const [commitPath, commitInit] = requestMock.mock.calls[2] as [string, RequestInit];
    expect(commitPath).toBe("/api/tickets/v1/collection/sessions/collection-1/commit");
    expect(JSON.parse(String(commitInit.body))).toEqual({
      title: "需求",
      description: "描述",
    });
  });

  it("unwraps list responses", async () => {
    requestMock.mockResolvedValue({ items: [{ id: "p1" }] });
    await expect(ticketApi.listProjects()).resolves.toEqual([{ id: "p1" }]);
  });
});
