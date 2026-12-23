"use client";

import type { ReactNode } from "react";
import { ChevronRight } from "@multica/ui/icons";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { Collapsible, CollapsibleContent } from "@multica/ui/components/ui/collapsible";
import { cn } from "@multica/ui/lib/utils";

// Copied from packages/views/issues/components/issue-sidebar-section.tsx.
export function TicketSidebarSectionHeader({
  title,
  open,
  onOpenChange,
  count,
  countWhenOpen = false,
  actions,
  status,
  id,
  collapsible = true,
}: {
  title: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  collapsible?: boolean;
  count?: number;
  countWhenOpen?: boolean;
  actions?: ReactNode;
  status?: ReactNode;
  id?: string;
}) {
  const showCount = count !== undefined && count > 0 && (!open || countWhenOpen);
  return (
    <div data-slot="issue-sidebar-section-header" className="mb-1 flex min-w-0 items-center gap-1 pr-2.5 pl-2">
      {collapsible ? (
        <Button
          id={id}
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
          className={cn(
            "min-w-0 flex-1 shrink justify-start px-[7px] font-medium aria-expanded:bg-transparent active:not-aria-[haspopup]:translate-y-0",
            !open && "text-muted-foreground",
          )}
        >
          <span className="truncate">{title}</span>
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "!size-3 shrink-0 text-faint-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
          {showCount && (
            <>
              {" "}
              <span className="shrink-0 rounded-xs bg-muted px-1 text-micro font-medium tabular-nums text-muted-foreground">
                {count}
              </span>
            </>
          )}
        </Button>
      ) : (
        <div
          id={id}
          className={cn(
            buttonVariants({ variant: "ghost", size: "sm" }),
            "min-w-0 flex-1 shrink justify-start px-[7px] font-medium hover:bg-transparent dark:hover:bg-transparent",
          )}
        >
          <span className="truncate">{title}</span>
        </div>
      )}
      {status}
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  );
}

export function TicketSidebarCollapsible({
  open,
  children,
  className,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Collapsible open={open}>
      <CollapsibleContent className={cn(className)}>{children}</CollapsibleContent>
    </Collapsible>
  );
}

export function TicketSidebarPropertyGrid({
  children,
  sizerLabels,
}: {
  children: ReactNode;
  sizerLabels?: readonly string[];
}) {
  const sized = !!sizerLabels?.length;
  return (
    <div
      className={cn(
        "grid grid-cols-[fit-content(min(44%,11rem))_minmax(0,1fr)] gap-x-2 px-4",
        sized ? "[&>:not(:first-child,:last-child)]:mb-1" : "gap-y-1",
      )}
    >
      {sized && (
        <div aria-hidden="true" className="invisible col-start-1 h-0 overflow-hidden text-label">
          {sizerLabels.map((label) => (
            <div
              key={label}
              data-label={label}
              className="whitespace-nowrap before:content-[attr(data-label)]"
            />
          ))}
        </div>
      )}
      {children}
    </div>
  );
}

export function PropRow({
  label,
  children,
  interactive = true,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  interactive?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "-mx-2 col-span-2 grid min-h-8 grid-cols-subgrid items-start rounded-md px-2",
        interactive && "transition-colors hover:bg-accent/50",
        className,
      )}
    >
      <span className="flex min-h-8 min-w-0 items-center gap-1.5 text-label text-muted-foreground">
        {label}
      </span>
      <div className="flex min-h-8 min-w-0 items-center gap-1.5 truncate text-label">
        {children}
      </div>
    </div>
  );
}
