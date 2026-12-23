"use client";

import type { ComponentPropsWithRef } from "react";
import { X as XIcon } from "@multica/ui/icons";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { cn } from "@multica/ui/lib/utils";

// Copied from packages/views/common/pill-button.tsx. Kept local so the ticket
// surfaces can restyle without touching Multica issue pages.
const PILL_CHROME =
  "inline-flex h-[var(--button-height-xs)] items-center rounded-md border text-caption min-w-0 max-w-56 overflow-hidden transition-colors " +
  "[--avatar-slot-size:1rem] [&_[data-slot=label-chip]]:py-0";

export function PillButton({
  children,
  className,
  ...props
}: ComponentPropsWithRef<"button">) {
  return (
    <button
      type="button"
      className={cn(
        PILL_CHROME,
        "gap-1.5 px-2",
        "hover:bg-accent/60 cursor-pointer",
        "data-popup-open:bg-accent data-popup-open:text-accent-foreground",
        "disabled:cursor-not-allowed disabled:hover:bg-transparent",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function ClearablePillButton({
  children,
  className,
  onClear,
  clearLabel,
  disabled,
  ...props
}: ComponentPropsWithRef<"button"> & {
  onClear?: (() => void) | undefined;
  clearLabel?: string;
}) {
  const clearable = !!onClear && !disabled;
  return (
    <span
      className={cn(
        PILL_CHROME,
        !disabled && "hover:bg-accent/60",
        "has-[[data-popup-open]]:bg-accent has-[[data-popup-open]]:text-accent-foreground",
        className,
      )}
    >
      <button
        type="button"
        disabled={disabled}
        className={cn(
          "flex h-full min-w-0 items-center gap-1.5 overflow-hidden pl-2 cursor-pointer",
          clearable ? "pr-1" : "pr-2",
          "disabled:cursor-not-allowed",
        )}
        {...props}
      >
        {children}
      </button>
      {clearable && (
        <TooltipHint label={clearLabel}>
          <button
            type="button"
            aria-label={clearLabel}
            onClick={(e) => {
              e.stopPropagation();
              onClear?.();
            }}
            className="flex h-full items-center pr-1.5 pl-0.5 text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3" />
          </button>
        </TooltipHint>
      )}
    </span>
  );
}
