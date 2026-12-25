// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  applyDiscussionDelta,
  buildDiscussionTurns,
  mapDiscussionState,
} from "./discussion";
import type { TicketDiscussionMessage } from "./types";

function pendingState() {
  return {
    items: [
      {
        id: "dm-1",
        ticketId: "tkt-1",
        authorType: "member" as const,
        authorName: "刘德华",
        body: "你是谁？",
        status: "complete" as const,
        createdAt: "2026-12-24T10:00:00Z",
        updatedAt: "2026-12-24T10:00:00Z",
      },
      {
        id: "dm-2",
        ticketId: "tkt-1",
        authorType: "agent" as const,
        authorName: "需求澄清专家",
        body: "",
        status: "pending" as const,
        createdAt: "2026-12-24T10:00:01Z",
        updatedAt: "2026-12-24T10:00:01Z",
      },
    ],
    agents: [],
    configured: true,
  };
}

describe("applyDiscussionDelta", () => {
  it("updates the pending reply while keeping other item references stable", () => {
    const state = pendingState();
    const next = applyDiscussionDelta(state, "dm-2", "正在生成");
    expect(next).not.toBe(state);
    expect(next.items[1]?.body).toBe("正在生成");
    expect(next.items[0]).toBe(state.items[0]);
    expect(state.items[1]?.body).toBe("");
  });

  it("returns the same state when the delta matches the current body", () => {
    const state = applyDiscussionDelta(pendingState(), "dm-2", "同样内容");
    expect(applyDiscussionDelta(state, "dm-2", "同样内容")).toBe(state);
    expect(applyDiscussionDelta(state, "missing", "ignored")).toBe(state);
  });
});

describe("buildDiscussionTurns", () => {
  function message(
    id: string,
    authorType: TicketDiscussionMessage["authorType"],
    body: string,
    status: TicketDiscussionMessage["status"] = "complete",
  ): TicketDiscussionMessage {
    return {
      id,
      ticketId: "tkt-1",
      authorType,
      authorName: authorType === "agent" ? "需求澄清专家" : "刘德华",
      body,
      status,
      createdAt: "2026-12-24T10:00:00Z",
      updatedAt: "2026-12-24T10:00:00Z",
    };
  }

  it("groups human messages into turns and folds agent replies into the latest turn", () => {
    const turns = buildDiscussionTurns([
      message("m1", "member", "请查看这张工单并开始处理。"),
      message("a1", "agent", "我先查一下工单。"),
      message("m2", "member", "你是谁？"),
      message("a2", "agent", "正在回复", "pending"),
      message("m3", "member", "第三轮"),
    ]);
    expect(turns).toHaveLength(3);
    expect(turns[0]).toMatchObject({
      id: "m1",
      itemIndex: 0,
      turnNumber: 1,
      prompt: "请查看这张工单并开始处理。",
      replySnippet: "我先查一下工单。",
    });
    expect(turns[1]).toMatchObject({
      id: "m2",
      itemIndex: 2,
      turnNumber: 2,
      prompt: "你是谁？",
      replySnippet: "正在回复",
      isStreaming: true,
    });
    expect(turns[2]).toMatchObject({
      id: "m3",
      itemIndex: 4,
      turnNumber: 3,
      prompt: "第三轮",
    });
    expect(turns[2]?.replySnippet).toBeUndefined();
  });

  it("keeps a leading agent message reachable and skips system rows", () => {
    const turns = buildDiscussionTurns([
      message("s1", "system", "工单已创建"),
      message("a1", "agent", "系统自动分析"),
      message("m1", "member", "继续"),
      message("a2", "agent", "", "failed"),
    ]);
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({
      id: "a1",
      itemIndex: 1,
      turnNumber: 1,
      prompt: "系统自动分析",
    });
    expect(turns[1]).toMatchObject({
      id: "m1",
      itemIndex: 2,
      turnNumber: 2,
      prompt: "继续",
      isFailed: true,
    });
  });
});

describe("mapDiscussionState", () => {
  it("maps a pending reply's streamed body", () => {
    const state = mapDiscussionState({
      items: [
        {
          id: "dm-2",
          ticket_id: "tkt-1",
          author_type: "agent",
          author_agent_id: "agent-1",
          author_name: "需求澄清专家",
          body: "第一段",
          status: "pending",
          created_at: "2026-12-24T10:00:01Z",
          updated_at: "2026-12-24T10:00:02Z",
        },
      ],
      agents: [],
      configured: true,
    });
    expect(state.items[0]?.status).toBe("pending");
    expect(state.items[0]?.body).toBe("第一段");
  });
});
