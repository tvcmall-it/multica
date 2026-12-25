"use client";

import type { ReactNode } from "react";
import {
  dateOnlyToLocalDate,
  formatDateOnly,
  isPastDateOnly,
} from "@multica/core/issues/date";
import { cn } from "@multica/ui/lib/utils";
import { DateOnlyPicker as MulticaDateOnlyPicker } from "../../common/date-only-picker";
import { useLocale } from "../../i18n";
import { PillButton } from "./pill-button";

/**
 * Ticket pill wrapper around Multica's shared DateOnlyPicker. Reuses the core
 * natural-language input, localized calendar, clear row and popover behaviour
 * while keeping the ticket pill trigger (property label + selected value).
 */
export function DateOnlyPicker({
  value,
  onChange,
  icon,
  label,
  placeholder,
  emptyLabel,
  highlightOverdue = false,
  minDate,
  showYear = false,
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
  /** Earliest selectable calendar day ("YYYY-MM-DD", inclusive). */
  minDate?: string;
  /** Include the year in the trigger's date label. */
  showYear?: boolean;
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const locale = useLocale();
  const date = dateOnlyToLocalDate(value);
  const overdue = highlightOverdue && isPastDateOnly(value);
  const trigger = (
    <>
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
    </>
  );

  return (
    <MulticaDateOnlyPicker
      value={value}
      onChange={onChange}
      icon={icon}
      placeholder={placeholder}
      emptyLabel={emptyLabel}
      highlightOverdue={highlightOverdue}
      minDate={minDate}
      showYear={showYear}
      align={align}
      trigger={trigger}
      triggerRender={<PillButton className={className} />}
    />
  );
}
