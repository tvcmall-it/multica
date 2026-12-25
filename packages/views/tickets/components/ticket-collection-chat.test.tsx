import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.hoisted(() => ({
  getOrCreateCollectionSession: vi.fn(),
  getCollectionSession: vi.fn(),
  postCollectionMessage: vi.fn(),
  resetCollectionSession: vi.fn(),
}));
const subscribeMock = vi.hoisted(() => vi.fn());

vi.mock("../api", () => ({
  ticketApi: apiMock,
  subscribeTicketEvents: subscribeMock,
}));

import { useTicketCollectionConversation } from "./ticket-collection-chat";

const session = {
  id: "collection-1",
  member_id: "m-1",
  agent_id: "agent-1",
  workspace_id: "ws-1",
  actor_user_id: "user-1",
  chat_session_id: "chat-1",
  status: "active",
  created_at: "2026-12-25T10:00:00Z",
  updated_at: "2026-12-25T10:00:00Z",
};
const agent = { id: "agent-1", name: "需求收集专家" };

describe("useTicketCollectionConversation", () => {
  afterEach(() => {
    vi.clearAllMocks();
    subscribeMock.mockReset();
  });

  it("streams collection deltas and reconciles updates over SSE", async () => {
    let handlers: Parameters<typeof subscribeMock>[0] | undefined;
    subscribeMock.mockImplementation((next) => {
      handlers = next;
      return () => {};
    });
    apiMock.getOrCreateCollectionSession.mockResolvedValue({
      configured: true,
      session,
      agent,
      items: [],
    });
    const memberMessage = {
      id: "cm-1",
      session_id: "collection-1",
      author_type: "member",
      author_name: "林可",
      body: "优化工单列表导出",
      status: "complete",
      created_at: "2026-12-25T10:01:00Z",
      updated_at: "2026-12-25T10:01:00Z",
    };
    const pendingReply = {
      id: "cm-2",
      session_id: "collection-1",
      author_type: "agent",
      author_agent_id: "agent-1",
      author_name: "需求收集专家",
      body: "",
      status: "pending",
      created_at: "2026-12-25T10:02:00Z",
      updated_at: "2026-12-25T10:02:00Z",
    };
    apiMock.postCollectionMessage.mockResolvedValue({
      configured: true,
      session,
      agent,
      items: [memberMessage, pendingReply],
    });
    apiMock.getCollectionSession.mockResolvedValue({
      configured: true,
      session,
      agent,
      items: [
        memberMessage,
        { ...pendingReply, body: "请补充验收标准", status: "complete" },
      ],
    });

    const { result } = renderHook(() => useTicketCollectionConversation());
    await act(async () => {
      await result.current.start("优化工单列表导出");
    });
    await waitFor(() =>
      expect(apiMock.postCollectionMessage).toHaveBeenCalledWith(
        "collection-1",
        { body: "优化工单列表导出" },
      ),
    );
    expect(result.current.state.items).toHaveLength(2);
    expect(result.current.state.items[1]?.status).toBe("pending");
    await waitFor(() => expect(subscribeMock).toHaveBeenCalled());

    act(() => {
      handlers?.onEvent?.({
        event: "ticket_collection:delta",
        data: {
          session_id: "collection-1",
          message_id: "cm-2",
          body: "请补充",
        },
      });
    });
    expect(result.current.state.items[1]?.body).toBe("请补充");
    act(() => {
      handlers?.onEvent?.({
        event: "ticket_collection:updated",
        data: { session_id: "collection-1", message_id: "cm-2" },
      });
    });
    await waitFor(() =>
      expect(result.current.state.items[1]?.status).toBe("complete"),
    );
    expect(result.current.state.items[1]?.body).toBe("请补充验收标准");
  });

  it("exposes setup issues without throwing", async () => {
    apiMock.getOrCreateCollectionSession.mockResolvedValue({
      configured: false,
      error_code: "requirement_collector_not_configured",
      issue: "requirement collector agent is not configured",
      items: [],
    });
    const { result } = renderHook(() => useTicketCollectionConversation());
    await act(async () => {
      await result.current.start("seed");
    });
    expect(result.current.state.configured).toBe(false);
    expect(result.current.state.errorCode).toBe(
      "requirement_collector_not_configured",
    );
    expect(apiMock.postCollectionMessage).not.toHaveBeenCalled();
  });
});
