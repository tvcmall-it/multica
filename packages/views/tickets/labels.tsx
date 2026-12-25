"use client";

import { useMemo, type ReactNode } from "react";
import { ActorAvatar } from "@multica/ui/components/common/actor-avatar";
import type { AvatarSize } from "@multica/ui/lib/avatar-size";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { listMembers } from "./permissions-data";
import type {
  IssueRole,
  IssueStatus,
  IssueSyncStatus,
  PlanStatus,
  PlanType,
  ReleaseEnvironment,
  ReleaseStatus,
  RunStatus,
  TicketPriority,
  TicketSource,
  TicketStatus,
  TicketType,
  VersionStatus,
} from "./types";

const CX = 7;
const CY = 7;
const OUTER_R = 6;
const FILL_R = 3.5;

function piePath(cx: number, cy: number, r: number, progress: number): string {
  const angle = 2 * Math.PI * progress;
  const endX = cx + r * Math.sin(angle);
  const endY = cy - r * Math.cos(angle);
  const largeArc = progress > 0.5 ? 1 : 0;
  return `M${cx},${cy} L${cx},${cy - r} A${r},${r} 0 ${largeArc},1 ${endX},${endY} Z`;
}

// Copied from packages/views/issues/components/status-icon.tsx and adapted to
// the ticket lifecycle states.
function ProgressCircle({
  progress,
  children,
}: {
  progress: number;
  children?: ReactNode;
}) {
  return (
    <>
      <circle
        cx={CX}
        cy={CY}
        r={OUTER_R}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeDasharray="3.14 0"
        strokeDashoffset={-0.7}
      />
      {progress === 1 ? (
        <circle cx={CX} cy={CY} r={OUTER_R} fill="currentColor" />
      ) : progress > 0 ? (
        <path d={piePath(CX, CY, FILL_R, progress)} fill="currentColor" />
      ) : null}
      {children}
    </>
  );
}

function DotsRing() {
  const count = 16;
  const dotR = 0.55;
  return (
    <g>
      {Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
        return (
          <circle
            key={i}
            cx={CX + OUTER_R * Math.cos(angle)}
            cy={CY + OUTER_R * Math.sin(angle)}
            r={dotR}
            fill="currentColor"
          />
        );
      })}
    </g>
  );
}

function CheckGlyph() {
  return (
    <path
      d="M10.951 4.24896C11.283 4.58091 11.283 5.11909 10.951 5.45104L5.95104 10.451C5.61909 10.783 5.0809 10.783 4.74896 10.451L2.74896 8.45104C2.41701 8.11909 2.41701 7.5809 2.74896 7.24896C3.0809 6.91701 3.61909 6.91701 3.95104 7.24896L5.35 8.64792L9.74896 4.24896C10.0809 3.91701 10.6191 3.91701 10.951 4.24896Z"
      fill="var(--background)"
      stroke="none"
    />
  );
}

function XGlyph() {
  return (
    <path
      d="M5 5 L9 9 M9 5 L5 9"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
    />
  );
}

const STATUS_COLOR: Record<TicketStatus, string> = {
  pending: "text-info",
  needs_info: "text-warning",
  accepted: "text-brand",
  scheduled: "text-chart-1",
  in_progress: "text-info",
  launched: "text-success",
  deferred: "text-muted-foreground",
};

export function TicketStatusIcon({
  status,
  className,
}: {
  status: TicketStatus;
  className?: string;
}) {
  let glyph: ReactNode;
  switch (status) {
    case "pending":
      glyph = <ProgressCircle progress={0} />;
      break;
    case "needs_info":
      glyph = (
        <ProgressCircle progress={0}>
          <path
            d={`M${CX} ${CY - FILL_R + 0.75}V${CY + 0.75}`}
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
          />
          <circle cx={CX} cy={CY + FILL_R - 0.4} r={0.85} fill="currentColor" />
        </ProgressCircle>
      );
      break;
    case "accepted":
      glyph = <ProgressCircle progress={0.25} />;
      break;
    case "scheduled":
      glyph = <DotsRing />;
      break;
    case "in_progress":
      glyph = <ProgressCircle progress={0.5} />;
      break;
    case "launched":
      glyph = (
        <ProgressCircle progress={1}>
          <CheckGlyph />
        </ProgressCircle>
      );
      break;
    case "deferred":
      glyph = (
        <ProgressCircle progress={0}>
          <line
            x1={CX + FILL_R * Math.cos(Math.PI * 0.75)}
            y1={CY - FILL_R * Math.sin(Math.PI * 0.75)}
            x2={CX + FILL_R * Math.cos(-Math.PI * 0.25)}
            y2={CY - FILL_R * Math.sin(-Math.PI * 0.25)}
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
          />
        </ProgressCircle>
      );
      break;
    default:
      glyph = <ProgressCircle progress={0} />;
  }
  return (
    <svg
      data-mc="status-icon"
      data-status={status}
      viewBox="0 0 14 14"
      aria-hidden="true"
      className={cn("size-3.5 shrink-0", STATUS_COLOR[status], className)}
    >
      {glyph}
    </svg>
  );
}

const PRIORITY_CONFIG: Record<
  TicketPriority,
  { bars: number; color: string }
> = {
  p0: { bars: 4, color: "text-priority-urgent" },
  p1: { bars: 3, color: "text-priority-high" },
  p2: { bars: 2, color: "text-priority-medium" },
  p3: { bars: 1, color: "text-priority-low" },
};

const BAR_HEIGHTS = [6, 9, 12];

// Copied from packages/views/issues/components/priority-icon.tsx.
export function PriorityIcon({
  priority,
  className = "",
  inheritColor = false,
}: {
  priority: TicketPriority;
  className?: string;
  inheritColor?: boolean;
}) {
  const cfg = PRIORITY_CONFIG[priority];
  if (!cfg) return null;
  if (priority === "p0") {
    return (
      <svg
        data-mc="priority-icon"
        viewBox="0 0 16 16"
        className={cn("size-3.5 shrink-0", !inheritColor && cfg.color, className)}
        fill="none"
        aria-hidden="true"
      >
        <rect x="2" y="2" width="12" height="12" rx="3" fill="currentColor" />
        <line
          x1="8"
          y1="5"
          x2="8"
          y2="8.6"
          stroke="var(--background)"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <circle cx="8" cy="11" r="0.95" fill="var(--background)" />
      </svg>
    );
  }
  const filled = Math.min(cfg.bars, 3);
  return (
    <svg
      data-mc="priority-icon"
      viewBox="0 0 16 16"
      className={cn("size-3.5 shrink-0", !inheritColor && cfg.color, className)}
      fill="currentColor"
      aria-hidden="true"
    >
      {BAR_HEIGHTS.map((height, i) => (
        <rect
          key={i}
          x={2 + i * 4.25}
          y={14 - height}
          width="3.5"
          height={height}
          rx="1"
          opacity={i < filled ? 1 : 0.35}
        />
      ))}
    </svg>
  );
}

const ISSUE_STATUS_COLOR: Record<IssueStatus, string> = {
  todo: "text-muted-foreground",
  in_progress: "text-info",
  in_review: "text-chart-2",
  done: "text-success",
  cancelled: "text-faint-foreground",
};

export function IssueStatusIcon({
  status,
  className,
}: {
  status: IssueStatus;
  className?: string;
}) {
  let glyph: ReactNode;
  switch (status) {
    case "in_progress":
      glyph = <ProgressCircle progress={0.5} />;
      break;
    case "in_review":
      glyph = <ProgressCircle progress={0.75} />;
      break;
    case "done":
      glyph = (
        <ProgressCircle progress={1}>
          <CheckGlyph />
        </ProgressCircle>
      );
      break;
    case "cancelled":
      glyph = (
        <ProgressCircle progress={0}>
          <XGlyph />
        </ProgressCircle>
      );
      break;
    default:
      glyph = <ProgressCircle progress={0} />;
  }
  return (
    <svg
      data-mc="status-icon"
      data-status={status}
      viewBox="0 0 14 14"
      aria-hidden="true"
      className={cn("size-3.5 shrink-0", ISSUE_STATUS_COLOR[status], className)}
    >
      {glyph}
    </svg>
  );
}

const BADGE_TONE: Record<string, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  info: "border-info/25 bg-info/10 text-info",
  warning: "border-warning/25 bg-warning/10 text-warning",
  brand: "border-brand/25 bg-brand/10 text-brand",
  success: "border-success/25 bg-success/10 text-success",
  danger: "border-destructive/25 bg-destructive/10 text-destructive",
  muted: "border-border bg-surface-hover text-muted-foreground",
};

export function StatusBadge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: keyof typeof BADGE_TONE;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 w-fit shrink-0 items-center gap-1.5 rounded-full border px-2 text-caption font-medium whitespace-nowrap",
        BADGE_TONE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export const VERSION_TONE: Record<VersionStatus, keyof typeof BADGE_TONE> = {
  planning: "neutral",
  active: "info",
  ready: "brand",
  released: "success",
  cancelled: "muted",
};

export const PLAN_TONE: Record<PlanStatus, keyof typeof BADGE_TONE> = {
  draft: "neutral",
  approved: "info",
  active: "brand",
  completed: "success",
  cancelled: "muted",
};

export const RELEASE_TONE: Record<ReleaseStatus, keyof typeof BADGE_TONE> = {
  draft: "neutral",
  pending: "warning",
  deploying: "info",
  succeeded: "success",
  failed: "danger",
  rolled_back: "muted",
};

export const RUN_TONE: Record<RunStatus, keyof typeof BADGE_TONE> = {
  queued: "neutral",
  running: "info",
  succeeded: "success",
  failed: "danger",
};

export function useTicketLabels() {
  const { t } = useT("tickets");
  return useMemo(
    () => ({
      status: {
        pending: t(($) => $.status.pending),
        needs_info: t(($) => $.status.needs_info),
        accepted: t(($) => $.status.accepted),
        scheduled: t(($) => $.status.scheduled),
        in_progress: t(($) => $.status.in_progress),
        launched: t(($) => $.status.launched),
        deferred: t(($) => $.status.deferred),
      } satisfies Record<TicketStatus, string>,
      statusDesc: {
        pending: t(($) => $.status_desc.pending),
        needs_info: t(($) => $.status_desc.needs_info),
        accepted: t(($) => $.status_desc.accepted),
        scheduled: t(($) => $.status_desc.scheduled),
        in_progress: t(($) => $.status_desc.in_progress),
        launched: t(($) => $.status_desc.launched),
        deferred: t(($) => $.status_desc.deferred),
      } satisfies Record<TicketStatus, string>,
      priority: {
        p0: t(($) => $.priority.p0),
        p1: t(($) => $.priority.p1),
        p2: t(($) => $.priority.p2),
        p3: t(($) => $.priority.p3),
      } satisfies Record<TicketPriority, string>,
      type: {
        feature: t(($) => $.type.feature),
        bug: t(($) => $.type.bug),
        improvement: t(($) => $.type.improvement),
        tech_debt: t(($) => $.type.tech_debt),
        research: t(($) => $.type.research),
        task: t(($) => $.type.task),
      } satisfies Record<TicketType, string>,
      source: {
        business: t(($) => $.source.business),
        product: t(($) => $.source.product),
        developer: t(($) => $.source.developer),
        customer: t(($) => $.source.customer),
        system: t(($) => $.source.system),
      } satisfies Record<TicketSource, string>,
      issueStatus: {
        todo: t(($) => $.issue_status.todo),
        in_progress: t(($) => $.issue_status.in_progress),
        in_review: t(($) => $.issue_status.in_review),
        done: t(($) => $.issue_status.done),
        cancelled: t(($) => $.issue_status.cancelled),
      } satisfies Record<IssueStatus, string>,
      issueRole: {
        development: t(($) => $.issue_role.development),
        testing: t(($) => $.issue_role.testing),
        review: t(($) => $.issue_role.review),
        fix: t(($) => $.issue_role.fix),
        other: t(($) => $.issue_role.other),
      } satisfies Record<IssueRole, string>,
      runStatus: {
        queued: t(($) => $.run_status.queued),
        running: t(($) => $.run_status.running),
        succeeded: t(($) => $.run_status.succeeded),
        failed: t(($) => $.run_status.failed),
      } satisfies Record<RunStatus, string>,
      syncStatus: {
        synced: t(($) => $.sync_status.synced),
        pending: t(($) => $.sync_status.pending),
        failed: t(($) => $.sync_status.failed),
      } satisfies Record<IssueSyncStatus, string>,
      versionStatus: {
        planning: t(($) => $.version_status.planning),
        active: t(($) => $.version_status.active),
        ready: t(($) => $.version_status.ready),
        released: t(($) => $.version_status.released),
        cancelled: t(($) => $.version_status.cancelled),
      } satisfies Record<VersionStatus, string>,
      planStatus: {
        draft: t(($) => $.plan_status.draft),
        approved: t(($) => $.plan_status.approved),
        active: t(($) => $.plan_status.active),
        completed: t(($) => $.plan_status.completed),
        cancelled: t(($) => $.plan_status.cancelled),
      } satisfies Record<PlanStatus, string>,
      planType: {
        monthly: t(($) => $.plan_type.monthly),
        quarterly: t(($) => $.plan_type.quarterly),
      } satisfies Record<PlanType, string>,
      releaseStatus: {
        draft: t(($) => $.release_status.draft),
        pending: t(($) => $.release_status.pending),
        deploying: t(($) => $.release_status.deploying),
        succeeded: t(($) => $.release_status.succeeded),
        failed: t(($) => $.release_status.failed),
        rolled_back: t(($) => $.release_status.rolled_back),
      } satisfies Record<ReleaseStatus, string>,
      environment: {
        staging: t(($) => $.environment.staging),
        production: t(($) => $.environment.production),
      } satisfies Record<ReleaseEnvironment, string>,
    }),
    [t],
  );
}

function avatarInitials(name: string): string {
  const trimmed = name.trim();
  if (/^[\u4e00-\u9fff]/.test(trimmed)) return trimmed.slice(0, 1);
  return trimmed
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

/**
 * Ticket-side alias over Multica's shared ActorAvatar. Member avatars resolve
 * the Multica user's avatar_url from ticket members (which mirrors
 * public.user) when not supplied; agents, squads, system and fallback initials
 * use the same base component as Issues.
 */
export function InitialAvatar({
  name,
  avatarUrl,
  size = "sm",
  kind = "member",
  className,
}: {
  name: string;
  avatarUrl?: string;
  size?: AvatarSize;
  kind?: "member" | "agent" | "squad" | "system";
  className?: string;
}) {
  const member = listMembers().find(
    (item) =>
      item.name === name ||
      item.email === name ||
      item.id === name ||
      item.userId === name,
  );
  const resolvedAvatar = avatarUrl || member?.avatarUrl || "";
  return (
    <ActorAvatar
      name={name}
      initials={avatarInitials(name)}
      avatarUrl={resolvedAvatar || null}
      isAgent={kind === "agent"}
      isSquad={kind === "squad"}
      isSystem={kind === "system"}
      size={size}
      className={className}
    />
  );
}
