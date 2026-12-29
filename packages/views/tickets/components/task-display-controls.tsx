"use client";

import { Button } from "@multica/ui/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@multica/ui/components/ui/select";
import { Switch } from "@multica/ui/components/ui/switch";
import { Toggle } from "@multica/ui/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@multica/ui/components/ui/tooltip";
import {
  Columns3,
  List,
  Table2,
  Waves,
  type IconComponent,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { IssueStatusIcon, useTicketLabels } from "../labels";
import type { IssueStatus } from "../types";
import { DisplayChip, SortDirectionButton } from "./display-parts";
import { TASK_STATUS_ORDER } from "./task-filter-model";
import {
  type TaskCardProperties,
  type TaskSortBy,
  type TaskSortDirection,
  type TaskSwimlaneGrouping,
  type TaskTableGrouping,
  type TaskViewMode,
} from "./task-view-config";

const LAYOUTS: { mode: TaskViewMode; Icon: IconComponent }[] = [
  { mode: "board", Icon: Columns3 },
  { mode: "list", Icon: List },
  { mode: "table", Icon: Table2 },
  { mode: "swimlane", Icon: Waves },
];

const SORT_OPTIONS: TaskSortBy[] = ["updated", "created", "priority", "expected_launch", "title"];

const CARD_PROPERTY_KEYS: (keyof TaskCardProperties)[] = [
  "priority",
  "description",
  "assignee",
  "expectedLaunch",
  "project",
  "version",
  "planning",
  "ticket",
];

export interface TaskDisplayControlsProps {
  viewMode: TaskViewMode;
  onViewModeChange: (mode: TaskViewMode) => void;
  sortBy: TaskSortBy;
  onSortByChange: (sortBy: TaskSortBy) => void;
  sortDirection: TaskSortDirection;
  onSortDirectionChange: (direction: TaskSortDirection) => void;
  showLinkedIssues: boolean;
  onShowLinkedIssuesChange: (show: boolean) => void;
  swimlaneGrouping: TaskSwimlaneGrouping;
  onSwimlaneGroupingChange: (grouping: TaskSwimlaneGrouping) => void;
  tableGrouping: TaskTableGrouping;
  onTableGroupingChange: (grouping: TaskTableGrouping) => void;
  hiddenStatuses: IssueStatus[];
  onToggleStatus: (status: IssueStatus, visible: boolean) => void;
  cardProperties: TaskCardProperties;
  onToggleCardProperty: (
    key: keyof TaskCardProperties,
    visible: boolean,
  ) => void;
}

export function TaskDisplayControls({
  viewMode,
  onViewModeChange,
  sortBy,
  onSortByChange,
  sortDirection,
  onSortDirectionChange,
  showLinkedIssues,
  onShowLinkedIssuesChange,
  swimlaneGrouping,
  onSwimlaneGroupingChange,
  tableGrouping,
  onTableGroupingChange,
  hiddenStatuses,
  onToggleStatus,
  cardProperties,
  onToggleCardProperty,
}: TaskDisplayControlsProps) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const activeLayout = LAYOUTS.find((layout) => layout.mode === viewMode) ?? LAYOUTS[0]!;
  const LayoutIcon = activeLayout.Icon;

  const sortLabel = (value: TaskSortBy): string => {
    switch (value) {
      case "updated":
        return t(($) => $.display.sort_updated);
      case "created":
        return t(($) => $.display.sort_created);
      case "priority":
        return t(($) => $.display.sort_priority);
      case "expected_launch":
        return t(($) => $.display.sort_expected_launch);
      default:
        return t(($) => $.display.sort_title);
    }
  };

  const cardLabel = (key: keyof TaskCardProperties): string => {
    switch (key) {
      case "priority":
        return t(($) => $.display.card_priority);
      case "description":
        return t(($) => $.display.card_description);
      case "assignee":
        return t(($) => $.display.card_assignee);
      case "expectedLaunch":
        return t(($) => $.display.card_expected_launch);
      case "project":
        return t(($) => $.display.card_project);
      case "version":
        return t(($) => $.display.card_version);
      case "planning":
        return t(($) => $.detail.planning);
      default:
        return t(($) => $.nav.tickets);
    }
  };

  const groupingOptions: { value: string; label: string }[] =
    viewMode === "board"
      ? [{ value: "status", label: t(($) => $.display.group_status) }]
      : viewMode === "table"
        ? [
            { value: "none", label: t(($) => $.display.group_none) },
            { value: "status", label: t(($) => $.display.group_status) },
            { value: "assignee", label: t(($) => $.display.group_assignee) },
            { value: "project", label: t(($) => $.common.project) },
          ]
        : [
            { value: "status", label: t(($) => $.display.group_status) },
            { value: "assignee", label: t(($) => $.display.group_assignee) },
            { value: "project", label: t(($) => $.common.project) },
          ];
  const activeGrouping =
    viewMode === "board"
      ? "status"
      : viewMode === "table"
        ? tableGrouping
        : swimlaneGrouping;
  const groupingLabel = (value: string) =>
    groupingOptions.find((option) => option.value === value)?.label ?? value;

  return (
    <Popover>
      <Tooltip>
        <PopoverTrigger
          render={
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  aria-label={t(($) => $.display.button)}
                >
                  <LayoutIcon />
                </Button>
              }
            />
          }
        />
        <TooltipContent side="bottom">{t(($) => $.display.tooltip)}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-88 p-3">
        <div
          role="group"
          aria-label={t(($) => $.view.section)}
          className="mb-3 grid grid-cols-4 gap-0.5 rounded-lg bg-muted p-0.5"
        >
          {LAYOUTS.map(({ mode, Icon }) => {
            const active = viewMode === mode;
            return (
              <Toggle
                key={mode}
                pressed={active}
                onPressedChange={() => onViewModeChange(mode)}
                title={t(($) => $.view[mode])}
                className={cn(
                  "relative h-auto min-w-0 flex-col gap-1 rounded-md px-0.5 py-1.5 text-caption font-normal text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-surface aria-pressed:hover:bg-background",
                )}
              >
                <Icon className="relative z-10 size-4" />
                <span className="relative z-10 max-w-full truncate">
                  {t(($) => $.view[mode])}
                </span>
              </Toggle>
            );
          })}
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-caption font-medium text-muted-foreground">
              {t(($) => $.display.grouping_section)}
            </span>
            <Select
              items={groupingOptions}
              value={activeGrouping}
              onValueChange={(value) => {
                if (!value) return;
                if (viewMode === "table") {
                  onTableGroupingChange(value as TaskTableGrouping);
                } else if (viewMode === "swimlane") {
                  onSwimlaneGroupingChange(value as TaskSwimlaneGrouping);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-36"
                aria-label={t(($) => $.display.grouping_section)}
                disabled={viewMode === "board"}
              >
                <SelectValue>{groupingLabel(activeGrouping)}</SelectValue>
              </SelectTrigger>
              <SelectContent align="end">
                <SelectGroup>
                  {groupingOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-caption font-medium text-muted-foreground">
              {t(($) => $.display.ordering_section)}
            </span>
            <div className="flex min-w-0 items-center gap-1">
              <SortDirectionButton
                label={
                  sortDirection === "asc"
                    ? t(($) => $.display.ascending_title)
                    : t(($) => $.display.descending_title)
                }
                onClick={() =>
                  onSortDirectionChange(sortDirection === "asc" ? "desc" : "asc")
                }
              />
              <Select
                items={SORT_OPTIONS.map((value) => ({
                  value,
                  label: sortLabel(value),
                }))}
                value={sortBy}
                onValueChange={(value) => {
                  if (value) onSortByChange(value as TaskSortBy);
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-36"
                  aria-label={t(($) => $.display.ordering_section)}
                >
                  <SelectValue>{sortLabel(sortBy)}</SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectGroup>
                    {SORT_OPTIONS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {sortLabel(value)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span className="text-caption font-medium text-muted-foreground">
              {t(($) => $.display.show_linked_issues)}
            </span>
            <Switch
              size="sm"
              checked={showLinkedIssues}
              onCheckedChange={onShowLinkedIssuesChange}
            />
          </label>
        </div>

        <div className="mt-5 space-y-3">
          <p className="text-label font-medium text-foreground">
            {t(($) => $.display.layout_options, {
              layout: t(($) => $.view[viewMode]),
            })}
          </p>
          {viewMode !== "table" && (
            <div>
              <span className="text-caption font-medium text-muted-foreground">
                {t(($) => $.display.columns_section)}
              </span>
              <div className="mt-2 flex flex-wrap gap-1">
                {TASK_STATUS_ORDER.map((status) => (
                  <DisplayChip
                    key={status}
                    pressed={!hiddenStatuses.includes(status)}
                    onPressedChange={(pressed) => onToggleStatus(status, pressed)}
                  >
                    <IssueStatusIcon status={status} className="size-3 shrink-0" />
                    <span className="truncate">{labels.issueStatus[status]}</span>
                  </DisplayChip>
                ))}
              </div>
            </div>
          )}
          <div>
            <span className="text-caption font-medium text-muted-foreground">
              {t(($) => $.display.card_properties_section)}
            </span>
            <div className="mt-2 flex flex-wrap gap-1">
              {CARD_PROPERTY_KEYS.map((key) => (
                <DisplayChip
                  key={key}
                  pressed={cardProperties[key]}
                  onPressedChange={(pressed) => onToggleCardProperty(key, pressed)}
                >
                  {cardLabel(key)}
                </DisplayChip>
              ))}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
