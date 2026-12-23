"use client";

import { useState, type ReactNode } from "react";
import {
  toDateOnly,
  dateOnlyToLocalDate,
  formatDateOnly,
  isPastDateOnly,
} from "@multica/core/issues/date";
import { Check } from "@multica/ui/icons";
import { LazyCalendar } from "@multica/ui/components/ui/lazy-calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import { cn } from "@multica/ui/lib/utils";
import { useLocale } from "../../i18n";
import { PillButton } from "./pill-button";

/**
 * Calendar-day picker adapted from packages/views/common/date-only-picker.tsx.
 * Keeps the same empty-value row above the calendar and the shared
 * LazyCalendar so the ticket surfaces match Multica's issue date pickers.
 */
export function DateOnlyPicker({
  value,
  onChange,
  icon,
  label,
  placeholder,
  emptyLabel,
  highlightOverdue = false,
  align = "start",
  className,
}: {
  /** Selected calendar day ("YYYY-MM-DD") or null. */
  value: string | null;
  onChange: (value: string | null) => void;
  icon: ReactNode;
  /** Optional property label shown before the value in the trigger pill. */
  label?: string;
  /** Placeholder shown when no date is set. */
  placeholder: string;
  /** Label of the empty-value row at the top of the popover. */
  emptyLabel: string;
  /** Paint the value with text-destructive when it is in the past. */
  highlightOverdue?: boolean;
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const date = dateOnlyToLocalDate(value);
  const overdue = highlightOverdue && isPastDateOnly(value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <PillButton className={className}>
            {icon}
            {date ? (
              <>
                {label && (
                  <span className="shrink-0 text-muted-foreground">{label}</span>
                )}
                <span className={cn("truncate", overdue && "text-destructive")}>
                  {formatDateOnly(value, { month: "short", day: "numeric" }, locale) || value}
                </span>
              </>
            ) : (
              <span className="truncate text-muted-foreground">
                {label ?? placeholder}
              </span>
            )}
          </PillButton>
        }
      />
      <PopoverContent className="w-auto p-0" align={align}>
        <button
          type="button"
          onClick={() => {
            onChange(null);
            setOpen(false);
          }}
          className="flex w-full items-center gap-3 border-b px-3 py-2 text-left text-body transition-colors hover:bg-accent"
        >
          <span className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground">
            {emptyLabel}
          </span>
          <Check
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-muted-foreground",
              date && "invisible",
            )}
          />
        </button>
        <LazyCalendar
          mode="single"
          selected={date}
          defaultMonth={date}
          onSelect={(next: Date | undefined) => {
            onChange(next ? toDateOnly(next) : null);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
