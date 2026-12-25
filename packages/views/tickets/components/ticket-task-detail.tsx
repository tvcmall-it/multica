"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuthStore } from "@multica/core/auth";
import { isImeComposing } from "@multica/core/utils";
import { useWorkspaceId } from "@multica/core/hooks";
import { isBuiltInIssueStatus, useIssueStatuses } from "@multica/core/issue-statuses";
import { useProjectWithWorkflow } from "@multica/core/issue-workflows/hooks";
import {
  childIssuesOptions,
  issueAttachmentsOptions,
  issueTasksOptions,
  issueTimelineOptions,
  useCanonicalIssue,
  useCreateComment,
  useIssueRealtimeFallbackPolling,
  useUpdateIssue,
} from "@multica/core/issues";
import { formatDateOnly } from "@multica/core/issues/date";
import { paletteColor } from "@multica/core/appearance";
import { projectListOptions } from "@multica/core/projects/queries";
import {
  agentListOptions,
  memberListOptions,
  squadListOptions,
} from "@multica/core/workspace/queries";
import type { UploadResult } from "@multica/core/hooks/use-file-upload";
import type {
  Agent,
  Attachment,
  Issue,
  IssueAssigneeType,
  IssuePriority,
  IssueStatusCategory,
  IssueStatusEntry,
  MemberWithUser,
  Squad,
  TimelineEntry,
  UpdateIssueRequest,
} from "@multica/core/types";
import { contentReferencesAttachment } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { Textarea } from "@multica/ui/components/ui/textarea";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  Check,
  CircleDashed,
  CircleUser,
  CornerUpLeft,
  FolderKanban,
  Paperclip,
  Pencil,
  Send,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import {
  ContentEditor,
  ReadonlyContent,
  TitleEditor,
  useEditorUpload,
  type ContentEditorRef,
} from "../../editor";
import { useLocale, useT, useTimeAgo } from "../../i18n";
import { AppLink } from "../../navigation";
import { DateOnlyPicker } from "../../common/date-only-picker";
import { InitialAvatar, PriorityIcon, useTicketLabels } from "../labels";
import { ticketPaths } from "../routes";
import type { Ticket, TicketPriority } from "../types";

export interface TicketTaskDetailProps {
  /** Issue identifier or UUID. */
  taskId: string;
  /** Linked ticket row, when the task was opened from the ticket module. */
  ticket?: Ticket | null;
  mode?: "page" | "preview";
  onClose?: () => void;
  className?: string;
}

type TaskActorKind = "member" | "agent" | "squad" | "system";

interface TaskActor {
  name: string;
  avatarUrl: string | null;
  kind: TaskActorKind;
}

const BUILT_IN_ISSUE_STATUSES = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
  "blocked",
  "cancelled",
] as const;

const PRIORITY_OPTIONS: IssuePriority[] = ["urgent", "high", "medium", "low", "none"];

function toTicketPriority(priority: IssuePriority): TicketPriority | null {
  switch (priority) {
    case "urgent":
      return "p0";
    case "high":
      return "p1";
    case "medium":
      return "p2";
    case "low":
      return "p3";
    default:
      return null;
  }
}

function useTaskDirectory(wsId: string) {
  const { data: members = [] } = useQuery(memberListOptions(wsId));
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: squads = [] } = useQuery(squadListOptions(wsId));

  return useMemo(() => {
    const resolveActor = (
      type: string,
      id: string,
      name?: string,
      avatarUrl?: string | null,
    ): TaskActor => {
      if (type === "member") {
        const member = members.find((item) => item.user_id === id || item.id === id);
        return {
          name: name || member?.name || "Unknown",
          avatarUrl: avatarUrl ?? member?.avatar_url ?? null,
          kind: "member",
        };
      }
      if (type === "agent") {
        const agent = agents.find((item) => item.id === id);
        return {
          name: name || agent?.name || "Unknown Agent",
          avatarUrl: avatarUrl ?? agent?.avatar_url ?? null,
          kind: "agent",
        };
      }
      if (type === "squad") {
        const squad = squads.find((item) => item.id === id);
        return {
          name: name || squad?.name || "Unknown Squad",
          avatarUrl: avatarUrl ?? squad?.avatar_url ?? null,
          kind: "squad",
        };
      }
      return {
        name: name || "System",
        avatarUrl: avatarUrl ?? null,
        kind: "system",
      };
    };

    return { members, agents, squads, resolveActor };
  }, [members, agents, squads]);
}

function useTaskStatusText() {
  const { t: tIssues } = useT("issues");
  const labels = useTicketLabels();
  const wsId = useWorkspaceId();
  const catalog = useIssueStatuses(wsId);
  return useCallback(
    (statusKey: string): string => {
      switch (statusKey) {
        case "todo":
          return labels.issueStatus.todo;
        case "in_progress":
          return labels.issueStatus.in_progress;
        case "in_review":
          return labels.issueStatus.in_review;
        case "done":
          return labels.issueStatus.done;
        case "cancelled":
          return labels.issueStatus.cancelled;
        case "backlog":
          return tIssues(($) => $.status.backlog);
        case "blocked":
          return tIssues(($) => $.status.blocked);
        default: {
          const entry = catalog.entryOf(statusKey);
          return entry?.name || statusKey;
        }
      }
    },
    [catalog, labels, tIssues],
  );
}

function usePriorityText() {
  const { t: tIssues } = useT("issues");
  return useCallback(
    (priority: string): string => {
      switch (priority) {
        case "urgent":
          return tIssues(($) => $.priority.urgent);
        case "high":
          return tIssues(($) => $.priority.high);
        case "medium":
          return tIssues(($) => $.priority.medium);
        case "low":
          return tIssues(($) => $.priority.low);
        case "none":
          return tIssues(($) => $.priority.none);
        default:
          return priority;
      }
    },
    [tIssues],
  );
}

function progressPath(progress: number): string {
  const cx = 7;
  const cy = 7;
  const r = 3.5;
  const angle = 2 * Math.PI * progress;
  const endX = cx + r * Math.sin(angle);
  const endY = cy - r * Math.cos(angle);
  const largeArc = progress > 0.5 ? 1 : 0;
  return `M${cx},${cy} L${cx},${cy - r} A${r},${r} 0 ${largeArc},1 ${endX},${endY} Z`;
}

const STATUS_ICON_COLOR: Record<string, string> = {
  backlog: "text-status-backlog",
  todo: "text-status-todo",
  in_progress: "text-status-in-progress",
  in_review: "text-status-in-review",
  done: "text-status-done",
  blocked: "text-status-blocked",
  cancelled: "text-status-cancelled",
};

const CATEGORY_FALLBACK_STATUS: Record<IssueStatusCategory, string> = {
  unstarted: "todo",
  started: "in_progress",
  done: "done",
  closed: "cancelled",
};

function TaskStatusIcon({
  status,
  catalog,
  className,
}: {
  status: string;
  catalog: ReturnType<typeof useIssueStatuses>;
  className?: string;
}) {
  const category = catalog.categoryOf(status);
  const builtIn = isBuiltInIssueStatus(status) ? status : null;
  const iconKey = builtIn ?? CATEGORY_FALLBACK_STATUS[category];
  const customColor = builtIn ? null : catalog.colorOf(status);
  let glyph: ReactNode;
  switch (iconKey) {
    case "backlog":
      glyph = (
        <circle
          cx="7"
          cy="7"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2 2"
        />
      );
      break;
    case "in_progress":
      glyph = (
        <>
          <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d={progressPath(0.5)} fill="currentColor" />
        </>
      );
      break;
    case "in_review":
      glyph = (
        <>
          <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d={progressPath(0.75)} fill="currentColor" />
        </>
      );
      break;
    case "done":
      glyph = (
        <>
          <circle cx="7" cy="7" r="6" fill="currentColor" />
          <path
            d="M4.4 7.2 6.2 9 9.7 5.3"
            fill="none"
            stroke="var(--background)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
      break;
    case "blocked":
      glyph = (
        <>
          <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M4.6 4.6 9.4 9.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      );
      break;
    case "cancelled":
      glyph = (
        <>
          <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M5 5 9 9 M9 5 5 9"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      );
      break;
    default:
      glyph = (
        <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      );
  }
  return (
    <svg
      data-mc="task-status-icon"
      data-status={status}
      viewBox="0 0 14 14"
      aria-hidden="true"
      className={cn(
        "size-3.5 shrink-0",
        builtIn ? STATUS_ICON_COLOR[builtIn] ?? "text-muted-foreground" : "text-muted-foreground",
        className,
      )}
      style={customColor ? { color: paletteColor(customColor) } : undefined}
    >
      {glyph}
    </svg>
  );
}

function getActivityDetails(entry: TimelineEntry): Record<string, unknown> {
  return entry.details && typeof entry.details === "object"
    ? entry.details
    : {};
}

function activityLabelText(entry: TimelineEntry): { name: string } {
  const details = getActivityDetails(entry);
  if (Array.isArray(details.labels)) {
    const names = details.labels
      .map((raw) =>
        raw && typeof raw === "object" && typeof raw.name === "string"
          ? raw.name
          : "",
      )
      .filter(Boolean);
    if (names.length) return { name: names.join(", ") };
  }
  if (typeof details.label_name === "string" && details.label_name) {
    return { name: details.label_name };
  }
  return { name: "" };
}

function getActivityPrRef(entry: TimelineEntry): string {
  const details = getActivityDetails(entry);
  const num =
    typeof details.pr_number === "string" || typeof details.pr_number === "number"
      ? String(details.pr_number).trim()
      : "";
  return num ? `#${num}` : "?";
}

function formatTaskActivity({
  entry,
  tIssues,
  locale,
  statusText,
  priorityText,
  resolveActor,
}: {
  entry: TimelineEntry;
  tIssues: ReturnType<typeof useT<"issues">>["t"];
  locale: string;
  statusText: (status: string) => string;
  priorityText: (priority: string) => string;
  resolveActor: (type: string, id: string) => TaskActor;
}): string {
  const details = getActivityDetails(entry);
  const str = (value: unknown) => (typeof value === "string" ? value : "");
  const fromStatus = statusText(str(details.from) || "?");
  const toStatus = statusText(str(details.to) || "?");

  switch (entry.action) {
    case "created":
      return tIssues(($) => $.activity.created);
    case "status_changed":
      if (details.source === "pr_automation") {
        return tIssues(($) => $.activity.status_changed_pr, {
          from: fromStatus,
          to: toStatus,
          prs: str(details.pull_requests),
        });
      }
      return tIssues(($) => $.activity.status_changed, {
        from: fromStatus,
        to: toStatus,
      });
    case "pr_auto_complete_changed":
      return details.disabled === true
        ? tIssues(($) => $.activity.pr_auto_complete_disabled)
        : tIssues(($) => $.activity.pr_auto_complete_enabled);
    case "priority_changed":
      return tIssues(($) => $.activity.priority_changed, {
        from: priorityText(str(details.from) || "?"),
        to: priorityText(str(details.to) || "?"),
      });
    case "assignee_changed": {
      const toType = str(details.to_type);
      const toId = str(details.to_id);
      const isSelf = toType === entry.actor_type && toId === entry.actor_id;
      if (isSelf) return tIssues(($) => $.activity.self_assigned);
      const toName = toId && toType ? resolveActor(toType, toId).name : "";
      if (toName) return tIssues(($) => $.activity.assigned_to, { name: toName });
      if (str(details.from_id) && !toId) {
        return tIssues(($) => $.activity.removed_assignee);
      }
      return tIssues(($) => $.activity.changed_assignee);
    }
    case "start_date_changed": {
      if (!str(details.to)) return tIssues(($) => $.activity.start_date_removed);
      return tIssues(($) => $.activity.start_date_set, {
        date: formatDateOnly(str(details.to), { month: "short", day: "numeric" }, locale),
      });
    }
    case "due_date_changed": {
      if (!str(details.to)) return tIssues(($) => $.activity.due_date_removed);
      return tIssues(($) => $.activity.due_date_set, {
        date: formatDateOnly(str(details.to), { month: "short", day: "numeric" }, locale),
      });
    }
    case "title_changed":
      return tIssues(($) => $.activity.title_renamed, {
        from: str(details.from) || "?",
        to: str(details.to) || "?",
      });
    case "description_updated":
      return tIssues(($) => $.activity.description_updated);
    case "project_changed": {
      if (str(details.to_name)) {
        return tIssues(($) => $.activity.project_moved, { name: str(details.to_name) });
      }
      if (str(details.from_name) && !str(details.to_id)) {
        return tIssues(($) => $.activity.project_removed_from, {
          name: str(details.from_name),
        });
      }
      if (!str(details.to_id)) return tIssues(($) => $.activity.project_removed);
      return tIssues(($) => $.activity.project_changed);
    }
    case "label_added": {
      const { name } = activityLabelText(entry);
      return name
        ? tIssues(($) => $.activity.label_added, { name })
        : tIssues(($) => $.activity.label_added_generic);
    }
    case "label_removed": {
      const { name } = activityLabelText(entry);
      return name
        ? tIssues(($) => $.activity.label_removed, { name })
        : tIssues(($) => $.activity.label_removed_generic);
    }
    case "parent_changed": {
      if (str(details.to_identifier)) {
        return tIssues(($) => $.activity.parent_set, {
          identifier: str(details.to_identifier),
        });
      }
      if (str(details.from_identifier) && !str(details.to_id)) {
        return tIssues(($) => $.activity.parent_removed_from, {
          identifier: str(details.from_identifier),
        });
      }
      if (!str(details.to_id) && !str(details.from_id)) {
        return tIssues(($) => $.activity.parent_changed);
      }
      if (!str(details.to_id)) return tIssues(($) => $.activity.parent_removed);
      return tIssues(($) => $.activity.parent_changed);
    }
    case "stage_changed":
      return str(details.to)
        ? tIssues(($) => $.activity.stage_set, { stage: str(details.to) })
        : tIssues(($) => $.activity.stage_removed);
    case "blocker_added":
      return str(details.blocker_identifier)
        ? tIssues(($) => $.activity.blocker_added, {
            identifier: str(details.blocker_identifier),
          })
        : tIssues(($) => $.activity.blocker_added_hidden);
    case "blocker_removed":
      return str(details.blocker_identifier)
        ? tIssues(($) => $.activity.blocker_removed, {
            identifier: str(details.blocker_identifier),
          })
        : tIssues(($) => $.activity.blocker_removed_hidden);
    case "pr_linked":
      return tIssues(($) => $.activity.pr_linked, { pr: getActivityPrRef(entry) });
    case "pr_unlinked":
      return tIssues(($) => $.activity.pr_unlinked, { pr: getActivityPrRef(entry) });
    case "property_changed": {
      const name = str(details.property_name) || "?";
      if (str(details.op) === "cleared") {
        return tIssues(($) => $.activity.property_cleared, { name });
      }
      const value = str(details.value);
      if (value) return tIssues(($) => $.activity.property_set, { name, value });
      return tIssues(($) => $.activity.property_updated, { name });
    }
    case "duplicate_marked":
      return tIssues(($) => $.activity.duplicate_marked, {
        identifier: str(details.original_identifier) || "?",
      });
    case "duplicate_unmarked":
      return tIssues(($) => $.activity.duplicate_unmarked, {
        identifier: str(details.original_identifier) || "?",
      });
    case "task_completed": {
      const count = entry.coalesced_count ?? 1;
      return count === 1
        ? tIssues(($) => $.activity.task_completed_single)
        : tIssues(($) => $.activity.task_completed, { count });
    }
    case "task_failed": {
      const count = entry.coalesced_count ?? 1;
      return count === 1
        ? tIssues(($) => $.activity.task_failed_single)
        : tIssues(($) => $.activity.task_failed, { count });
    }
    case "task_cancelled": {
      const agentId = str(details.agent_id);
      return agentId
        ? tIssues(($) => $.activity.task_cancelled_agent, {
            name: resolveActor("agent", agentId).name,
          })
        : tIssues(($) => $.activity.task_cancelled);
    }
    case "task_rerun": {
      const agentId = str(details.agent_id);
      return agentId
        ? tIssues(($) => $.activity.task_rerun_agent, {
            name: resolveActor("agent", agentId).name,
          })
        : tIssues(($) => $.activity.task_rerun);
    }
    default:
      return entry.action ? entry.action.replace(/_/g, " ") : "";
  }
}

function formatIssueTimestamp(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function attachmentHref(attachment: Attachment): string {
  return attachment.attachment_download_url || attachment.download_url || attachment.url || "";
}

function TaskAttachmentLinks({ attachments }: { attachments: Attachment[] }) {
  if (!attachments.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {attachments.map((attachment) => (
        <a
          key={attachment.id}
          href={attachmentHref(attachment)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 text-caption text-foreground transition-colors hover:bg-accent/40"
        >
          <Paperclip className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{attachment.filename}</span>
          {attachment.size_bytes > 0 && (
            <span className="shrink-0 text-faint-foreground">
              {formatFileSize(attachment.size_bytes)}
            </span>
          )}
        </a>
      ))}
    </div>
  );
}

function TaskPropertyRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-7 items-center gap-2 rounded-sm px-1.5 py-0.5 text-label">
      <span className="w-[72px] shrink-0 truncate text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function SidebarSection({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="px-2 py-2">
      <div className="mb-1.5 flex items-center gap-1.5 px-1.5">
        <h2 className="text-label font-medium text-foreground">{title}</h2>
        {count !== undefined && count > 0 && (
          <span className="rounded-xs bg-muted px-1 text-micro font-medium tabular-nums text-muted-foreground">
            {count}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

function PropertyTrigger({
  children,
  disabled,
  ariaLabel,
}: {
  children?: ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={ariaLabel}
      disabled={disabled}
      className="h-7 w-full min-w-0 justify-start gap-1.5 rounded-sm px-1.5 font-normal text-label text-foreground data-popup-open:bg-accent/50"
    >
      {children}
    </Button>
  );
}

function TaskProperties({
  issue,
  wsId,
  catalog,
  statusText,
  priorityText,
  directory,
  updateField,
  updating,
}: {
  issue: Issue;
  wsId: string;
  catalog: ReturnType<typeof useIssueStatuses>;
  statusText: (status: string) => string;
  priorityText: (priority: string) => string;
  directory: ReturnType<typeof useTaskDirectory>;
  updateField: (patch: Partial<UpdateIssueRequest>) => Promise<boolean>;
  updating: boolean;
}) {
  const { t: tIssues } = useT("issues");
  const { t: tTickets } = useT("tickets");
  const { data: projects = [] } = useQuery(projectListOptions(wsId));
  const { project, workflow } = useProjectWithWorkflow(wsId, issue.project_id);
  const currentAssignee: TaskActor | null =
    issue.assignee_type && issue.assignee_id
      ? directory.resolveActor(issue.assignee_type, issue.assignee_id)
      : null;

  const statusOptions: IssueStatusEntry[] =
    catalog.activeStatuses.length > 0
      ? catalog.activeStatuses
      : BUILT_IN_ISSUE_STATUSES.map((key) => ({
          id: key,
          workspace_id: wsId,
          key,
          name: statusText(key),
          description: "",
          category: catalog.categoryOf(key),
          color: "",
          is_system: true,
          position: 0,
          archived_at: null,
          created_at: "",
          updated_at: "",
        }));

  const activeAgents: Agent[] = directory.agents.filter((agent) => !agent.archived_at);
  const activeSquads: Squad[] = directory.squads.filter((squad) => !squad.archived_at);
  const activeMembers: MemberWithUser[] = directory.members;

  return (
    <div className="flex flex-col gap-0.5">
      <TaskPropertyRow label={tIssues(($) => $.detail.prop_status)}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<PropertyTrigger disabled={updating} ariaLabel={tIssues(($) => $.detail.prop_status)} />}
          >
            <TaskStatusIcon status={issue.status} catalog={catalog} />
            <span className="truncate">{statusText(issue.status)}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>{tIssues(($) => $.detail.prop_status)}</DropdownMenuLabel>
            {statusOptions.map((entry) => (
              <DropdownMenuItem
                key={entry.key}
                onClick={() => {
                  if (entry.key !== issue.status) void updateField({ status: entry.key });
                }}
              >
                <TaskStatusIcon status={entry.key} catalog={catalog} />
                <span className="truncate">{statusText(entry.key)}</span>
                {entry.key === issue.status && <Check className="ml-auto size-3.5" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </TaskPropertyRow>

      <TaskPropertyRow label={tIssues(($) => $.detail.prop_assignee)}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<PropertyTrigger disabled={updating} ariaLabel={tIssues(($) => $.detail.prop_assignee)} />}
          >
            {currentAssignee ? (
              <>
                <InitialAvatar
                  name={currentAssignee.name}
                  avatarUrl={currentAssignee.avatarUrl ?? undefined}
                  size="xs"
                  kind={currentAssignee.kind}
                />
                <span className="truncate">{currentAssignee.name}</span>
              </>
            ) : (
              <>
                <CircleUser className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-muted-foreground">
                  {tIssues(($) => $.actions.unassigned)}
                </span>
              </>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-60 overflow-y-auto">
            <DropdownMenuItem
              onClick={() => {
                if (issue.assignee_type || issue.assignee_id) {
                  void updateField({ assignee_type: null, assignee_id: null });
                }
              }}
            >
              <CircleUser className="size-3.5 text-muted-foreground" />
              <span>{tIssues(($) => $.actions.unassigned)}</span>
              {!issue.assignee_type && <Check className="ml-auto size-3.5" />}
            </DropdownMenuItem>
            {activeAgents.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{tIssues(($) => $.pickers.assignee.agents_group)}</DropdownMenuLabel>
                {activeAgents.map((agent) => {
                  const selected =
                    issue.assignee_type === "agent" && issue.assignee_id === agent.id;
                  return (
                    <DropdownMenuItem
                      key={agent.id}
                      onClick={() => {
                        if (!selected) {
                          void updateField({
                            assignee_type: "agent" as IssueAssigneeType,
                            assignee_id: agent.id,
                          });
                        }
                      }}
                    >
                      <InitialAvatar
                        name={agent.name}
                        avatarUrl={agent.avatar_url ?? undefined}
                        size="xs"
                        kind="agent"
                      />
                      <span className="truncate">{agent.name}</span>
                      {selected && <Check className="ml-auto size-3.5" />}
                    </DropdownMenuItem>
                  );
                })}
              </>
            )}
            {activeSquads.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{tIssues(($) => $.pickers.assignee.squads_group)}</DropdownMenuLabel>
                {activeSquads.map((squad) => {
                  const selected =
                    issue.assignee_type === "squad" && issue.assignee_id === squad.id;
                  return (
                    <DropdownMenuItem
                      key={squad.id}
                      onClick={() => {
                        if (!selected) {
                          void updateField({
                            assignee_type: "squad" as IssueAssigneeType,
                            assignee_id: squad.id,
                          });
                        }
                      }}
                    >
                      <InitialAvatar
                        name={squad.name}
                        avatarUrl={squad.avatar_url ?? undefined}
                        size="xs"
                        kind="squad"
                      />
                      <span className="truncate">{squad.name}</span>
                      {selected && <Check className="ml-auto size-3.5" />}
                    </DropdownMenuItem>
                  );
                })}
              </>
            )}
            {activeMembers.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{tIssues(($) => $.pickers.assignee.members_group)}</DropdownMenuLabel>
                {activeMembers.map((member) => {
                  const selected =
                    issue.assignee_type === "member" && issue.assignee_id === member.user_id;
                  return (
                    <DropdownMenuItem
                      key={member.user_id}
                      onClick={() => {
                        if (!selected) {
                          void updateField({
                            assignee_type: "member" as IssueAssigneeType,
                            assignee_id: member.user_id,
                          });
                        }
                      }}
                    >
                      <InitialAvatar
                        name={member.name}
                        avatarUrl={member.avatar_url ?? undefined}
                        size="xs"
                      />
                      <span className="truncate">{member.name}</span>
                      {selected && <Check className="ml-auto size-3.5" />}
                    </DropdownMenuItem>
                  );
                })}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </TaskPropertyRow>

      <TaskPropertyRow label={tIssues(($) => $.detail.prop_priority)}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<PropertyTrigger disabled={updating} ariaLabel={tIssues(($) => $.detail.prop_priority)} />}
          >
            {toTicketPriority(issue.priority) ? (
              <PriorityIcon priority={toTicketPriority(issue.priority)!} />
            ) : (
              <CircleDashed className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{priorityText(issue.priority)}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuLabel>{tIssues(($) => $.detail.prop_priority)}</DropdownMenuLabel>
            {PRIORITY_OPTIONS.map((priority) => (
              <DropdownMenuItem
                key={priority}
                onClick={() => {
                  if (priority !== issue.priority) void updateField({ priority });
                }}
              >
                {toTicketPriority(priority) ? (
                  <PriorityIcon priority={toTicketPriority(priority)!} />
                ) : (
                  <CircleDashed className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span>{priorityText(priority)}</span>
                {priority === issue.priority && <Check className="ml-auto size-3.5" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </TaskPropertyRow>

      <TaskPropertyRow label={tIssues(($) => $.detail.prop_project)}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<PropertyTrigger disabled={updating} ariaLabel={tIssues(($) => $.detail.prop_project)} />}
          >
            <FolderKanban className="size-3.5 shrink-0 text-muted-foreground" />
            <span
              className={cn("truncate", !project && "text-muted-foreground")}
            >
              {project?.title ?? tTickets(($) => $.common.no_project)}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-72 w-60 overflow-y-auto">
            <DropdownMenuItem
              onClick={() => {
                if (issue.project_id) void updateField({ project_id: null });
              }}
            >
              <FolderKanban className="size-3.5 text-muted-foreground" />
              <span>{tTickets(($) => $.common.no_project)}</span>
              {!issue.project_id && <Check className="ml-auto size-3.5" />}
            </DropdownMenuItem>
            {projects.length > 0 && <DropdownMenuSeparator />}
            {projects.map((item) => (
              <DropdownMenuItem
                key={item.id}
                onClick={() => {
                  if (item.id !== issue.project_id) {
                    void updateField({ project_id: item.id });
                  }
                }}
              >
                <FolderKanban className="size-3.5 text-muted-foreground" />
                <span className="truncate">{item.title}</span>
                {item.id === issue.project_id && <Check className="ml-auto size-3.5" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </TaskPropertyRow>

      <TaskPropertyRow label={tIssues(($) => $.detail.prop_due_date)}>
        <DateOnlyPicker
          value={issue.due_date}
          onChange={(value) => {
            if (value !== issue.due_date) void updateField({ due_date: value });
          }}
          icon={<CalendarDays className="size-3.5" />}
          placeholder={tIssues(($) => $.detail.prop_due_date)}
          emptyLabel={tIssues(($) => $.actions.due_clear)}
          highlightOverdue
          showYear
        />
      </TaskPropertyRow>

      <TaskPropertyRow label={tIssues(($) => $.workflows.settings.title)}>
        <span className="flex min-w-0 items-center gap-1.5 px-1 text-label text-muted-foreground">
          <span className="truncate">
            {workflow?.name ?? tIssues(($) => $.workflows.default_name)}
          </span>
        </span>
      </TaskPropertyRow>
    </div>
  );
}

function TaskRunStatusLabel({ status }: { status: string }) {
  const { t } = useT("issues");
  switch (status) {
    case "queued":
      return <>{t(($) => $.execution_log.status_queued)}</>;
    case "dispatched":
      return <>{t(($) => $.execution_log.status_dispatched)}</>;
    case "waiting_local_directory":
      return <>{t(($) => $.execution_log.status_waiting_local_directory)}</>;
    case "running":
      return <>{t(($) => $.execution_log.status_running)}</>;
    case "completed":
      return <>{t(($) => $.execution_log.status_completed)}</>;
    case "failed":
      return <>{t(($) => $.execution_log.status_failed)}</>;
    case "cancelled":
      return <>{t(($) => $.execution_log.status_cancelled)}</>;
    default:
      return <>{status}</>;
  }
}

const RUN_STATUS_DOT: Record<string, string> = {
  queued: "bg-muted-foreground",
  dispatched: "bg-info",
  waiting_local_directory: "bg-warning",
  deferred: "bg-muted-foreground",
  running: "bg-info",
  completed: "bg-success",
  failed: "bg-destructive",
  cancelled: "bg-faint-foreground",
};

function TaskRunsSection({
  issueId,
}: {
  issueId: string;
}) {
  const { t } = useT("issues");
  const timeAgo = useTimeAgo();
  const directory = useTaskDirectory(useWorkspaceId());
  const {
    data: tasks = [],
    isLoading,
    isError,
    refetch,
  } = useQuery(issueTasksOptions(issueId));

  const sorted = useMemo(
    () =>
      [...tasks].sort(
        (a, b) =>
          (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0),
      ),
    [tasks],
  );

  return (
    <SidebarSection title={t(($) => $.execution_log.section)} count={tasks.length}>
      {isLoading ? (
        <div className="flex items-center gap-2 px-1.5 py-2 text-caption text-muted-foreground">
          <Spinner className="size-3.5" />
          {t(($) => $.execution_log.loading)}
        </div>
      ) : isError ? (
        <button
          type="button"
          onClick={() => void refetch()}
          className="w-full rounded-sm px-1.5 py-2 text-left text-caption text-destructive hover:bg-accent/40"
        >
          {t(($) => $.execution_log.load_failed_retry)}
        </button>
      ) : sorted.length === 0 ? (
        <p className="px-1.5 py-2 text-caption text-muted-foreground">
          {t(($) => $.execution_log.empty)}
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {sorted.map((task) => {
            const agent = directory.resolveActor("agent", task.agent_id);
            const dotClass = RUN_STATUS_DOT[task.status] ?? "bg-muted-foreground";
            return (
              <li
                key={task.id}
                data-mc="task-run-row"
                className="flex items-center gap-2 rounded-sm px-1.5 py-1.5 text-caption"
              >
                <span
                  aria-hidden="true"
                  className={cn("size-1.5 shrink-0 rounded-full", dotClass)}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">
                      {agent.name}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      <TaskRunStatusLabel status={task.status} />
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-faint-foreground">
                    {timeAgo(task.created_at)}
                    {task.attempt && task.attempt > 1 ? ` · #${task.attempt}` : ""}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SidebarSection>
  );
}

function TaskCommentCard({
  entry,
  directory,
  timeAgo,
  tIssues,
  onReply,
}: {
  entry: TimelineEntry;
  directory: ReturnType<typeof useTaskDirectory>;
  timeAgo: (date: string) => string;
  tIssues: ReturnType<typeof useT<"issues">>["t"];
  onReply: (entry: TimelineEntry) => void;
}) {
  const actor = directory.resolveActor(
    entry.actor_type,
    entry.actor_id,
    entry.actor_name,
    entry.actor_avatar_url,
  );
  const isReply = Boolean(entry.parent_id);
  const deleted = Boolean(entry.deleted_at);
  return (
    <article
      data-mc="task-comment"
      className={cn(
        "rounded-lg border border-border bg-card p-3",
        isReply && "ml-5 sm:ml-9",
      )}
    >
      <div className="mb-2 flex min-w-0 items-center gap-2">
        <InitialAvatar
          name={actor.name}
          avatarUrl={actor.avatarUrl ?? undefined}
          size="sm"
          kind={actor.kind}
        />
        <span className="truncate text-label font-medium text-foreground">
          {actor.name}
        </span>
        <span className="shrink-0 text-caption text-muted-foreground">
          {timeAgo(entry.created_at)}
        </span>
        {!deleted && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto h-6 shrink-0 gap-1 px-1.5 text-caption text-muted-foreground"
            onClick={() => onReply(entry)}
          >
            <CornerUpLeft className="size-3" />
            {tIssues(($) => $.comment.reply_action)}
          </Button>
        )}
      </div>
      {deleted ? (
        <p className="text-body italic text-muted-foreground">
          {tIssues(($) => $.comment.deleted_placeholder)}
        </p>
      ) : (
        <ReadonlyContent
          content={entry.content ?? ""}
          attachments={entry.attachments}
        />
      )}
      {!deleted && entry.attachments?.length ? (
        <TaskAttachmentLinks attachments={entry.attachments} />
      ) : null}
    </article>
  );
}

function TaskActivityRow({
  entry,
  directory,
  tIssues,
  locale,
  statusText,
  priorityText,
  timeAgo,
}: {
  entry: TimelineEntry;
  directory: ReturnType<typeof useTaskDirectory>;
  tIssues: ReturnType<typeof useT<"issues">>["t"];
  locale: string;
  statusText: (status: string) => string;
  priorityText: (priority: string) => string;
  timeAgo: (date: string) => string;
}) {
  const actor = directory.resolveActor(
    entry.actor_type,
    entry.actor_id,
    entry.actor_name,
    entry.actor_avatar_url,
  );
  return (
    <div
      data-mc="task-activity"
      className="flex items-start gap-2 px-1 py-0.5 text-caption text-muted-foreground"
    >
      <InitialAvatar
        name={actor.name}
        avatarUrl={actor.avatarUrl ?? undefined}
        size="xs"
        kind={actor.kind}
      />
      <div className="min-w-0 flex-1 leading-relaxed">
        <span className="font-medium text-foreground">{actor.name}</span>{" "}
        <span>
          {formatTaskActivity({
            entry,
            tIssues,
            locale,
            statusText,
            priorityText,
            resolveActor: directory.resolveActor,
          })}
        </span>
        <span className="ml-1.5 text-faint-foreground">
          {timeAgo(entry.created_at)}
        </span>
      </div>
    </div>
  );
}

function TaskTimeline({
  issueId,
  directory,
  statusText,
  priorityText,
}: {
  issueId: string;
  directory: ReturnType<typeof useTaskDirectory>;
  statusText: (status: string) => string;
  priorityText: (priority: string) => string;
}) {
  const { t: tIssues } = useT("issues");
  const { t: tTickets } = useT("tickets");
  const locale = useLocale();
  const timeAgo = useTimeAgo();
  const currentUser = useAuthStore((state) => state.user);
  const endRef = useRef<HTMLDivElement>(null);
  const {
    data: timeline = [],
    isLoading,
    isError,
    refetch,
  } = useQuery(issueTimelineOptions(issueId));
  const { mutateAsync: createComment, isPending: sending } = useCreateComment(issueId);
  const [draft, setDraft] = useState("");
  const [replyTarget, setReplyTarget] = useState<TimelineEntry | null>(null);

  const ordered = useMemo(
    () =>
      [...timeline].sort(
        (a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0),
      ),
    [timeline],
  );

  const scrollToEnd = useCallback(() => {
    window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    });
  }, []);

  const submit = useCallback(async () => {
    const content = draft.trim();
    if (!content || sending || !currentUser?.id) return;
    try {
      await createComment({
        content,
        parentId: replyTarget?.id,
        authorId: currentUser.id,
      });
      setDraft("");
      setReplyTarget(null);
      scrollToEnd();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : tIssues(($) => $.comment.send_failed),
      );
    }
  }, [createComment, currentUser?.id, draft, replyTarget?.id, scrollToEnd, sending, tIssues]);

  const replyAuthor = replyTarget
    ? directory.resolveActor(
        replyTarget.actor_type,
        replyTarget.actor_id,
        replyTarget.actor_name,
        replyTarget.actor_avatar_url,
      ).name
    : "";

  return (
    <section className="flex flex-col gap-3" data-mc="task-timeline">
      <div className="flex items-center gap-2">
        <h2 className="text-label font-medium text-foreground">
          {tTickets(($) => $.detail.timeline)}
        </h2>
        {timeline.length > 0 && (
          <span className="rounded-xs bg-muted px-1 text-micro font-medium tabular-nums text-muted-foreground">
            {timeline.length}
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 py-3 text-caption text-muted-foreground">
          <Spinner className="size-3.5" />
          {tIssues(($) => $.timeline.loading)}
        </div>
      ) : isError ? (
        <div className="flex items-center gap-2 py-3 text-caption text-destructive">
          <span>{tIssues(($) => $.timeline.load_failed)}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6"
            onClick={() => void refetch()}
          >
            {tIssues(($) => $.detail.load_retry)}
          </Button>
        </div>
      ) : ordered.length === 0 ? (
        <p className="py-2 text-body text-muted-foreground">
          {tIssues(($) => $.comment.leave_comment_placeholder)}
        </p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {ordered.map((entry) =>
            entry.type === "comment" && entry.comment_type !== "system" ? (
              <TaskCommentCard
                key={entry.id}
                entry={entry}
                directory={directory}
                timeAgo={timeAgo}
                tIssues={tIssues}
                onReply={setReplyTarget}
              />
            ) : (
              <TaskActivityRow
                key={entry.id}
                entry={entry}
                directory={directory}
                tIssues={tIssues}
                locale={locale}
                statusText={statusText}
                priorityText={priorityText}
                timeAgo={timeAgo}
              />
            ),
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5">
        {replyTarget && (
          <div className="flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1 text-caption text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              {tIssues(($) => $.comment.replying_to, {
                name: replyAuthor,
                preview: (replyTarget.content ?? "").slice(0, 60),
              })}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-5 shrink-0 px-1 text-caption"
              onClick={() => setReplyTarget(null)}
            >
              {tIssues(($) => $.comment.cancel_action)}
            </Button>
          </div>
        )}
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (isImeComposing(event)) return;
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey)
            ) {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder={
            replyTarget
              ? tIssues(($) => $.reply.placeholder)
              : tIssues(($) => $.comment.leave_comment_placeholder)
          }
          aria-label={
            replyTarget
              ? tIssues(($) => $.reply.placeholder)
              : tIssues(($) => $.comment.leave_comment_placeholder)
          }
          rows={3}
          className="min-h-[76px] resize-y border-transparent bg-transparent px-1 py-1 shadow-none hover:border-transparent focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
        />
        <div className="flex items-center justify-end">
          <Button
            type="button"
            size="sm"
            onClick={() => void submit()}
            disabled={!draft.trim() || !currentUser?.id || sending}
            aria-label={tIssues(($) => $.comment.send_tooltip)}
          >
            {sending ? (
              <Spinner className="size-3.5" />
            ) : (
              <Send aria-hidden="true" />
            )}
            {tIssues(($) => $.comment.send_tooltip)}
          </Button>
        </div>
      </div>
      <div ref={endRef} />
    </section>
  );
}

function TaskDetailHeader({
  mode,
  issue,
  projectTitle,
  taskId,
  ticket,
  onClose,
}: {
  mode: "page" | "preview";
  issue?: Issue;
  projectTitle?: string;
  taskId: string;
  ticket?: Ticket | null;
  onClose?: () => void;
}) {
  const { t: tTickets } = useT("tickets");
  const { t: tIssues } = useT("issues");
  const backLabel =
    mode === "preview" ? tIssues(($) => $.detail.back) : tTickets(($) => $.nav.all_tasks);
  const ticketHref = ticket
    ? ticketPaths.ticketDetail(ticket.ticketNumber || ticket.id)
    : null;

  return (
    <header
      data-mc="task-detail-header"
      className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border px-2 sm:px-3"
    >
      {mode === "preview" ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={backLabel}
          className="shrink-0 text-muted-foreground"
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={backLabel}
          className="shrink-0 text-muted-foreground"
          nativeButton={false}
          render={<AppLink href={ticketPaths.ticketsTasks()} />}
        >
          <ArrowLeft />
        </Button>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-label">
        {projectTitle && (
          <>
            <span className="truncate text-muted-foreground">{projectTitle}</span>
            <span className="shrink-0 text-faint-foreground">/</span>
          </>
        )}
        {ticket && ticketHref && (
          <>
            <AppLink
              href={ticketHref}
              aria-label={ticket.ticketNumber}
              className="shrink-0 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-caption font-medium text-foreground transition-colors hover:bg-accent/40"
            >
              {ticket.ticketNumber}
            </AppLink>
            <span className="shrink-0 text-faint-foreground">/</span>
          </>
        )}
        {issue ? (
          <>
            <span className="shrink-0 font-mono text-caption text-muted-foreground">
              {issue.identifier}
            </span>
            <span className="truncate font-medium text-foreground">{issue.title}</span>
          </>
        ) : (
          <span className="truncate text-muted-foreground">{taskId}</span>
        )}
      </div>
      {mode === "preview" && (
        <>
          <AppLink
            href={ticketPaths.ticketTaskDetail(issue?.identifier || taskId)}
            aria-label={tIssues(($) => $.peek.open_full_page)}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
          >
            <ArrowUpRight aria-hidden="true" className="size-4" />
          </AppLink>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tIssues(($) => $.peek.close)}
            className="shrink-0 text-muted-foreground"
            onClick={onClose}
          >
            <X />
          </Button>
        </>
      )}
    </header>
  );
}

function TaskDetailContent({
  issue,
  wsId,
  ticket,
}: {
  issue: Issue;
  wsId: string;
  ticket?: Ticket | null;
}) {
  const { t: tTickets } = useT("tickets");
  const { t: tIssues } = useT("issues");
  const locale = useLocale();
  const catalog = useIssueStatuses(wsId);
  const statusText = useTaskStatusText();
  const priorityText = usePriorityText();
  const directory = useTaskDirectory(wsId);
  const { mutateAsync: updateIssue, isPending: updating } = useUpdateIssue();

  const { data: children = [] } = useQuery(childIssuesOptions(wsId, issue.id));
  const { data: attachments = [] } = useQuery(issueAttachmentsOptions(issue.id));

  const [editingDescription, setEditingDescription] = useState(false);
  const [descriptionEditorReady, setDescriptionEditorReady] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState(issue.description ?? "");
  const [pendingDescriptionAttachments, setPendingDescriptionAttachments] =
    useState<Attachment[]>([]);
  const pendingDescriptionAttachmentsRef = useRef<Attachment[]>([]);
  const descriptionEditorRef = useRef<ContentEditorRef>(null);
  const descriptionEditorContainerRef = useRef<HTMLDivElement>(null);
  const descriptionFocusPointRef = useRef<{ x: number; y: number } | null>(null);
  const { uploadWithToast } = useEditorUpload();
  const issueAttachments = useMemo(
    () => attachments.filter((attachment) => !attachment.comment_id),
    [attachments],
  );
  const descriptionAttachments = useMemo(
    () => [...issueAttachments, ...pendingDescriptionAttachments],
    [issueAttachments, pendingDescriptionAttachments],
  );

  const issueIdRef = useRef(issue.id);
  useEffect(() => {
    if (issueIdRef.current === issue.id) return;
    issueIdRef.current = issue.id;
    setEditingDescription(false);
    setDescriptionEditorReady(false);
    setDescriptionDraft(issue.description ?? "");
    pendingDescriptionAttachmentsRef.current = [];
    setPendingDescriptionAttachments([]);
  }, [issue.description, issue.id]);

  useEffect(() => {
    if (!editingDescription) setDescriptionDraft(issue.description ?? "");
  }, [editingDescription, issue.description]);

  useEffect(() => {
    if (!editingDescription || !descriptionEditorReady) return;
    const point = descriptionFocusPointRef.current;
    descriptionFocusPointRef.current = null;
    window.requestAnimationFrame(() => {
      const editable = descriptionEditorContainerRef.current?.querySelector<HTMLElement>(
        ".ProseMirror",
      );
      if (!editable) return;
      // Focus without letting the browser scroll the long description to the
      // focused editable's edge. Place the caret under the original click when
      // possible, otherwise at the start of the document.
      editable.focus({ preventScroll: true });
      let range: Range | null = null;
      if (point) {
        const doc = document as Document & {
          caretRangeFromPoint?: (x: number, y: number) => Range | null;
        };
        if (typeof doc.caretRangeFromPoint === "function") {
          const candidate = doc.caretRangeFromPoint(point.x, point.y);
          if (candidate && editable.contains(candidate.startContainer)) {
            range = candidate;
          }
        }
      }
      if (!range) {
        range = document.createRange();
        range.selectNodeContents(editable);
        range.collapse(true);
      }
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
  }, [descriptionEditorReady, editingDescription]);

  const updateField = useCallback(
    async (patch: Partial<UpdateIssueRequest>): Promise<boolean> => {
      try {
        await updateIssue({ id: issue.id, ...patch });
        return true;
      } catch (error) {
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : tIssues(($) => $.detail.update_failed),
        );
        return false;
      }
    },
    [issue.id, tIssues, updateIssue],
  );

  const startDescriptionEditing = useCallback(() => {
    setDescriptionDraft(issue.description ?? "");
    setDescriptionEditorReady(false);
    setEditingDescription(true);
  }, [issue.description]);

  const cancelDescriptionEditing = useCallback(() => {
    setDescriptionDraft(issue.description ?? "");
    setDescriptionEditorReady(false);
    pendingDescriptionAttachmentsRef.current = [];
    setPendingDescriptionAttachments([]);
    setEditingDescription(false);
  }, [issue.description]);

  const handleDescriptionUpload = useCallback(
    async (file: File): Promise<UploadResult | null> => {
      const result = await uploadWithToast(file);
      if (result) {
        pendingDescriptionAttachmentsRef.current = [
          ...pendingDescriptionAttachmentsRef.current,
          result,
        ];
        setPendingDescriptionAttachments(pendingDescriptionAttachmentsRef.current);
      }
      return result;
    },
    [uploadWithToast],
  );

  const saveDescriptionEditing = useCallback(async () => {
    const markdown =
      descriptionEditorRef.current?.getMarkdown() ?? descriptionDraft;
    const trimmedBase = issue.description ?? "";
    if (markdown === trimmedBase) {
      cancelDescriptionEditing();
      return;
    }
    const attachmentIds = pendingDescriptionAttachmentsRef.current
      .filter((attachment) => contentReferencesAttachment(markdown, attachment))
      .map((attachment) => attachment.id);
    const ok = await updateField({
      description: markdown,
      description_base: trimmedBase,
      ...(attachmentIds.length > 0 ? { attachment_ids: attachmentIds } : {}),
    });
    if (ok) {
      setDescriptionDraft(markdown);
      setDescriptionEditorReady(false);
      pendingDescriptionAttachmentsRef.current = [];
      setPendingDescriptionAttachments([]);
      setEditingDescription(false);
    }
  }, [cancelDescriptionEditing, descriptionDraft, issue.description, updateField]);

  const ticketHref = ticket
    ? ticketPaths.ticketDetail(ticket.ticketNumber || ticket.id)
    : null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[860px] flex-col gap-7 px-5 py-6 sm:px-8 sm:py-8">
          <h1 className="text-title font-semibold leading-snug text-foreground">
            <TitleEditor
              key={issue.id}
              defaultValue={issue.title}
              placeholder={tIssues(($) => $.detail.title_placeholder)}
              className="w-full text-title font-semibold leading-snug text-foreground"
              onBlur={(value) => {
                const title = value.trim();
                if (title && title !== issue.title) {
                  void updateField({ title, title_base: issue.title });
                }
              }}
            />
          </h1>

          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-label font-medium text-muted-foreground">
                {tTickets(($) => $.detail.description)}
              </h2>
              {editingDescription ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={updating}
                    onClick={cancelDescriptionEditing}
                  >
                    {tIssues(($) => $.comment.cancel_edit)}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={updating}
                    onClick={() => void saveDescriptionEditing()}
                  >
                    {updating && <Spinner className="size-3.5" />}
                    {tIssues(($) => $.comment.save_action)}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={tIssues(($) => $.comment.edit_action)}
                  className="text-muted-foreground"
                  onClick={() => {
                    descriptionFocusPointRef.current = null;
                    startDescriptionEditing();
                  }}
                >
                  <Pencil />
                </Button>
              )}
            </div>
            {editingDescription ? (
              <>
                <div
                  className={cn(
                    "flex flex-col gap-2",
                    !descriptionEditorReady && "hidden",
                  )}
                >
                  <div
                    ref={descriptionEditorContainerRef}
                    className="rounded-md border border-border bg-card px-3 py-2"
                  >
                    <ContentEditor
                      ref={descriptionEditorRef}
                      key={`task-description-${issue.id}`}
                      defaultValue={issue.description ?? ""}
                      placeholder={tTickets(($) => $.detail.description_placeholder)}
                      ariaLabel={tTickets(($) => $.detail.description_label)}
                      onUpdate={(markdown) => setDescriptionDraft(markdown)}
                      onUploadFile={handleDescriptionUpload}
                      onReady={() => setDescriptionEditorReady(true)}
                      enableSlashCommands
                      slashCommandMode="blocks"
                      disableMentions
                      attachments={descriptionAttachments}
                      className="min-h-16 text-body leading-relaxed text-foreground"
                    />
                  </div>
                </div>
                {!descriptionEditorReady && (
                  <div className="-mx-1 min-h-16 rounded-md px-1 py-0.5 text-body leading-relaxed text-foreground">
                    {issue.description?.trim() ? (
                      <ReadonlyContent
                        content={issue.description}
                        attachments={issueAttachments}
                      />
                    ) : (
                      <span className="text-muted-foreground">
                        {tIssues(($) => $.detail.desc_placeholder)}
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div
                role="button"
                tabIndex={0}
                aria-label={tTickets(($) => $.detail.description_label)}
                onClick={(event) => {
                  const target = event.target as HTMLElement;
                  if (target.closest("a")) return;
                  if (window.getSelection()?.toString()) return;
                  descriptionFocusPointRef.current = {
                    x: event.clientX,
                    y: event.clientY,
                  };
                  startDescriptionEditing();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    descriptionFocusPointRef.current = null;
                    startDescriptionEditing();
                  }
                }}
                className="-mx-1 min-h-16 cursor-text rounded-md px-1 py-0.5 text-body leading-relaxed text-foreground outline-none transition-colors hover:bg-surface-hover/30 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {issue.description?.trim() ? (
                  <ReadonlyContent
                    content={issue.description}
                    attachments={issueAttachments}
                  />
                ) : (
                  <span className="text-muted-foreground">
                    {tIssues(($) => $.detail.desc_placeholder)}
                  </span>
                )}
              </div>
            )}
          </section>

          {issueAttachments.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="flex items-center gap-1.5 text-label font-medium text-muted-foreground">
                <Paperclip className="size-3.5" aria-hidden="true" />
                {tTickets(($) => $.support_new.attachment_label)}
              </h2>
              <TaskAttachmentLinks attachments={issueAttachments} />
            </section>
          )}

          {children.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-label font-medium text-muted-foreground">
                {tIssues(($) => $.detail.sub_issues_label)}
              </h2>
              <div className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
                {children.map((child) => (
                  <AppLink
                    key={child.id}
                    href={ticketPaths.ticketTaskDetail(child.identifier || child.id)}
                    className="flex min-w-0 items-center gap-2 bg-card px-3 py-2 text-body transition-colors hover:bg-accent/30"
                  >
                    <TaskStatusIcon status={child.status} catalog={catalog} />
                    <span className="shrink-0 font-mono text-caption text-muted-foreground">
                      {child.identifier}
                    </span>
                    <span className="truncate text-foreground">{child.title}</span>
                  </AppLink>
                ))}
              </div>
            </section>
          )}

          <TaskTimeline
            issueId={issue.id}
            directory={directory}
            statusText={statusText}
            priorityText={priorityText}
          />

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-faint-foreground">
            <span>
              {tIssues(($) => $.detail.footer.created_at, {
                time: formatIssueTimestamp(issue.created_at, locale),
              })}
            </span>
            {issue.updated_at && (
              <span>
                {tIssues(($) => $.detail.footer.updated_at, {
                  time: formatIssueTimestamp(issue.updated_at, locale),
                })}
              </span>
            )}
          </div>
        </div>
      </div>

      <aside
        data-mc="task-detail-sidebar"
        className="hidden w-[300px] shrink-0 flex-col overflow-y-auto border-l border-border bg-background py-3 lg:flex"
      >
        <SidebarSection title={tIssues(($) => $.detail.section_properties)}>
          <TaskProperties
            issue={issue}
            wsId={wsId}
            catalog={catalog}
            statusText={statusText}
            priorityText={priorityText}
            directory={directory}
            updateField={updateField}
            updating={updating}
          />
        </SidebarSection>
        <div className="mx-4 my-1 border-t border-border" />
        <TaskRunsSection issueId={issue.id} />
        {ticket && ticketHref && (
          <>
            <div className="mx-4 my-1 border-t border-border" />
            <SidebarSection title={tTickets(($) => $.detail.ticket_number)}>
              <AppLink
                href={ticketHref}
                className="mx-1 flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-2 text-label transition-colors hover:bg-accent/30"
              >
                <span className="shrink-0 font-mono text-caption text-muted-foreground">
                  {ticket.ticketNumber}
                </span>
                <span className="truncate text-foreground">{ticket.title}</span>
              </AppLink>
            </SidebarSection>
          </>
        )}
      </aside>
    </div>
  );
}

/**
 * Independent ticket-module task detail. It reads the canonical IssueDetail
 * data source (issue detail, timeline, children, attachments, runs, issue
 * statuses, and issue mutations) but renders its own layout instead of the
 * workspace Issues `IssueDetail` component.
 */
export function TicketTaskDetail({
  taskId,
  ticket,
  mode = "page",
  onClose,
  className,
}: TicketTaskDetailProps) {
  const { t: tIssues } = useT("issues");
  const wsId = useWorkspaceId();
  const {
    canonicalId,
    issue,
    isResolving,
    notFound,
    loadFailed,
    isRetrying,
    retry,
  } = useCanonicalIssue(wsId, taskId);
  const { project } = useProjectWithWorkflow(wsId, issue?.project_id);
  useIssueRealtimeFallbackPolling(wsId, canonicalId);

  return (
    <div
      data-testid="ticket-task-detail"
      data-task-detail="independent"
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background",
        className,
      )}
    >
      <TaskDetailHeader
        mode={mode}
        issue={issue}
        projectTitle={project?.title}
        taskId={taskId}
        ticket={ticket}
        onClose={onClose}
      />

      {loadFailed ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-body text-muted-foreground">
            {tIssues(($) => $.detail.load_failed)}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRetrying}
            onClick={() => void retry()}
          >
            {isRetrying && <Spinner className="size-3.5" />}
            {tIssues(($) => $.detail.load_retry)}
          </Button>
        </div>
      ) : isResolving || (!issue && !notFound) ? (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      ) : notFound || !canonicalId || !issue ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <h2 className="text-title font-semibold text-foreground">
            {tIssues(($) => $.detail.not_found_title)}
          </h2>
          <p className="max-w-md text-body text-muted-foreground">
            {tIssues(($) => $.detail.not_found)}
          </p>
        </div>
      ) : (
        <TaskDetailContent issue={issue} wsId={wsId} ticket={ticket} />
      )}
    </div>
  );
}
