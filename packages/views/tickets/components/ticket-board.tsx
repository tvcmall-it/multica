"use client";

import { useState, type DragEvent, type ReactNode } from "react";
import { Button } from "@multica/ui/components/ui/button";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import {
  Archive,
  ArchiveRestore,
  CalendarDays,
  CircleAlert,
  FolderKanban,
  Layers,
  ListChecks,
  Plus,
  Star,
  Tag,
  UserRound,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ticketPaths as paths } from "../routes";
import { AppLink } from "../../navigation";
import { useT } from "../../i18n";
import {
  InitialAvatar,
  PriorityIcon,
  TicketStatusIcon,
  useTicketLabels,
} from "../labels";
import { findProject, findVersion, listTicketIssues, MOCK_TODAY } from "../mock-data";
import { getIssueProgress, isTicketOverdue } from "../progress";
import type { Ticket, TicketStatus } from "../types";
import {
  DEFAULT_CARD_PROPERTIES,
  TICKET_STATUS_ORDER,
  ticketAssigneeType,
  ticketPriorityToken,
  type TicketCardProperties,
} from "./view-config";

const BOARD_COL_WIDTH = 280;
export const BOARD_CARD_WIDTH = BOARD_COL_WIDTH - 16 - 8;

export function TicketBoardView({
  tickets,
  onCreate,
  onMoveTicket,
  onArchive,
  onUnarchive,
  hiddenStatuses = [],
  showLinkedIssues = true,
  cardProperties = DEFAULT_CARD_PROPERTIES,
}: {
  tickets: Ticket[];
  onCreate?: (defaults: { status: TicketStatus }) => void;
  onMoveTicket: (ticketId: string, status: TicketStatus) => void;
  onArchive?: (ticketId: string) => void;
  onUnarchive?: (ticketId: string) => void;
  hiddenStatuses?: TicketStatus[];
  showLinkedIssues?: boolean;
  cardProperties?: TicketCardProperties;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overStatus, setOverStatus] = useState<TicketStatus | null>(null);

  const handleDrop = (event: DragEvent<HTMLDivElement>, status: TicketStatus) => {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/plain") || draggingId;
    setDraggingId(null);
    setOverStatus(null);
    if (id) onMoveTicket(id, status);
  };

  return (
    <div
      data-board-scroller=""
      className="flex min-h-0 flex-1 gap-4 overflow-x-auto p-2"
    >
      {TICKET_STATUS_ORDER.filter((status) => !hiddenStatuses.includes(status)).map(
        (status) => {
          const columnTickets = tickets.filter((ticket) => ticket.status === status);
          const isOver = overStatus === status;
          return (
            <div
              key={status}
              data-mc="board-column"
              data-status={status}
              style={{ width: BOARD_COL_WIDTH }}
              className={cn(
                "group/column relative flex shrink-0 flex-col rounded-board-column bg-board-column p-2 transition-shadow duration-150 motion-reduce:transition-none",
                isOver && "ring-2 ring-brand/30",
              )}
              onDragOver={(event) => {
                event.preventDefault();
                if (overStatus !== status) setOverStatus(status);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setOverStatus((current) => (current === status ? null : current));
                }
              }}
              onDrop={(event) => handleDrop(event, status)}
            >
              <div className="mb-2 flex items-center justify-between gap-2 px-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  <TicketStatusIcon status={status} />
                  <span className="truncate text-body font-medium">
                    {labels.status[status]}
                  </span>
                  <span className="shrink-0 rounded-full bg-background px-1.5 py-0.5 text-micro font-medium tabular-nums text-muted-foreground">
                    {columnTickets.length}
                  </span>
                </div>
                {onCreate && (
                  <TooltipHint label={t(($) => $.board.add_ticket_tooltip)}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground"
                      aria-label={t(($) => $.board.add_ticket_tooltip)}
                      onClick={() => onCreate({ status })}
                    >
                      <Plus className="size-3.5" />
                    </Button>
                  </TooltipHint>
                )}
              </div>
              <div className="relative min-h-[200px] flex-1 rounded-lg">
                <div
                  className={cn(
                    "absolute inset-0 overflow-y-auto rounded-lg p-1 transition-colors",
                    isOver ? "bg-accent/60" : "",
                  )}
                >
                  {columnTickets.length === 0 ? (
                    <p className="py-8 text-center text-caption text-muted-foreground">
                      {t(($) => $.board.empty_column)}
                    </p>
                  ) : (
                    columnTickets.map((ticket, index) => (
                      <div
                        key={ticket.id}
                        className={index === 0 ? undefined : "pt-[var(--space-xs,0.5rem)]"}
                      >
                        <TicketBoardCard
                          ticket={ticket}
                          dragging={draggingId === ticket.id}
                          showLinkedIssues={showLinkedIssues}
                          cardProperties={cardProperties}
                          onArchive={onArchive}
                          onUnarchive={onUnarchive}
                          onDragStart={(event) => {
                            setDraggingId(ticket.id);
                            event.dataTransfer.setData("text/plain", ticket.id);
                            event.dataTransfer.effectAllowed = "move";
                          }}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setOverStatus(null);
                          }}
                        />
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          );
        },
      )}
    </div>
  );
}

export function TicketBoardCard({
  ticket,
  dragging = false,
  onDragStart,
  onDragEnd,
  onArchive,
  onUnarchive,
  showLinkedIssues = true,
  cardProperties = DEFAULT_CARD_PROPERTIES,
}: {
  ticket: Ticket;
  dragging?: boolean;
  onDragStart?: (event: DragEvent<HTMLAnchorElement>) => void;
  onDragEnd?: () => void;
  onArchive?: (ticketId: string) => void;
  onUnarchive?: (ticketId: string) => void;
  showLinkedIssues?: boolean;
  cardProperties?: TicketCardProperties;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const project = findProject(ticket.projectId);
  const version = findVersion(ticket.versionId);
  const ticketIssues = listTicketIssues(ticket.id);
  const progress = getIssueProgress({ linkedIssues: ticketIssues });
  const overdue = isTicketOverdue(ticket, MOCK_TODAY);
  const hasFailedIssue = ticketIssues.some(
    (issue) => issue.run?.status === "failed" || issue.syncStatus === "failed",
  );
  const showProgress = showLinkedIssues && cardProperties.linkedIssues && progress.total > 0;
  const hasChips = Boolean(
    (cardProperties.project && project) ||
      cardProperties.source ||
      cardProperties.type ||
      (cardProperties.version && version) ||
      (cardProperties.core && ticket.isCore),
  );

  const archiveAction = ticket.archivedAt ? onUnarchive : onArchive;
  return (
    <div className="group/card-wrap relative">
    <AppLink
      href={paths.ticketDetail(ticket.id)}
      data-mc="board-card"
      data-status={ticket.status}
      data-priority={ticketPriorityToken(ticket.priority)}
      data-assignee-type={ticketAssigneeType(ticket.assignee)}
      draggable={Boolean(onDragStart)}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn(
        "group/card block rounded-board-card border-[0.5px] border-board-card-border bg-board-card py-[var(--board-card-padding-y,var(--space-sm,0.75rem))] px-[var(--board-card-padding-x,0.625rem)] shadow-board-card transition-colors outline-none hover:border-foreground/15 hover:bg-board-card-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring",
        dragging && "opacity-30",
        ticket.archivedAt && "opacity-75",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {cardProperties.priority && <PriorityIcon priority={ticket.priority} />}
          <span className="truncate text-caption tabular-nums text-muted-foreground">
            {ticket.ticketNumber}
          </span>
          {ticket.archivedAt && (
            <span className="truncate rounded-full bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">
              {t(($) => $.detail.archived_label)}
            </span>
          )}
          {hasFailedIssue && (
            <TooltipHint label={t(($) => $.board.execution_risk)}>
              <CircleAlert className="size-3.5 shrink-0 text-destructive" />
            </TooltipHint>
          )}
        </div>
        {showProgress && (
          <span className="inline-flex shrink-0 items-center gap-1 text-micro text-muted-foreground tabular-nums">
            <ListChecks className="size-3" />
            {progress.done}/{progress.total}
          </span>
        )}
      </div>

      <p className="mt-1 line-clamp-2 text-body leading-snug font-medium cjk:leading-normal">
        {ticket.title}
      </p>

      {cardProperties.description && ticket.description && (
        <p className="mt-1 line-clamp-1 text-caption text-muted-foreground">
          {ticket.description}
        </p>
      )}

      {hasChips && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {cardProperties.project && project && (
            <CardChip>
              <FolderKanban className="size-3" />
              <span className="truncate">{project.name}</span>
            </CardChip>
          )}
          {cardProperties.source && (
            <CardChip>
              <UserRound className="size-3" />
              <span className="truncate">{labels.source[ticket.source]}</span>
            </CardChip>
          )}
          {cardProperties.type && (
            <CardChip>
              <Tag className="size-3" />
              <span className="truncate">{labels.type[ticket.type]}</span>
            </CardChip>
          )}
          {cardProperties.version && version && (
            <CardChip>
              <Layers className="size-3" />
              <span className="truncate">{version.versionNumber}</span>
            </CardChip>
          )}
          {cardProperties.core && ticket.isCore && (
            <CardChip>
              <Star className="size-3 text-brand" />
              <span className="truncate text-brand">
                {t(($) => $.detail.core_requirement)}
              </span>
            </CardChip>
          )}
        </div>
      )}

      {(cardProperties.assignee || cardProperties.expectedLaunch) && (
        <div className="mt-2 flex items-center justify-between gap-2">
          {cardProperties.assignee ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <InitialAvatar name={ticket.assignee} className="size-5 text-micro" />
              <span className="truncate text-caption text-foreground">{ticket.assignee}</span>
            </span>
          ) : (
            <span />
          )}
          {cardProperties.expectedLaunch && (
            <span
              className={cn(
                "flex shrink-0 items-center gap-1 text-caption",
                overdue ? "text-destructive" : "text-muted-foreground",
              )}
            >
              <CalendarDays className="size-3" />
              {ticket.expectedLaunchedAt
                ? ticket.expectedLaunchedAt.slice(5)
                : t(($) => $.detail.no_expected_launch_time)}
            </span>
          )}
        </div>
      )}
    </AppLink>
    {archiveAction && (
      <button
        type="button"
        aria-label={
          ticket.archivedAt
            ? t(($) => $.actions.unarchive)
            : t(($) => $.actions.archive)
        }
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          archiveAction(ticket.id);
        }}
        className="absolute top-1.5 right-1.5 z-10 flex size-6 cursor-pointer items-center justify-center rounded-md border border-border bg-surface text-muted-foreground opacity-0 shadow-surface transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/card-wrap:opacity-100"
      >
        {ticket.archivedAt ? (
          <ArchiveRestore className="size-3.5" />
        ) : (
          <Archive className="size-3.5" />
        )}
      </button>
    )}
    </div>
  );
}

function CardChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex max-w-[160px] items-center gap-1 rounded-full bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground">
      {children}
    </span>
  );
}
