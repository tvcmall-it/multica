"use client";

import type { ComponentProps } from "react";
import { ArrowUpDown } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Toggle } from "@multica/ui/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@multica/ui/components/ui/tooltip";

// Copied from packages/views/issues/components/display-parts.tsx.
export function DisplayChip({ className, ...props }: ComponentProps<typeof Toggle>) {
  return (
    <Toggle
      size="sm"
      variant="outline"
      className={cn(
        "h-6 max-w-40 gap-1.5 rounded-md px-2 text-caption text-muted-foreground hover:border-foreground/25 hover:bg-transparent hover:text-foreground aria-pressed:border-transparent aria-pressed:bg-display-chip-pressed aria-pressed:text-display-chip-pressed-foreground aria-pressed:hover:bg-display-chip-pressed/70",
        className,
      )}
      {...props}
    />
  );
}

export function SortDirectionButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            className="text-muted-foreground"
            onClick={onClick}
            aria-label={label}
          >
            <ArrowUpDown className="size-3.5" />
          </Button>
        }
      />
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
