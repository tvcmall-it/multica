"use client";

import { useState, type KeyboardEvent } from "react";
import {
  Archive,
  CheckCircle2,
  CircleDot,
  Search,
  X,
} from "@multica/ui/icons";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { isImeComposing } from "@multica/core/utils";
import { useT } from "../../i18n";
import { FILTER_ITEM_CLASS, HoverCheck } from "../../common/hover-check";
import { CollectionFilterButton } from "../../layout/collection-page";
import type { TicketSurveyRecordDTO, TicketSurveyStatus } from "../api";

export const SURVEY_STATUS_VALUES: TicketSurveyStatus[] = [
  "collecting",
  "collected",
  "archived",
];

export function surveyRecordStatus(
  record: TicketSurveyRecordDTO,
): TicketSurveyStatus {
  if (
    record.status === "collecting" ||
    record.status === "collected" ||
    record.status === "archived"
  ) {
    return record.status;
  }
  return record.completed ? "collected" : "collecting";
}

function stopMenuSearchKeys(event: KeyboardEvent) {
  if (isImeComposing(event)) {
    event.stopPropagation();
    return;
  }
  if (["Escape", "Tab", "ArrowDown", "ArrowUp"].includes(event.key)) return;
  event.stopPropagation();
}

function SurveyStatusIcon({ status }: { status: TicketSurveyStatus }) {
  if (status === "collected") {
    return <CheckCircle2 className="size-3.5 shrink-0 text-brand" />;
  }
  if (status === "archived") {
    return <Archive className="size-3.5 shrink-0 text-muted-foreground" />;
  }
  return <CircleDot className="size-3.5 shrink-0 text-warning" />;
}

export function SurveyStatusFilterMenu({
  records,
  value,
  onChange,
}: {
  records: readonly TicketSurveyRecordDTO[];
  value: readonly TicketSurveyStatus[];
  onChange: (next: TicketSurveyStatus[]) => void;
}) {
  const { t } = useT("tickets");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const fieldLabel = t(($) => $.survey_info.filter_status);

  const labelFor = (status: TicketSurveyStatus): string => {
    switch (status) {
      case "collected":
        return t(($) => $.survey_info.status_collected);
      case "archived":
        return t(($) => $.survey_info.status_archived);
      default:
        return t(($) => $.survey_info.status_collecting);
    }
  };

  const options = SURVEY_STATUS_VALUES.map((status) => ({
    value: status,
    label: labelFor(status),
    count: records.filter((record) => surveyRecordStatus(record) === status).length,
  }));
  const selectedLabels = value.map(labelFor);
  const toggle = (status: TicketSurveyStatus) => {
    onChange(
      value.includes(status)
        ? value.filter((item) => item !== status)
        : [...value, status],
    );
  };

  const fieldMatches = !query || fieldLabel.toLowerCase().includes(query);
  const valueHits = query
    ? options.filter(
        (option) =>
          option.label.toLowerCase().includes(query) ||
          option.value.toLowerCase().includes(query),
      )
    : [];

  const fieldSubmenu = (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <CircleDot className="size-3.5" />
        <span className="flex-1">{fieldLabel}</span>
        {selectedLabels.length > 0 && (
          <span className="ml-3 flex min-w-0 items-center gap-1 text-caption">
            <span className="shrink-0 text-muted-foreground">
              {t(($) => $.filters.operator_is)}
            </span>
            <span className="max-w-40 truncate font-medium text-primary">
              {selectedLabels.join("、")}
            </span>
          </span>
        )}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-auto min-w-52 p-1">
        {options.map((option) => {
          const checked = value.includes(option.value);
          return (
            <DropdownMenuCheckboxItem
              key={option.value}
              checked={checked}
              onCheckedChange={() => toggle(option.value)}
              className={FILTER_ITEM_CLASS}
            >
              <HoverCheck checked={checked} />
              <SurveyStatusIcon status={option.value} />
              <span className="truncate">{option.label}</span>
              {option.count > 0 && (
                <span className="ml-auto text-caption text-muted-foreground">
                  {option.count}
                </span>
              )}
            </DropdownMenuCheckboxItem>
          );
        })}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );

  const triggerLabel =
    value.length > 0
      ? t(($) => $.filters.active_count, { count: value.length })
      : t(($) => $.filters.tooltip);
  const trigger = (
    <CollectionFilterButton
      count={value.length}
      label={triggerLabel}
      aria-label={triggerLabel}
    />
  );

  return (
    <DropdownMenu
      onOpenChange={(next) => {
        if (!next) setSearch("");
      }}
    >
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="start" className="w-auto min-w-64 p-0">
        <div
          data-filter-search
          className="flex items-center gap-1.5 border-b border-foreground/5 px-2.5 py-2"
        >
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={stopMenuSearchKeys}
            placeholder={t(($) => $.filters.search_placeholder)}
            aria-label={t(($) => $.filters.search_placeholder)}
            className="w-full bg-transparent text-body outline-none placeholder:text-muted-foreground"
            autoFocus
          />
        </div>
        <div className="max-h-[min(70vh,36rem)] overflow-x-hidden overflow-y-auto p-1">
          {query ? (
            <>
              {fieldMatches && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    {t(($) => $.filters.search_fields)}
                  </DropdownMenuLabel>
                  {fieldSubmenu}
                </DropdownMenuGroup>
              )}
              {fieldMatches && valueHits.length > 0 && <DropdownMenuSeparator />}
              {valueHits.length > 0 && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    {t(($) => $.filters.search_values)}
                  </DropdownMenuLabel>
                  {valueHits.map((option) => {
                    const checked = value.includes(option.value);
                    return (
                      <DropdownMenuCheckboxItem
                        key={option.value}
                        checked={checked}
                        onCheckedChange={() => toggle(option.value)}
                        className={FILTER_ITEM_CLASS}
                      >
                        <HoverCheck checked={checked} />
                        <span className="shrink-0 text-muted-foreground">
                          {fieldLabel}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {t(($) => $.filters.operator_is)}
                        </span>
                        <SurveyStatusIcon status={option.value} />
                        <span className="truncate">{option.label}</span>
                      </DropdownMenuCheckboxItem>
                    );
                  })}
                </DropdownMenuGroup>
              )}
              {!fieldMatches && valueHits.length === 0 && (
                <div className="px-2 py-3 text-center text-body text-muted-foreground">
                  {t(($) => $.filters.no_results)}
                </div>
              )}
            </>
          ) : (
            <>
              {value.length > 0 ? (
                <>
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>
                      {t(($) => $.filters.active_section)}
                    </DropdownMenuLabel>
                    {fieldSubmenu}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => onChange([])}>
                    <X className="size-3.5" />
                    {t(($) => $.filters.reset)}
                  </DropdownMenuItem>
                </>
              ) : (
                fieldSubmenu
              )}
            </>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
