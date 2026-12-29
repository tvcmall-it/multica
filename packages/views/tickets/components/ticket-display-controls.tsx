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
import { TicketStatusIcon, useTicketLabels } from "../labels";
import type { TicketStatus } from "../types";
import { DisplayChip, SortDirectionButton } from "./display-parts";
import {
  TICKET_STATUS_ORDER,
  type TicketCardProperties,
  type TicketSortBy,
  type TicketSortDirection,
  type TicketSwimlaneGrouping,
  type TicketTableGrouping,
  type TicketViewMode,
} from "./view-config";

const LAYOUTS: { mode: TicketViewMode; Icon: IconComponent }[] = [
  { mode: "board", Icon: Columns3 },
  { mode: "list", Icon: List },
  { mode: "table", Icon: Table2 },
  { mode: "swimlane", Icon: Waves },
];

const SORT_OPTIONS: TicketSortBy[] = ["updated", "created", "priority", "expected_launch", "title"];

const CARD_PROPERTY_KEYS: (keyof TicketCardProperties)[] = [
  "priority",
  "description",
  "assignee",
  "expectedLaunch",
  "project",
  "type",
  "source",
  "version",
  "linkedIssues",
  "core",
];


export interface TicketDisplayControlsProps {
  viewMode: TicketViewMode;
  onViewModeChange: (mode: TicketViewMode) => void;
  sortBy: TicketSortBy;
  onSortByChange: (sortBy: TicketSortBy) => void;
  sortDirection: TicketSortDirection;
  onSortDirectionChange: (direction: TicketSortDirection) => void;
  showLinkedIssues: boolean;
  onShowLinkedIssuesChange: (show: boolean) => void;
  swimlaneGrouping: TicketSwimlaneGrouping;
  onSwimlaneGroupingChange: (grouping: TicketSwimlaneGrouping) => void;
  tableGrouping: TicketTableGrouping;
  onTableGroupingChange: (grouping: TicketTableGrouping) => void;
  hiddenStatuses: TicketStatus[];
  onToggleStatus: (status: TicketStatus, visible: boolean) => void;
  cardProperties: TicketCardProperties;
  onToggleCardProperty: (key: keyof TicketCardProperties, visible: boolean) => void;
}

export function TicketDisplayControls({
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
}: TicketDisplayControlsProps) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const activeLayout = LAYOUTS.find((layout) => layout.mode === viewMode) ?? LAYOUTS[1]!;
  const LayoutIcon = activeLayout.Icon;

  const sortLabel = (value: TicketSortBy): string => {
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
  const cardLabel = (key: keyof TicketCardProperties): string => {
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
      case "type":
        return t(($) => $.display.card_type);
      case "source":
        return t(($) => $.display.card_source);
      case "version":
        return t(($) => $.display.card_version);
      case "linkedIssues":
        return t(($) => $.display.card_linked_issues);
      default:
        return t(($) => $.display.card_core);
    }
  };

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
          {viewMode === "board" && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-caption font-medium text-muted-foreground">
                {t(($) => $.display.grouping_section)}
              </span>
              <Select
                items={[{ value: "status", label: t(($) => $.display.group_status) }]}
                value="status"
              >
                <SelectTrigger
                  size="sm"
                  className="w-36"
                  aria-label={t(($) => $.display.grouping_section)}
                >
                  <SelectValue>{t(($) => $.display.group_status)}</SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectGroup>
                    <SelectItem value="status">{t(($) => $.display.group_status)}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          )}
          {viewMode === "swimlane" && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-caption font-medium text-muted-foreground">
                {t(($) => $.display.grouping_section)}
              </span>
              <Select
                items={[
                  { value: "status", label: t(($) => $.display.group_status) },
                  { value: "source", label: t(($) => $.display.group_source) },
                  { value: "assignee", label: t(($) => $.display.group_assignee) },
                ]}
                value={swimlaneGrouping}
                onValueChange={(value) => {
                  if (value) onSwimlaneGroupingChange(value as TicketSwimlaneGrouping);
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-36"
                  aria-label={t(($) => $.display.grouping_section)}
                >
                  <SelectValue>
                    {swimlaneGrouping === "status"
                      ? t(($) => $.display.group_status)
                      : swimlaneGrouping === "source"
                        ? t(($) => $.display.group_source)
                        : t(($) => $.display.group_assignee)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectGroup>
                    <SelectItem value="status">{t(($) => $.display.group_status)}</SelectItem>
                    <SelectItem value="source">{t(($) => $.display.group_source)}</SelectItem>
                    <SelectItem value="assignee">
                      {t(($) => $.display.group_assignee)}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          )}
          {viewMode === "table" && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-caption font-medium text-muted-foreground">
                {t(($) => $.display.grouping_section)}
              </span>
              <Select
                items={[
                  { value: "none", label: t(($) => $.display.group_none) },
                  { value: "status", label: t(($) => $.display.group_status) },
                  { value: "source", label: t(($) => $.display.group_source) },
                ]}
                value={tableGrouping}
                onValueChange={(value) => {
                  if (value) onTableGroupingChange(value as TicketTableGrouping);
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-36"
                  aria-label={t(($) => $.display.grouping_section)}
                >
                  <SelectValue>
                    {tableGrouping === "none"
                      ? t(($) => $.display.group_none)
                      : tableGrouping === "status"
                        ? t(($) => $.display.group_status)
                        : t(($) => $.display.group_source)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectGroup>
                    <SelectItem value="none">{t(($) => $.display.group_none)}</SelectItem>
                    <SelectItem value="status">{t(($) => $.display.group_status)}</SelectItem>
                    <SelectItem value="source">{t(($) => $.display.group_source)}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          )}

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
                  if (value) onSortByChange(value as TicketSortBy);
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
            {t(($) => $.display.layout_options, { layout: t(($) => $.view[viewMode]) })}
          </p>
          {viewMode !== "table" && (
            <div>
              <span className="text-caption font-medium text-muted-foreground">
                {t(($) => $.display.columns_section)}
              </span>
              <div className="mt-2 flex flex-wrap gap-1">
                {TICKET_STATUS_ORDER.map((status) => (
                  <DisplayChip
                    key={status}
                    pressed={!hiddenStatuses.includes(status)}
                    onPressedChange={(pressed) => onToggleStatus(status, pressed)}
                  >
                    <TicketStatusIcon status={status} className="size-3 shrink-0" />
                    <span className="truncate">{labels.status[status]}</span>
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
