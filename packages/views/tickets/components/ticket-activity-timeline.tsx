"use client";

import type { ReactNode } from "react";
import { CalendarDays, ChevronRight } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@multica/ui/components/ui/tooltip";
import { useLocale, useT, useTimeAgo } from "../../i18n";
import { PanelDisclosure } from "../../layout/panel-nav";
import {
  InitialAvatar,
  IssueStatusIcon,
  PriorityIcon,
  TicketStatusIcon,
  useTicketLabels,
} from "../labels";
import { normalizeTicketTime } from "../time";
import {
  resolveTicketActivityGroupDisplay,
  summarizeTicketActivityGroup,
} from "../timeline-groups";
import type { TicketActivity, TicketPriority, TicketStatus } from "../types";

const MAX_SUMMARY_ACTORS = 3;

function isTicketStatus(value: string): value is TicketStatus {
  switch (value) {
    case "pending":
    case "accepted":
    case "scheduled":
    case "in_progress":
    case "launched":
    case "deferred":
      return true;
    default:
      return false;
  }
}

export function TicketActivityRow({
  activity,
  ticketPriority,
}: {
  activity: TicketActivity;
  ticketPriority: TicketPriority;
}) {
  const { t } = useT("tickets");
  const locale = useLocale();
  const timeAgo = useTimeAgo();
  const labels = useTicketLabels();
  const meta = activity.meta ?? {};
  const fields = Array.isArray(meta.fields) ? (meta.fields as string[]) : [];
  const statusTo = typeof meta.to === "string" ? meta.to : "";

  const activityText = (() => {
    switch (activity.action) {
      case "created_ticket":
        return t(($) => $.activity.created_ticket);
      case "submitted":
        return t(($) => $.activity.submitted);
      case "triaged":
        return t(($) => $.activity.triaged);
      case "accepted":
        return t(($) => $.activity.accepted);
      case "rejected":
        return t(($) => $.activity.rejected);
      case "needs_info":
        return t(($) => $.activity.needs_info);
      case "mark_duplicate":
        return t(($) => $.activity.mark_duplicate);
      case "planned":
        return t(($) => $.activity.planned);
      case "scheduled":
        return t(($) => $.activity.scheduled);
      case "issue_created":
        return t(($) => $.activity.issue_created);
      case "issue_linked":
        return t(($) => $.activity.issue_linked);
      case "issue_done":
        return t(($) => $.activity.issue_done);
      case "status_changed":
        return t(($) => $.activity.status_changed);
      case "version_released":
        return t(($) => $.activity.version_released);
      case "accepted_by_reporter":
        return t(($) => $.activity.accepted_by_reporter);
      case "requirement_created":
        return t(($) => $.activity.requirement_created);
      case "requirement_removed":
        return t(($) => $.activity.requirement_removed);
      case "online_fix_created":
        return t(($) => $.activity.online_fix_created);
      case "comment":
        return t(($) => $.activity.comment);
      default:
        return t(($) => $.activity.field_changed);
    }
  })();

  const detail =
    activity.action === "status_changed" && !activity.detail && isTicketStatus(statusTo)
      ? labels.status[statusTo]
      : (activity.detail ?? "");

  let lead: ReactNode;
  if (activity.action === "status_changed" && isTicketStatus(statusTo)) {
    lead = <TicketStatusIcon status={statusTo} className="size-4" />;
  } else if (
    activity.action === "field_changed" &&
    (fields.includes("due_date") || /^\d{4}-\d{2}-\d{2}$/.test(activity.detail ?? ""))
  ) {
    lead = <CalendarDays className="size-4 text-muted-foreground" />;
  } else if (activity.action === "field_changed" && fields.includes("priority")) {
    lead = <PriorityIcon priority={ticketPriority} className="size-4" />;
  } else if (activity.action === "issue_done") {
    lead = <IssueStatusIcon status="done" className="size-4" />;
  } else {
    lead = <InitialAvatar name={activity.actor} size="sm" />;
  }

  const normalizedAt = normalizeTicketTime(activity.at);
  return (
    <div className="text-label text-muted-foreground">
      <div className="flex items-center">
        <div className="relative z-10 mr-2 flex w-4 shrink-0 justify-center bg-background">
          {lead}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <span className="shrink-0 font-medium text-foreground">
            {activity.actor}
          </span>
          <span className="truncate">
            {activityText}
            {detail && (
              <>
                {" "}
                <span className="text-foreground">{detail}</span>
              </>
            )}
          </span>
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="ml-auto shrink-0 cursor-default text-caption tabular-nums">
                  {timeAgo(normalizedAt)}
                </span>
              }
            />
            <TooltipContent side="top">
              {new Date(normalizedAt).toLocaleString(locale)}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}

function SummaryActorStack({ actors }: { actors: readonly string[] }) {
  if (actors.length === 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center -space-x-1">
      {actors.slice(0, MAX_SUMMARY_ACTORS).map((actor) => (
        <span
          key={actor}
          className="inline-flex rounded-full ring-[1.5px] ring-background"
        >
          <InitialAvatar name={actor} size="xs" />
        </span>
      ))}
    </span>
  );
}

/**
 * Ticket adaptation of Issues' ProcessActivityBlock. Consecutive activity rows
 * fold behind a summary header ("N activities · time range") with the same
 * trailing-window and manual expand/collapse rules.
 */
export function TicketActivityGroup({
  activities,
  isTrailing,
  preserveExpanded = false,
  ticketPriority,
  manuallyExpanded,
  manuallyCollapsed,
  showOlder,
  onToggle,
  onToggleShowOlder,
}: {
  activities: readonly TicketActivity[];
  isTrailing: boolean;
  preserveExpanded?: boolean;
  ticketPriority: TicketPriority;
  manuallyExpanded: boolean;
  manuallyCollapsed: boolean;
  showOlder: boolean;
  onToggle: (currentlyExpanded: boolean) => void;
  onToggleShowOlder: () => void;
}) {
  const { t } = useT("tickets");
  const timeAgo = useTimeAgo();
  const labels = useTicketLabels();
  const display = resolveTicketActivityGroupDisplay({
    activities,
    isTrailing,
    preserveExpanded,
    manuallyExpanded,
    manuallyCollapsed,
    showOlder,
  });
  const summary = summarizeTicketActivityGroup(activities);

  const from = summary.firstAt ? timeAgo(normalizeTicketTime(summary.firstAt)) : "";
  const to = summary.lastAt ? timeAgo(normalizeTicketTime(summary.lastAt)) : "";
  const timeSpan = from && to ? (from === to ? from : `${from} – ${to}`) : "";

  const statusLabel =
    summary.statusTo && isTicketStatus(summary.statusTo)
      ? labels.status[summary.statusTo]
      : null;

  const parts: ReactNode[] = [];
  if (statusLabel) {
    parts.push(
      <span key="status">
        {t(($) => $.activity.summary_status_to, { status: statusLabel })}
      </span>,
    );
  }
  parts.push(
    <span key="count">
      {t(($) => $.activity.activity_count, { count: summary.count })}
    </span>,
  );
  const summaryLabel = parts.map((part, index) => (
    <span key={index}>
      {index > 0 && " · "}
      {part}
    </span>
  ));

  const showSpine = display.visibleActivities.length >= 2;
  const indentList = display.showHeader;

  const eventBody = (
    <>
      {display.hiddenOlderCount > 0 && (
        <button
          type="button"
          onClick={onToggleShowOlder}
          className="-mx-2 flex w-fit max-w-[calc(100%+1rem)] items-center gap-1.5 rounded-md px-2 py-0.5 text-label text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight className="h-3 w-3 shrink-0 text-faint-foreground" />
          <span>
            {t(($) => $.activity.show_more_activities, {
              count: display.hiddenOlderCount,
            })}
          </span>
        </button>
      )}

      {display.visibleActivities.length > 0 && (
        <div
          className={cn(
            "relative flex flex-col gap-2.5",
            indentList && "ml-4",
            showSpine &&
              "before:pointer-events-none before:absolute before:left-[7.5px] before:top-2.5 before:bottom-2.5 before:w-px before:bg-surface-border",
          )}
        >
          {display.visibleActivities.map((activity) => (
            <TicketActivityRow
              key={activity.id}
              activity={activity}
              ticketPriority={ticketPriority}
            />
          ))}
        </div>
      )}
    </>
  );

  return (
    <div
      className={cn(
        !display.showHeader && display.expanded && "flex flex-col gap-2.5",
      )}
      data-ticket-process-group
    >
      {display.showHeader && (
        <button
          type="button"
          aria-expanded={display.expanded}
          onClick={() => onToggle(display.expanded)}
          className="-mx-2 flex w-[calc(100%+1rem)] min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-label text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight
            className={cn(
              "h-3 w-3 shrink-0 text-faint-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none",
              display.expanded && "rotate-90",
            )}
          />
          <SummaryActorStack actors={summary.actors} />
          <span className="min-w-0 flex-1 truncate">{summaryLabel}</span>
          {timeSpan && (
            <span className="shrink-0 whitespace-nowrap text-caption tabular-nums text-muted-foreground">
              {timeSpan}
            </span>
          )}
        </button>
      )}

      {display.showHeader ? (
        <PanelDisclosure open={display.expanded}>
          <div className="flex flex-col gap-2 pt-2">{eventBody}</div>
        </PanelDisclosure>
      ) : (
        display.expanded && eventBody
      )}
    </div>
  );
}
