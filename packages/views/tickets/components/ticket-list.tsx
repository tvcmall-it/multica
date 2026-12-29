"use client";

import { useState, type ReactNode } from "react";
import { Archive, ArchiveRestore, CalendarDays, ChevronRight, CircleAlert, ListChecks, Star } from "@multica/ui/icons";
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

const LIST_STATUSES: TicketStatus[] = TICKET_STATUS_ORDER;

export function TicketListView({
  tickets,
  emptyLabel,
  showStatusGroups = true,
  onArchive,
  onUnarchive,
  hiddenStatuses = [],
  showLinkedIssues = true,
  cardProperties = DEFAULT_CARD_PROPERTIES,
}: {
  tickets: Ticket[];
  emptyLabel?: string;
  showStatusGroups?: boolean;
  onArchive?: (ticketId: string) => void;
  onUnarchive?: (ticketId: string) => void;
  hiddenStatuses?: TicketStatus[];
  showLinkedIssues?: boolean;
  cardProperties?: TicketCardProperties;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const [collapsed, setCollapsed] = useState<Set<TicketStatus>>(new Set());
  const statuses = showStatusGroups
    ? LIST_STATUSES.filter(
        (status) =>
          !hiddenStatuses.includes(status) &&
          tickets.some((ticket) => ticket.status === status),
      )
    : LIST_STATUSES.filter((status) => !hiddenStatuses.includes(status));

  if (tickets.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-16 text-center">
        <p className="text-body text-muted-foreground">
          {emptyLabel ?? t(($) => $.workbench.empty)}
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto px-2 pb-6">
      <div className="space-y-1">
        {statuses.map((status) => {
          const groupTickets = tickets.filter((ticket) => ticket.status === status);
          if (groupTickets.length === 0) return null;
          const expanded = !collapsed.has(status);
          return (
            <section key={status} aria-label={labels.status[status]}>
              <button
                type="button"
                data-slot="issue-group-header"
                data-mc="issue-group-header"
                data-status={status}
                onClick={() => {
                  setCollapsed((current) => {
                    const next = new Set(current);
                    if (next.has(status)) next.delete(status);
                    else next.add(status);
                    return next;
                  });
                }}
                aria-expanded={expanded}
                className="flex h-9 w-full items-center gap-2 rounded-md px-3 text-left transition-colors hover:bg-surface-hover/60"
              >
                <ChevronRight
                  className={cn(
                    "size-3.5 shrink-0 text-faint-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none",
                    expanded && "rotate-90",
                  )}
                />
                <TicketStatusIcon status={status} className="size-4" />
                <span className="text-body font-medium text-foreground">
                  {labels.status[status]}
                </span>
                <span className="text-caption tabular-nums text-muted-foreground">
                  {groupTickets.length}
                </span>
              </button>
              {expanded && (
                <div className="mt-0.5 overflow-hidden rounded-lg border border-border bg-surface">
                  {groupTickets.map((ticket, index) => (
                    <TicketRow
                      key={ticket.id}
                      ticket={ticket}
                      parity={index % 2 === 0 ? "even" : "odd"}
                      showLinkedIssues={showLinkedIssues}
                      cardProperties={cardProperties}
                      onArchive={onArchive}
                      onUnarchive={onUnarchive}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function TicketRow({
  ticket,
  trailing,
  showProject = true,
  showStatus = true,
  href,
  hrefQuery,
  className,
  parity,
  showLinkedIssues = true,
  cardProperties = DEFAULT_CARD_PROPERTIES,
  onArchive,
  onUnarchive,
}: {
  ticket: Ticket;
  trailing?: ReactNode;
  showProject?: boolean;
  showStatus?: boolean;
  href?: string;
  hrefQuery?: string;
  className?: string;
  parity?: "even" | "odd";
  showLinkedIssues?: boolean;
  cardProperties?: TicketCardProperties;
  onArchive?: (ticketId: string) => void;
  onUnarchive?: (ticketId: string) => void;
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

  return (
    <div
      data-slot="issue-list-row"
      data-mc="issue-row"
      data-status={ticket.status}
      data-priority={ticketPriorityToken(ticket.priority)}
      data-assignee-type={ticketAssigneeType(ticket.assignee)}
      data-parity={parity}
      data-selected="false"
      className={cn(
        "group/row relative isolate flex h-[var(--issue-row-height)] items-center gap-2 border-b border-border px-[var(--issue-row-padding-x,1rem)] text-body transition-[background-color,color,opacity] duration-150 ease-ui-out last:border-b-0 hover:bg-issue-row-hover motion-reduce:transition-none",
        className,
      )}
    >
      {cardProperties.priority && (
        <div className="flex w-[22px] shrink-0 items-center justify-center">
          <PriorityIcon priority={ticket.priority} />
        </div>
      )}
      <span className="min-w-[9ch] shrink-0 whitespace-nowrap text-caption tabular-nums text-issue-row-identifier">
        {ticket.ticketNumber}
      </span>
      {showStatus && (
        <span className="flex w-[22px] shrink-0 items-center justify-center">
          <TicketStatusIcon status={ticket.status} />
        </span>
      )}
      <AppLink
        href={href ?? `${paths.ticketDetail(ticket.id)}${hrefQuery ?? ""}`}
        className="flex min-w-0 flex-1 items-center gap-1.5 outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:outline-ring"
      >
        <span className="truncate">{ticket.title}</span>
        {cardProperties.description && ticket.description && (
          <span className="hidden max-w-64 shrink-0 truncate text-caption text-muted-foreground 2xl:inline">
            {ticket.description}
          </span>
        )}
        {cardProperties.source && (
          <span className="hidden shrink-0 rounded-full bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground md:inline-flex">
            {labels.source[ticket.source]}
          </span>
        )}
        {cardProperties.type && (
          <span className="hidden shrink-0 rounded-full bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground lg:inline-flex">
            {labels.type[ticket.type]}
          </span>
        )}
        {hasFailedIssue ? (
          <CircleAlert className="size-3.5 shrink-0 text-destructive" aria-hidden />
        ) : null}
        {cardProperties.core && ticket.isCore && (
          <span className="hidden shrink-0 items-center gap-0.5 rounded-full bg-brand/10 px-1.5 py-0.5 text-micro text-brand md:inline-flex">
            <Star className="size-3" />
            {t(($) => $.detail.core_requirement)}
          </span>
        )}
        {cardProperties.version && version && (
          <span className="hidden shrink-0 rounded-full bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground lg:inline-flex">
            {version.versionNumber}
          </span>
        )}
        {showLinkedIssues && cardProperties.linkedIssues && progress.total > 0 && (
          <span className="hidden shrink-0 items-center gap-1 rounded-full bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground tabular-nums sm:inline-flex">
            <ListChecks className="size-3" />
            {progress.done}/{progress.total}
          </span>
        )}
      </AppLink>

      <div className="relative z-10 flex shrink-0 items-center gap-2">
        {showProject && cardProperties.project && (
          <span className="hidden w-[104px] shrink-0 truncate text-caption text-muted-foreground lg:block">
            {project ? project.name : t(($) => $.common.no_project)}
          </span>
        )}
        {cardProperties.expectedLaunch && (
          <span
            className={cn(
              "hidden w-[88px] shrink-0 items-center gap-1 text-caption tabular-nums xl:flex",
              overdue ? "text-destructive" : "text-muted-foreground",
            )}
          >
            <CalendarDays className="size-3 shrink-0" />
            <span className="truncate">
              {ticket.expectedLaunchedAt
                ? ticket.expectedLaunchedAt.slice(5)
                : t(($) => $.detail.no_expected_launch_time)}
            </span>
          </span>
        )}
        {cardProperties.assignee && (
          <span className="flex w-[104px] shrink-0 items-center gap-1.5">
            <InitialAvatar name={ticket.assignee} className="size-5 text-micro" />
            <span className="truncate text-caption text-muted-foreground">
              {ticket.assignee}
            </span>
          </span>
        )}
        {ticket.archivedAt && (
          <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">
            {t(($) => $.detail.archived_label)}
          </span>
        )}
        {(ticket.archivedAt ? onUnarchive : onArchive) && (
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
              if (ticket.archivedAt) onUnarchive?.(ticket.id);
              else onArchive?.(ticket.id);
            }}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
          >
            {ticket.archivedAt ? (
              <ArchiveRestore className="size-3.5" />
            ) : (
              <Archive className="size-3.5" />
            )}
          </button>
        )}
        {trailing ? <span className="flex shrink-0 items-center gap-1">{trailing}</span> : null}
      </div>
      <span className="sr-only">{labels.status[ticket.status]}</span>
    </div>
  );
}
