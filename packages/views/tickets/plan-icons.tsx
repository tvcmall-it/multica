"use client";

import { cn } from "@multica/ui/lib/utils";
import type { PlanStatus, PlanType } from "./types";

function CalendarFrame({ children }: { children?: React.ReactNode }) {
  return (
    <>
      <path
        d="M2 5.25C2 3.7 2 2.93 2.48 2.45C2.96 1.97 3.73 1.97 5.25 1.97H8.75C10.27 1.97 11.04 1.97 11.52 2.45C12 2.93 12 3.7 12 5.25V8.75C12 10.27 12 11.04 11.52 11.52C11.04 12 10.27 12 8.75 12H5.25C3.73 12 2.96 12 2.48 11.52C2 11.04 2 10.27 2 8.75V5.25Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M4.5 1.2V3.1M9.5 1.2V3.1M2.25 5H11.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {children}
    </>
  );
}

/** Distinct calendar glyphs for monthly vs quarterly planning periods. */
export function PlanTypeIcon({
  type,
  className,
}: {
  type: PlanType;
  className?: string;
}) {
  return (
    <svg
      data-mc="status-icon"
      data-status={`plan-type:${type}`}
      viewBox="0 0 14 14"
      aria-hidden="true"
      className={cn("size-3.5 shrink-0 text-muted-foreground", className)}
    >
      <CalendarFrame>
        {type === "monthly" ? (
          <circle cx="7" cy="8.4" r="1.65" fill="currentColor" />
        ) : (
          <>
            <circle cx="4.65" cy="8.4" r="1.1" fill="currentColor" />
            <circle cx="7" cy="8.4" r="1.1" fill="currentColor" />
            <circle cx="9.35" cy="8.4" r="1.1" fill="currentColor" />
          </>
        )}
      </CalendarFrame>
    </svg>
  );
}

const PLAN_STATUS_COLOR: Record<PlanStatus, string> = {
  draft: "text-muted-foreground",
  approved: "text-info",
  active: "text-brand",
  completed: "text-success",
  cancelled: "text-faint-foreground",
};

function CheckGlyph() {
  return (
    <path
      d="M4.45 7.15L6.25 8.95L9.65 5.25"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

/** Plan lifecycle glyphs following the same 14px ring language as ticket/issue status icons. */
export function PlanStatusIcon({
  status,
  className,
}: {
  status: PlanStatus;
  className?: string;
}) {
  return (
    <svg
      data-mc="status-icon"
      data-status={`plan:${status}`}
      viewBox="0 0 14 14"
      aria-hidden="true"
      className={cn("size-3.5 shrink-0", PLAN_STATUS_COLOR[status], className)}
    >
      {status === "draft" && (
        <>
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeDasharray="1.7 2.2"
            strokeLinecap="round"
          />
          <circle cx="7" cy="7" r="1.3" fill="currentColor" opacity="0.7" />
        </>
      )}
      {status === "approved" && (
        <>
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <CheckGlyph />
        </>
      )}
      {status === "active" && (
        <>
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M5.85 4.85L9.55 7L5.85 9.15V4.85Z" fill="currentColor" />
        </>
      )}
      {status === "completed" && (
        <>
          <circle cx="7" cy="7" r="5.5" fill="currentColor" />
          <path
            d="M4.45 7.15L6.25 8.95L9.65 5.25"
            fill="none"
            stroke="var(--background)"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {status === "cancelled" && (
        <>
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path
            d="M5 5L9 9M9 5L5 9"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}
