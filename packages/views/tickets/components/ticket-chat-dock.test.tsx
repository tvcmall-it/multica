import type { ReactNode } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../../test/i18n";
import type { TicketStreamEvent } from "../api";

const stream = vi.hoisted(() => ({
  handler: null as ((event: TicketStreamEvent) => void) | null,
  getTicketCollectionSession: vi.fn(),
  postCollectionMessage: vi.fn(),
}));

vi.mock("../api", () => ({
  ticketApi: {
    getTicketCollectionSession: stream.getTicketCollectionSession,
    postCollectionMessage: stream.postCollectionMessage,
  },
  subscribeTicketEvents: (handlers: {
    onEvent?: (event: TicketStreamEvent) => void;
  }) => {
    stream.handler = handlers.onEvent ?? null;
    return () => {
      stream.handler = null;
    };
  },
}));

vi.mock("./ticket-discussion-thread", () => ({
  TicketDiscussionThread: () => <div data-testid="ticket-discussion-mock" />,
}));

vi.mock("@multica/ui/components/common/tooltip-hint", () => ({
  TooltipHint: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { TicketChatDock } from "./ticket-chat-dock";

function emit(event: TicketStreamEvent) {
  act(() => {
    stream.handler?.(event);
  });
}

describe("TicketChatDock", () => {
  beforeEach(() => {
    stream.handler = null;
    stream.getTicketCollectionSession.mockReset();
    stream.postCollectionMessage.mockReset();
  });

  it("auto-opens for a new discussion message and ignores a dismissed message", async () => {
    renderWithI18n(<TicketChatDock ticketId="tkt-1" ticketRef="TKT-1" />);
    expect(screen.queryByRole("region", { name: "Chat" })).not.toBeInTheDocument();

    emit({
      event: "ticket_discussion:updated",
      data: { ticket_id: "tkt-1", message_id: "dm-1" },
    });
    expect(screen.getByRole("region", { name: "Chat" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Chat" })).not.toBeInTheDocument();
    });

    // Closing while a reply was active dismisses that message's later deltas.
    emit({
      event: "ticket_discussion:delta",
      data: { ticket_id: "tkt-1", message_id: "dm-1", body: "partial" },
    });
    expect(screen.queryByRole("region", { name: "Chat" })).not.toBeInTheDocument();

    emit({
      event: "ticket_discussion:delta",
      data: { ticket_id: "tkt-1", message_id: "dm-2", body: "new reply" },
    });
    expect(screen.getByRole("region", { name: "Chat" })).toBeInTheDocument();
  });

  it("shows the ticket title and reference in the chat header", () => {
    renderWithI18n(
      <TicketChatDock
        ticketId="tkt-1"
        ticketRef="TKT-1"
        ticketTitle="测试需求，有图片"
      />,
    );
    emit({
      event: "ticket_discussion:updated",
      data: { ticket_id: "tkt-1", message_id: "dm-1" },
    });
    expect(
      screen.getByRole("heading", { name: "测试需求，有图片" }),
    ).toBeInTheDocument();
    expect(screen.getByText("TKT-1")).toBeInTheDocument();
  });

  it("ignores discussion events for another ticket", () => {
    renderWithI18n(<TicketChatDock ticketId="tkt-1" ticketRef="TKT-1" />);
    emit({
      event: "ticket_discussion:delta",
      data: { ticket_id: "tkt-2", message_id: "dm-9", body: "other" },
    });
    expect(screen.queryByRole("region", { name: "Chat" })).not.toBeInTheDocument();
  });

  it("shows the requirement collection conversation for pending tickets", async () => {
    stream.getTicketCollectionSession.mockResolvedValue({
      configured: true,
      session: {
        id: "collection-1",
        member_id: "m-1",
        agent_id: "agent-1",
        workspace_id: "ws-1",
        actor_user_id: "user-1",
        chat_session_id: "chat-1",
        status: "committed",
        ticket_id: "tkt-1",
        created_at: "2026-12-28T10:00:00Z",
        updated_at: "2026-12-28T10:00:00Z",
      },
      agent: { id: "agent-1", name: "需求收集专家" },
      items: [
        {
          id: "cm-1",
          session_id: "collection-1",
          author_type: "member",
          author_name: "宋琛琛",
          body: "创建需求时的原始描述",
          status: "complete",
          created_at: "2026-12-28T10:00:00Z",
          updated_at: "2026-12-28T10:00:00Z",
        },
        {
          id: "cm-2",
          session_id: "collection-1",
          author_type: "agent",
          author_agent_id: "agent-1",
          author_name: "需求收集专家",
          body: "需求收集智能体的澄清回复",
          status: "complete",
          created_at: "2026-12-28T10:00:01Z",
          updated_at: "2026-12-28T10:00:01Z",
        },
      ],
    });
    renderWithI18n(
      <QueryClientProvider client={new QueryClient()}>
        <TicketChatDock
          ticketId="tkt-1"
          ticketRef="TKT-791"
          ticketStatus="pending"
          canReplyToCollection
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    expect(
      await screen.findByText("创建需求时的原始描述"),
    ).toBeInTheDocument();
    expect(screen.getByText("需求收集智能体的澄清回复")).toBeInTheDocument();
    expect(screen.queryByTestId("ticket-discussion-mock")).not.toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: /Describe your requirement/i }),
    ).toBeInTheDocument();
    expect(stream.getTicketCollectionSession).toHaveBeenCalledWith("TKT-791");
  });
});
