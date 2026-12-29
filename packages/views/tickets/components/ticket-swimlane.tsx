"use client";

import type { ReactNode } from "react";
import { UserRound } from "@multica/ui/icons";
import { useT } from "../../i18n";
import {
  InitialAvatar,
  TicketStatusIcon,
  useTicketLabels,
} from "../labels";
import type { Ticket, TicketStatus } from "../types";
import { BOARD_CARD_WIDTH, TicketBoardCard } from "./ticket-board";
import {
  DEFAULT_CARD_PROPERTIES,
  TICKET_SOURCE_ORDER,
  TICKET_STATUS_ORDER,
  type TicketCardProperties,
  type TicketSwimlaneGrouping,
} from "./view-config";

interface Swimlane {
  key: string;
  label: string;
  icon: ReactNode;
  tickets: Ticket[];
}

export function TicketSwimlaneView({
  tickets,
  grouping = "status",
  onArchive,
  onUnarchive,
  hiddenStatuses = [],
  showLinkedIssues = true,
  cardProperties = DEFAULT_CARD_PROPERTIES,
}: {
  tickets: Ticket[];
  grouping?: TicketSwimlaneGrouping;
  onArchive?: (ticketId: string) => void;
  onUnarchive?: (ticketId: string) => void;
  hiddenStatuses?: TicketStatus[];
  showLinkedIssues?: boolean;
  cardProperties?: TicketCardProperties;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const visible = tickets.filter((ticket) => !hiddenStatuses.includes(ticket.status));

  let lanes: Swimlane[];
  if (grouping === "source") {
    lanes = TICKET_SOURCE_ORDER.map((source) => ({
      key: source,
      label: labels.source[source],
      icon: <UserRound className="size-4 text-muted-foreground" />,
      tickets: visible.filter((ticket) => ticket.source === source),
    }));
  } else if (grouping === "assignee") {
    const assignees = Array.from(new Set(visible.map((ticket) => ticket.assignee)));
    lanes = assignees.map((assignee) => ({
      key: assignee,
      label: assignee,
      icon: <InitialAvatar name={assignee} size="xs" />,
      tickets: visible.filter((ticket) => ticket.assignee === assignee),
    }));
  } else {
    lanes = TICKET_STATUS_ORDER.filter((status) => !hiddenStatuses.includes(status)).map(
      (status) => ({
        key: status,
        label: labels.status[status],
        icon: <TicketStatusIcon status={status} />,
        tickets: visible.filter((ticket) => ticket.status === status),
      }),
    );
  }

  if (visible.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-16 text-body text-muted-foreground">
        {t(($) => $.workbench.empty)}
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto p-2">
      <div className="space-y-3">
        {lanes.map((lane) => (
          <section
            key={lane.key}
            className="rounded-board-column bg-board-column p-2"
          >
            <header
              data-slot={grouping === "status" ? "issue-group-header" : undefined}
              data-mc={grouping === "status" ? "issue-group-header" : undefined}
              data-status={grouping === "status" ? lane.key : undefined}
              className="mb-2 flex items-center gap-2 px-1.5"
            >
              {lane.icon}
              <span className="truncate text-body font-medium">{lane.label}</span>
              <span className="shrink-0 rounded-full bg-background px-1.5 py-0.5 text-micro font-medium tabular-nums text-muted-foreground">
                {lane.tickets.length}
              </span>
            </header>
            <div className="flex gap-2 overflow-x-auto p-1">
              {lane.tickets.length === 0 ? (
                <p className="px-2 py-5 text-caption text-muted-foreground">
                  {t(($) => $.board.empty_column)}
                </p>
              ) : (
                lane.tickets.map((ticket) => (
                  <div
                    key={ticket.id}
                    style={{ width: BOARD_CARD_WIDTH }}
                    className="shrink-0"
                  >
                    <TicketBoardCard
                      ticket={ticket}
                      onArchive={onArchive}
                      onUnarchive={onUnarchive}
                      showLinkedIssues={showLinkedIssues}
                      cardProperties={cardProperties}
                    />
                  </div>
                ))
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
