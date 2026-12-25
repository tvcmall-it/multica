"use client";

import type { ComponentPropsWithRef } from "react";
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
