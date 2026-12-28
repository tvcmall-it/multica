// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  applyCollectionDelta,
  buildCollectionDescription,
  collectionErrorMessage,
  deriveCollectionTitle,
  mapCollectionState,
} from "./collection";

describe("ticket collection conversation helpers", () => {
  it("maps collection DTOs and applies streaming deltas", () => {
    const state = mapCollectionState({
      configured: true,
      session: {
        id: "collection-1",
        member_id: "m-1",
        agent_id: "agent-1",
        workspace_id: "ws-1",
        actor_user_id: "u-1",
        chat_session_id: "chat-1",
        status: "active",
        created_at: "2026-12-25T10:00:00Z",
        updated_at: "2026-12-25T10:00:00Z",
      },
      agent: { id: "agent-1", name: "需求收集专家" },
      items: [
        {
          id: "cm-1",
          session_id: "collection-1",
          author_type: "member",
          author_name: "林可",
          body: "优化工单列表导出",
          status: "complete",
          created_at: "2026-12-25T10:00:00Z",
          updated_at: "2026-12-25T10:00:00Z",
        },
        {
          id: "cm-2",
          session_id: "collection-1",
          author_type: "agent",
          author_name: "需求收集专家",
          body: "请补充",
          quick_actions: [{ label: "Follow up", prompt: "Follow up", primary: true }],
          status: "pending",
          created_at: "2026-12-25T10:01:00Z",
          updated_at: "2026-12-25T10:01:00Z",
        },
      ],
    });
    expect(state.configured).toBe(true);
    expect(state.session?.status).toBe("active");
    expect(state.agent?.name).toBe("需求收集专家");
    expect(state.items[1]?.quickActions).toEqual([
      { label: "Follow up", prompt: "Follow up", primary: true },
    ]);
    const streamed = applyCollectionDelta(
      state,
      "cm-2",
      "请补充验收标准",
    );
    expect(streamed.items[1]?.body).toBe("请补充验收标准");
    expect(state.items[1]?.body).toBe("请补充");
  });

  it("derives confirm draft defaults from the conversation", () => {
    const items = [
      {
        id: "cm-1",
        sessionId: "collection-1",
        authorType: "member" as const,
        authorName: "林可",
        body: "# 优化工单列表导出\n\n支持筛选后批量导出",
        status: "complete" as const,
        createdAt: "2026-12-25T10:00:00Z",
        updatedAt: "2026-12-25T10:00:00Z",
      },
    ];
    expect(deriveCollectionTitle(items)).toBe("优化工单列表导出");
    const description = buildCollectionDescription(items);
    expect(description).toContain("## 需求收集对话");
    expect(description).toContain("支持筛选后批量导出");
  });

  it("reads structured API error codes", () => {
    expect(
      collectionErrorMessage({
        message: "fallback",
        body: { code: "collection_reply_pending", error: "wait" },
      }),
    ).toEqual({ code: "collection_reply_pending", message: "wait" });
  });
});
