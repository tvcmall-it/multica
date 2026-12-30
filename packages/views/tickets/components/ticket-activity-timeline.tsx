"use client";

import type { ReactNode } from "react";
import { CalendarDays, ChevronRight, MessageSquare } from "@multica/ui/icons";
import { formatDateOnly } from "@multica/core/issues/date";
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
import type {
  TicketActivity,
  TicketMessage,
  TicketPriority,
  TicketStatus,
} from "../types";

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

function isTicketPriority(value: string): value is TicketPriority {
  return value === "p0" || value === "p1" || value === "p2" || value === "p3";
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function readValues(meta: Record<string, unknown>): Record<string, unknown> {
  const raw = meta.values;
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function normalizeChangedFields(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || !item) continue;
    // Assignee updates arrive as several columns; the UI treats them as one
    // "assignee" change, matching Issues' activity wording.
    if (item.startsWith("assignee")) result.add("assignee");
    else result.add(item);
  }
  return [...result];
}

function commentActivityPreview(body: string): string {
  const preview = body
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/[#>*_`~-]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return preview.length > 160 ? `${preview.slice(0, 160)}…` : preview;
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
  const fields = normalizeChangedFields(meta.fields);
  const values = readValues(meta);
  const statusTo = readString(meta.to) ?? "";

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
      case "survey_sent":
        return t(($) => $.activity.survey_sent);
      case "survey_submitted":
        return t(($) => $.activity.survey_submitted);
      case "comment":
        return t(($) => $.activity.comment);
      default:
        return t(($) => $.activity.field_changed);
    }
  })();

  let text = activityText;
  let detail =
    activity.action === "status_changed" && !activity.detail && isTicketStatus(statusTo)
      ? labels.status[statusTo]
      : (activity.detail ?? "");
  if (activity.action === "survey_sent") {
    const dingtalkStatus = readString(meta.dingtalk_status);
    const reporterName =
      readString(meta.reporter_name) || readString(meta.reporter_email) || "—";
    if (dingtalkStatus === "sent") {
      detail = t(($) => $.activity.survey_sent_dingtalk, { name: reporterName });
    } else if (dingtalkStatus === "skipped") {
      detail = t(($) => $.activity.survey_dingtalk_skipped);
    } else if (dingtalkStatus === "failed") {
      detail = t(($) => $.activity.survey_dingtalk_failed);
    }
  }
  let leadKind: "due_date" | "priority" | null = null;
  let priorityTarget: TicketPriority | null = null;

  if (activity.action === "field_changed") {
    const field = fields.length === 1 ? fields[0] : "";
    const legacyDueDate =
      !field && /^\d{4}-\d{2}-\d{2}$/.test(activity.detail ?? "")
        ? (activity.detail ?? "")
        : null;

    if (field === "due_date" || legacyDueDate !== null) {
      let rawDue: string | null = legacyDueDate;
      if (field === "due_date") {
        if ("due_date" in values) rawDue = readString(values.due_date) ?? "";
        else if (typeof meta.to === "string") rawDue = meta.to;
        else if (typeof activity.detail === "string") rawDue = activity.detail;
      }
      if (rawDue !== null) {
        leadKind = "due_date";
        detail = "";
        if (!rawDue) {
          text = t(($) => $.activity.due_date_removed);
        } else {
          const formatted =
            formatDateOnly(rawDue, { month: "short", day: "numeric" }, locale) ||
            rawDue;
          text = t(($) => $.activity.due_date_set, { date: formatted });
        }
      }
    } else if (field === "expected_launched_at") {
      const raw = readString(values.expected_launched_at) ?? "";
      leadKind = "due_date";
      text = raw
        ? t(($) => $.activity.expected_launch_set, {
            date: formatDateOnly(raw, { month: "short", day: "numeric" }, locale) || raw,
          })
        : t(($) => $.activity.expected_launch_removed);
      detail = "";
    } else if (field === "archived_at") {
      const raw = readString(values.archived_at) ?? "";
      text = raw
        ? t(($) => $.activity.ticket_archived)
        : t(($) => $.activity.ticket_unarchived);
      detail = "";
    } else if (field === "actual_launched_at") {
      const raw = readString(values.actual_launched_at) ?? "";
      leadKind = "due_date";
      text = raw
        ? t(($) => $.activity.actual_launch_set, {
            date: formatDateOnly(raw, { month: "short", day: "numeric" }, locale) || raw,
          })
        : t(($) => $.activity.actual_launch_removed);
      detail = "";
    } else if (field === "description") {
      text = t(($) => $.activity.description_updated);
      detail = "";
    } else if (field === "title") {
      text = t(($) => $.activity.title_changed);
      detail = "";
    } else if (field === "priority") {
      const raw =
        readString(values.priority) ??
        readString(meta.to) ??
        readString(activity.detail);
      if (raw) {
        leadKind = "priority";
        if (isTicketPriority(raw)) priorityTarget = raw;
        text = t(($) => $.activity.priority_set, {
          priority: isTicketPriority(raw) ? labels.priority[raw] : raw,
        });
        detail = "";
      }
    } else if (field === "assignee") {
      const raw =
        readString(values.assignee) ??
        readString(meta.to) ??
        readString(activity.detail);
      if (raw !== undefined) {
        text =
          raw && raw !== "未分配" && raw !== "待分配"
            ? t(($) => $.activity.assigned_to, { name: raw })
            : t(($) => $.activity.removed_assignee);
        detail = "";
      }
    } else if (field === "agent") {
      const raw =
        readString(values.agent) ??
        readString(meta.to) ??
        readString(activity.detail);
      if (raw !== undefined) {
        text =
          raw && raw !== "未分配" && raw !== "待分配"
            ? t(($) => $.activity.assigned_to, { name: raw })
            : t(($) => $.activity.removed_assignee);
        detail = "";
      }
    } else if (field === "type") {
      const raw =
        readString(values.type) ??
        readString(meta.to) ??
        readString(activity.detail);
      if (raw) {
        text = t(($) => $.activity.type_set, {
          type: labels.type[raw as keyof typeof labels.type] ?? raw,
        });
        detail = "";
      }
    }
  }

  let lead: ReactNode;
  if (activity.action === "status_changed" && isTicketStatus(statusTo)) {
    lead = <TicketStatusIcon status={statusTo} className="size-4" />;
  } else if (leadKind === "due_date") {
    lead = <CalendarDays className="size-4 text-muted-foreground" />;
  } else if (leadKind === "priority") {
    lead = (
      <PriorityIcon priority={priorityTarget ?? ticketPriority} className="size-4" />
    );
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
            {text}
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

/** Activity-filter row for a comment, mirroring Issues' CommentActivityRow. */
export function TicketCommentActivityRow({
  message,
  onJump,
}: {
  message: TicketMessage;
  onJump: (messageId: string) => void;
}) {
  const { t } = useT("tickets");
  const locale = useLocale();
  const timeAgo = useTimeAgo();
  const isReply = Boolean(message.parentId);
  const preview = commentActivityPreview(message.body);
  const summaryText = preview
    ? isReply
      ? t(($) => $.activity.replied_preview, { preview })
      : t(($) => $.activity.commented_preview, { preview })
    : isReply
      ? t(($) => $.activity.replied)
      : t(($) => $.activity.commented);
  const normalizedAt = normalizeTicketTime(message.at);

  return (
    <button
      type="button"
      data-activity-comment-id={message.id}
      onClick={() => onJump(message.id)}
      className="group relative -mx-2 flex w-[calc(100%+1rem)] min-w-0 items-center rounded-md px-2 py-0.5 text-left text-label text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative z-10 mr-2 flex h-4 w-4 shrink-0 items-center justify-center rounded-xs bg-background transition-colors group-hover:bg-surface-hover">
        <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <span className="shrink-0 font-medium text-foreground">
          {message.authorName}
        </span>
        <span className="min-w-0 truncate">{summaryText}</span>
        <span
          className="ml-auto shrink-0 whitespace-nowrap text-caption tabular-nums text-muted-foreground"
          title={new Date(normalizedAt).toLocaleString(locale)}
        >
          {timeAgo(normalizedAt)}
        </span>
      </div>
    </button>
  );
}

/** Continuous spine wrapper for Activity-filter rows. */
export function TicketActivityStreamRow({
  first,
  last,
  children,
}: {
  first: boolean;
  last: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "relative flex flex-col before:pointer-events-none before:absolute before:left-[7.5px] before:w-px before:bg-surface-border",
        first ? "before:top-2.5" : "before:top-0",
        last ? "before:bottom-2.5" : "pb-2.5 before:bottom-0",
      )}
    >
      {children}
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
