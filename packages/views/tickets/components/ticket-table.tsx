"use client";

import { useMemo } from "react";
import {
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import { DataTable } from "@multica/ui/components/ui/data-table";
import { TableCell, TableRow } from "@multica/ui/components/ui/table";
import {
  CalendarDays,
  Layers,
  ListChecks,
  Star,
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
import { findPlan, listTicketIssues, MOCK_TODAY } from "../mock-data";
import { getIssueProgress, isTicketOverdue } from "../progress";
import type { Ticket, TicketStatus } from "../types";
import {
  DEFAULT_CARD_PROPERTIES,
  TICKET_SOURCE_ORDER,
  TICKET_STATUS_ORDER,
  ticketAssigneeType,
  ticketPriorityToken,
  type TicketCardProperties,
  type TicketTableGrouping,
} from "./view-config";
import { TicketSourceIcon, TicketTypeIcon } from "./ticket-icons";

type TicketTableRow =
  | { kind: "ticket"; key: string; ticket: Ticket }
  | { kind: "group"; key: string; label: string; count: number };

const getRowId = (row: TicketTableRow) => row.key;
const EMPTY_HIDDEN_STATUSES: TicketStatus[] = [];

interface TicketTableMeta {
  hiddenStatuses: TicketStatus[];
  showLinkedIssues: boolean;
  cardProperties: TicketCardProperties;
}

// Table rows mirror Multica's Issues table: the first column owns the
// identifier + title pair and grows into the available width, while secondary
// properties keep fixed comfortable widths instead of squeezing the title.
export function TicketTableView({
  tickets,
  grouping = "none",
  hiddenStatuses = EMPTY_HIDDEN_STATUSES,
  showLinkedIssues = true,
  cardProperties = DEFAULT_CARD_PROPERTIES,
}: {
  tickets: Ticket[];
  grouping?: TicketTableGrouping;
  hiddenStatuses?: TicketStatus[];
  showLinkedIssues?: boolean;
  cardProperties?: TicketCardProperties;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const visible = useMemo(
    () => tickets.filter((ticket) => !hiddenStatuses.includes(ticket.status)),
    [hiddenStatuses, tickets],
  );

  const rows = useMemo<TicketTableRow[]>(() => {
    let groups: { key: string; label: string | null; tickets: Ticket[] }[];
    if (grouping === "status") {
      groups = TICKET_STATUS_ORDER.map((status) => ({
        key: status,
        label: labels.status[status],
        tickets: visible.filter((ticket) => ticket.status === status),
      })).filter((group) => group.tickets.length > 0);
    } else if (grouping === "source") {
      groups = TICKET_SOURCE_ORDER.map((source) => ({
        key: source,
        label: labels.source[source],
        tickets: visible.filter((ticket) => ticket.source === source),
      })).filter((group) => group.tickets.length > 0);
    } else {
      groups = [{ key: "all", label: null, tickets: visible }];
    }

    const next: TicketTableRow[] = [];
    for (const group of groups) {
      if (group.label) {
        next.push({
          kind: "group",
          key: `group-${group.key}`,
          label: group.label,
          count: group.tickets.length,
        });
      }
      for (const ticket of group.tickets) {
        next.push({ kind: "ticket", key: ticket.id, ticket });
      }
    }
    return next;
  }, [grouping, labels.source, labels.status, visible]);

  const columns = useMemo<ColumnDef<TicketTableRow>[]>(
    () => [
      {
        id: "title",
        size: 253,
        minSize: 200,
        maxSize: 480,
        meta: { grow: true },
        header: () => t(($) => $.table.ticket),
        cell: ({ row, table }) => {
          if (row.original.kind !== "ticket") return null;
          return (
            <TicketTitleCell
              ticket={row.original.ticket}
              meta={table.options.meta as TicketTableMeta}
            />
          );
        },
      },
      {
        id: "planning",
        size: 160,
        minSize: 120,
        maxSize: 240,
        header: () => t(($) => $.table.planning),
        cell: ({ row }) => {
          if (row.original.kind !== "ticket") return null;
          const plans = row.original.ticket.planIds
            .map((planId) => findPlan(planId))
            .filter((plan): plan is NonNullable<typeof plan> => Boolean(plan));
          if (plans.length === 0) {
            return (
              <span className="inline-flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
                <Layers className="size-3.5 shrink-0" />
                <span className="truncate">{t(($) => $.detail.no_plan)}</span>
              </span>
            );
          }
          const label = plans.map((plan) => plan.name).join("、");
          return (
            <span
              className="inline-flex min-w-0 items-center gap-1.5 text-caption text-foreground"
              title={label}
            >
              <Layers className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{label}</span>
            </span>
          );
        },
      },
      {
        id: "status",
        size: 140,
        minSize: 110,
        maxSize: 220,
        header: () => t(($) => $.table.status),
        cell: ({ row }) => {
          if (row.original.kind !== "ticket") return null;
          const status = row.original.ticket.status;
          return (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-caption text-foreground">
              <TicketStatusIcon status={status} />
              <span className="truncate">{labels.status[status]}</span>
            </span>
          );
        },
      },
      {
        id: "priority",
        size: 120,
        minSize: 96,
        maxSize: 180,
        header: () => t(($) => $.table.priority),
        cell: ({ row }) => {
          if (row.original.kind !== "ticket") return null;
          const priority = row.original.ticket.priority;
          return (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-caption text-foreground">
              <PriorityIcon priority={priority} />
              <span className="truncate">{labels.priority[priority]}</span>
            </span>
          );
        },
      },
      {
        id: "reporter",
        size: 120,
        minSize: 96,
        maxSize: 180,
        header: () => t(($) => $.table.reporter),
        cell: ({ row }) => {
          if (row.original.kind !== "ticket") return null;
          const reporter = row.original.ticket.reporterName;
          return (
            <span className="flex min-w-0 items-center gap-1.5">
              <InitialAvatar name={reporter} className="size-5 shrink-0 text-micro" />
              <span className="truncate text-caption text-foreground">{reporter}</span>
            </span>
          );
        },
      },
      {
        id: "assignee",
        size: 170,
        minSize: 130,
        maxSize: 260,
        header: () => t(($) => $.table.assignee),
        cell: ({ row }) => {
          if (row.original.kind !== "ticket") return null;
          const assignee = row.original.ticket.assignee;
          return (
            <span className="flex min-w-0 items-center gap-1.5">
              <InitialAvatar name={assignee} className="size-5 shrink-0 text-micro" />
              <span className="truncate text-caption text-foreground">{assignee}</span>
            </span>
          );
        },
      },
      {
        id: "expected_launch",
        size: 140,
        minSize: 120,
        maxSize: 200,
        header: () => t(($) => $.table.expected_launch),
        cell: ({ row }) => {
          if (row.original.kind !== "ticket") return null;
          const ticket = row.original.ticket;
          const overdue = isTicketOverdue(ticket, MOCK_TODAY);
          return (
            <span
              className={cn(
                "inline-flex min-w-0 items-center gap-1.5 text-caption tabular-nums",
                overdue ? "text-destructive" : "text-muted-foreground",
              )}
            >
              <CalendarDays className="size-3.5 shrink-0" />
              <span className="truncate">
                {ticket.expectedLaunchedAt ||
                  t(($) => $.detail.no_expected_launch_time)}
              </span>
            </span>
          );
        },
      },
      {
        id: "type_source",
        size: 200,
        minSize: 160,
        maxSize: 280,
        header: () => t(($) => $.table.type_source),
        cell: ({ row }) => {
          if (row.original.kind !== "ticket") return null;
          const ticket = row.original.ticket;
          return (
            <div
              data-mc="ticket-type-source"
              title={`${labels.type[ticket.type]} / ${labels.source[ticket.source]}`}
              className="flex min-w-0 items-center gap-2 overflow-hidden text-caption"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
                <TicketTypeIcon type={ticket.type} />
                <span className="truncate">{labels.type[ticket.type]}</span>
              </span>
              <span
                aria-hidden="true"
                className="h-3 w-px shrink-0 bg-border"
              />
              <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                <TicketSourceIcon source={ticket.source} />
                <span className="truncate">{labels.source[ticket.source]}</span>
              </span>
            </div>
          );
        },
      },
    ],
    [labels.priority, labels.source, labels.status, labels.type, t],
  );

  const tableMeta = useMemo<TicketTableMeta>(
    () => ({ hiddenStatuses, showLinkedIssues, cardProperties }),
    [cardProperties, hiddenStatuses, showLinkedIssues],
  );

  const parityByTicket = useMemo(() => {
    const next = new Map<string, "even" | "odd">();
    const offsets = new Map<TicketStatus, number>();
    for (const row of rows) {
      if (row.kind !== "ticket") continue;
      const offset = offsets.get(row.ticket.status) ?? 0;
      next.set(row.ticket.id, offset % 2 === 0 ? "even" : "odd");
      offsets.set(row.ticket.status, offset + 1);
    }
    return next;
  }, [rows]);

  const table = useReactTable({
    data: rows,
    columns,
    getRowId: getRowId,
    getCoreRowModel: getCoreRowModel(),
    // Keep TanStack's auto pagination reset from treating each render's row
    // array as new data; the memoized rows/columns above make this stable.
    enableSortingRemoval: false,
    meta: tableMeta,
  });

  if (visible.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-16 text-body text-muted-foreground">
        {t(($) => $.workbench.empty)}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col px-2 pb-6">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface">
        <DataTable
          table={table}
          emptyMessage={t(($) => $.workbench.empty)}
          className="min-h-0 flex-1"
          getRowProps={(row) => {
            if (row.original.kind !== "ticket") return undefined;
            const ticket = row.original.ticket;
            return {
              "data-mc": "issue-row",
              "data-status": ticket.status,
              "data-priority": ticketPriorityToken(ticket.priority),
              "data-assignee-type": ticketAssigneeType(ticket.assignee),
              "data-parity": parityByTicket.get(ticket.id),
              "data-selected": "false",
              className: "hover:bg-issue-row-hover",
            };
          }}
          renderRow={(row) => {
            if (row.original.kind !== "group") return null;
            return (
              <TableRow
                data-slot="issue-group-header"
                data-mc="issue-group-header"
                data-status={
                  grouping === "status" ? row.original.key.slice("group-".length) : undefined
                }
                className="bg-muted/40 hover:bg-muted/40"
              >
                <TableCell
                  colSpan={table.getVisibleLeafColumns().length}
                  className="h-9 px-4 py-1.5"
                >
                  <span className="sticky left-4 inline-flex items-center gap-2 text-caption font-medium">
                    {row.original.label}
                    <span className="font-normal tabular-nums text-muted-foreground">
                      {row.original.count}
                    </span>
                  </span>
                </TableCell>
              </TableRow>
            );
          }}
        />
      </div>
    </div>
  );
}

function TicketTitleCell({
  ticket,
  meta: tableMeta,
}: {
  ticket: Ticket;
  meta: TicketTableMeta;
}) {
  const progress = getIssueProgress({ linkedIssues: listTicketIssues(ticket.id) });
  return (
    <div className="flex min-w-0 items-center gap-2">
      <AppLink
        href={paths.ticketDetail(ticket.id)}
        className="min-w-[6.5ch] shrink-0 whitespace-nowrap text-caption tabular-nums text-muted-foreground hover:text-foreground"
      >
        {ticket.ticketNumber}
      </AppLink>
      <AppLink
        href={paths.ticketDetail(ticket.id)}
        className="min-w-0 flex-1 truncate font-medium text-foreground hover:text-brand"
      >
        {ticket.title}
      </AppLink>
      {tableMeta.cardProperties.core && ticket.isCore && (
        <Star className="size-3 shrink-0 text-brand" />
      )}
      {tableMeta.showLinkedIssues &&
        tableMeta.cardProperties.linkedIssues &&
        progress.total > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1 text-micro text-muted-foreground tabular-nums">
            <ListChecks className="size-3" />
            {progress.done}/{progress.total}
          </span>
        )}
    </div>
  );
}
