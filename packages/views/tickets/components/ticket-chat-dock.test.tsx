import type { ReactNode } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../../test/i18n";
import type { TicketStreamEvent } from "../api";

const stream = vi.hoisted(() => ({
  handler: null as ((event: TicketStreamEvent) => void) | null,
}));

vi.mock("../api", () => ({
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
});
