import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithI18n } from "../../test/i18n";
import { TicketCommentCard } from "./ticket-comment-card";
import type { TicketMessage } from "../types";

function comment(overrides: Partial<TicketMessage> = {}): TicketMessage {
  return {
    id: "comment-1",
    author: "support",
    authorName: "刘德华",
    body: "请帮忙确认一下",
    at: "2026-12-24T10:00:00Z",
    ...overrides,
  };
}

function renderCard(message: TicketMessage, replies: TicketMessage[] = []) {
  return renderWithI18n(
    <TicketCommentCard
      ticketId="TKT-101"
      message={message}
      replies={replies}
      actorName="刘德华"
      onChanged={vi.fn()}
      onCreateRequirement={vi.fn()}
    />,
  );
}

describe("TicketCommentCard agent replies", () => {
  it("renders a completed agent reply with its avatar and streamed body", () => {
    renderCard(comment(), [
      comment({
        id: "agent-reply-1",
        author: "agent",
        authorAgentId: "agent-1",
        authorName: "流程验证专员",
        authorAvatarUrl: "/api/agent-avatars/v1/585.png",
        parentId: "comment-1",
        body: "当前进度已确认。",
        status: "complete",
      }),
    ]);
    expect(screen.getByText("当前进度已确认。")).toBeInTheDocument();
    expect(screen.getByText("流程验证专员")).toBeInTheDocument();
    expect(
      document.querySelector('img[src="/api/agent-avatars/v1/585.png"]'),
    ).not.toBeNull();
  });

  it("shows progress for a pending reply and streams partial text", () => {
    renderCard(comment(), [
      comment({
        id: "agent-reply-1",
        author: "agent",
        authorAgentId: "agent-1",
        authorName: "流程验证专员",
        parentId: "comment-1",
        body: "正在确认",
        status: "pending",
      }),
    ]);
    expect(screen.getByText("正在确认")).toBeInTheDocument();
    expect(screen.getByText("Thinking...")).toBeInTheDocument();
  });

  it("surfaces a failed mention reply with its reason", () => {
    renderCard(comment(), [
      comment({
        id: "agent-reply-1",
        author: "agent",
        authorAgentId: "agent-1",
        authorName: "流程验证专员",
        parentId: "comment-1",
        body: "",
        status: "failed",
        error: "该智能体未在工单智能体设置中启用",
      }),
    ]);
    expect(
      screen.getByText(/该智能体未在工单智能体设置中启用/),
    ).toBeInTheDocument();
  });
});
