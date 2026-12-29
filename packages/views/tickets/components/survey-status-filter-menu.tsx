"use client";

import { useState, type KeyboardEvent, type ReactNode } from "react";
import {
  Archive,
  CheckCircle2,
  CircleDot,
  CircleUser,
  FolderKanban,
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

const NONE_VALUE = "__none__";

type FilterDimension = {
  key: "status" | "project" | "owner";
  label: string;
  icon: ReactNode;
  options: Array<{
    value: string;
    label: string;
    count: number;
    icon?: ReactNode;
  }>;
  selected: readonly string[];
  toggle: (value: string) => void;
};

export function SurveyStatusFilterMenu({
  records,
  value,
  onChange,
  projectValue = [],
  onProjectChange,
  ownerValue = [],
  onOwnerChange,
}: {
  records: readonly TicketSurveyRecordDTO[];
  value: readonly TicketSurveyStatus[];
  onChange: (next: TicketSurveyStatus[]) => void;
  projectValue?: readonly string[];
  onProjectChange?: (next: string[]) => void;
  ownerValue?: readonly string[];
  onOwnerChange?: (next: string[]) => void;
}) {
  const { t } = useT("tickets");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();

  const labelForStatus = (status: TicketSurveyStatus): string => {
    switch (status) {
      case "collected":
        return t(($) => $.survey_info.status_collected);
      case "archived":
        return t(($) => $.survey_info.status_archived);
      default:
        return t(($) => $.survey_info.status_collecting);
    }
  };

  const projectValueOf = (record: TicketSurveyRecordDTO): string =>
    record.project_id?.trim() ||
    record.project_name?.trim() ||
    NONE_VALUE;
  const projectLabelOf = (record: TicketSurveyRecordDTO): string =>
    record.project_name?.trim() ||
    record.project_id?.trim() ||
    t(($) => $.common.no_project);
  const ownerValueOf = (record: TicketSurveyRecordDTO): string =>
    record.owner_name?.trim() || NONE_VALUE;
  const ownerLabelOf = (record: TicketSurveyRecordDTO): string =>
    record.owner_name?.trim() || t(($) => $.common.unassigned);

  const toggle = <T extends string>(
    current: readonly T[],
    item: T,
    commit: (next: T[]) => void,
  ) => {
    commit(
      current.includes(item)
        ? current.filter((entry) => entry !== item)
        : [...current, item],
    );
  };

  const projectRecords = new Map<string, string>();
  for (const record of records) {
    const key = projectValueOf(record);
    if (!projectRecords.has(key)) projectRecords.set(key, projectLabelOf(record));
  }
  const ownerRecords = new Map<string, string>();
  for (const record of records) {
    const key = ownerValueOf(record);
    if (!ownerRecords.has(key)) ownerRecords.set(key, ownerLabelOf(record));
  }

  const dimensions: FilterDimension[] = [
    {
      key: "status",
      label: t(($) => $.survey_info.filter_status),
      icon: <CircleDot className="size-3.5" />,
      options: SURVEY_STATUS_VALUES.map((status) => ({
        value: status,
        label: labelForStatus(status),
        count: records.filter(
          (record) => surveyRecordStatus(record) === status,
        ).length,
        icon: <SurveyStatusIcon status={status} />,
      })),
      selected: value,
      toggle: (status) =>
        toggle(value, status as TicketSurveyStatus, onChange),
    },
  ];

  if (onProjectChange) {
    dimensions.push({
      key: "project",
      label: t(($) => $.survey_info.filter_project),
      icon: <FolderKanban className="size-3.5" />,
      options: Array.from(projectRecords.entries()).map(([project, label]) => ({
        value: project,
        label,
        count: records.filter(
          (record) => projectValueOf(record) === project,
        ).length,
      })),
      selected: projectValue,
      toggle: (project) => toggle(projectValue, project, onProjectChange),
    });
  }
  if (onOwnerChange) {
    dimensions.push({
      key: "owner",
      label: t(($) => $.survey_info.filter_owner),
      icon: <CircleUser className="size-3.5" />,
      options: Array.from(ownerRecords.entries()).map(([owner, label]) => ({
        value: owner,
        label,
        count: records.filter((record) => ownerValueOf(record) === owner).length,
      })),
      selected: ownerValue,
      toggle: (owner) => toggle(ownerValue, owner, onOwnerChange),
    });
  }

  const activeCount =
    value.length + projectValue.length + ownerValue.length;
  const renderFieldSubmenu = (dimension: FilterDimension) => {
    const selectedLabels = dimension.selected.map(
      (selected) =>
        dimension.options.find((option) => option.value === selected)?.label ??
        selected,
    );
    return (
      <DropdownMenuSub key={dimension.key}>
        <DropdownMenuSubTrigger>
          {dimension.icon}
          <span className="flex-1">{dimension.label}</span>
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
          {dimension.options.length === 0 ? (
            <div className="px-2 py-3 text-center text-body text-muted-foreground">
              {t(($) => $.filters.no_results)}
            </div>
          ) : (
            dimension.options.map((option) => {
              const checked = dimension.selected.includes(option.value);
              return (
                <DropdownMenuCheckboxItem
                  key={option.value}
                  checked={checked}
                  onCheckedChange={() => dimension.toggle(option.value)}
                  className={FILTER_ITEM_CLASS}
                >
                  <HoverCheck checked={checked} />
                  {option.icon}
                  <span className="truncate">{option.label}</span>
                  {option.count > 0 && (
                    <span className="ml-auto text-caption text-muted-foreground">
                      {option.count}
                    </span>
                  )}
                </DropdownMenuCheckboxItem>
              );
            })
          )}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  };

  const matchedFields = dimensions.filter(
    (dimension) =>
      !query || dimension.label.toLowerCase().includes(query),
  );
  const valueHits = query
    ? dimensions.flatMap((dimension) =>
        dimension.options
          .filter(
            (option) =>
              option.label.toLowerCase().includes(query) ||
              option.value.toLowerCase().includes(query),
          )
          .map((option) => ({ dimension, option })),
      )
    : [];
  const activeDimensions = dimensions.filter(
    (dimension) => dimension.selected.length > 0,
  );

  const triggerLabel =
    activeCount > 0
      ? t(($) => $.filters.active_count, { count: activeCount })
      : t(($) => $.filters.tooltip);
  const trigger = (
    <CollectionFilterButton
      count={activeCount}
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
              {matchedFields.length > 0 && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    {t(($) => $.filters.search_fields)}
                  </DropdownMenuLabel>
                  {matchedFields.map(renderFieldSubmenu)}
                </DropdownMenuGroup>
              )}
              {matchedFields.length > 0 && valueHits.length > 0 && (
                <DropdownMenuSeparator />
              )}
              {valueHits.length > 0 && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    {t(($) => $.filters.search_values)}
                  </DropdownMenuLabel>
                  {valueHits.map(({ dimension, option }) => {
                    const checked = dimension.selected.includes(option.value);
                    return (
                      <DropdownMenuCheckboxItem
                        key={`${dimension.key}:${option.value}`}
                        checked={checked}
                        onCheckedChange={() => dimension.toggle(option.value)}
                        className={FILTER_ITEM_CLASS}
                      >
                        <HoverCheck checked={checked} />
                        <span className="shrink-0 text-muted-foreground">
                          {dimension.label}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {t(($) => $.filters.operator_is)}
                        </span>
                        {option.icon}
                        <span className="truncate">{option.label}</span>
                      </DropdownMenuCheckboxItem>
                    );
                  })}
                </DropdownMenuGroup>
              )}
              {matchedFields.length === 0 && valueHits.length === 0 && (
                <div className="px-2 py-3 text-center text-body text-muted-foreground">
                  {t(($) => $.filters.no_results)}
                </div>
              )}
            </>
          ) : (
            <>
              {activeDimensions.length > 0 ? (
                <>
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>
                      {t(($) => $.filters.active_section)}
                    </DropdownMenuLabel>
                    {activeDimensions.map(renderFieldSubmenu)}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => {
                      onChange([]);
                      onProjectChange?.([]);
                      onOwnerChange?.([]);
                    }}
                  >
                    <X className="size-3.5" />
                    {t(($) => $.filters.reset)}
                  </DropdownMenuItem>
                </>
              ) : (
                dimensions.map(renderFieldSubmenu)
              )}
            </>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
