"use client";

import {
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import { isImeComposing } from "@multica/core/utils";
import {
  UI_EASE_IN,
  UI_EASE_OUT,
  UI_MOTION_DURATION,
  UI_SPRING_SNAPPY,
} from "@multica/ui/lib/motion";
import { cn } from "@multica/ui/lib/utils";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@multica/ui/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@multica/ui/components/ui/tooltip";
import {
  ChevronDown,
  CircleDashed,
  CircleDot,
  Ellipsis,
  FolderKanban,
  FolderMinus,
  Layers,
  ListTree,
  Milestone,
  Plus,
  Search,
  SignalHigh,
  User,
  UserMinus,
  UserPen,
  X,
} from "@multica/ui/icons";
import { useT } from "../../i18n";
import { FILTER_ITEM_CLASS, HoverCheck } from "../../common/hover-check";
import { CollectionFilterButton } from "../../layout/collection-page";
import { matchesPinyin } from "../../editor/extensions/pinyin-match";
import { listMembers } from "../permissions-data";
import { listProjects } from "../mock-data";
import {
  InitialAvatar,
  IssueStatusIcon,
  PriorityIcon,
  useTicketLabels,
} from "../labels";
import {
  TASK_FILTER_DIMENSIONS,
  TASK_FILTER_NULLABLE_DIMENSIONS,
  TASK_PRIORITY_ORDER,
  TASK_ROLE_ORDER,
  TASK_STATUS_ORDER,
  advancedFilterFromSimple,
  clearTaskFilterDimension,
  computeTaskFacetCounts,
  countActiveTaskFilters,
  countAdvancedConditions,
  createEmptyTaskFilterState,
  createTaskAdvancedFilter,
  createTaskFilterCondition,
  FILTER_NONE_VALUE,
  simpleFieldValues,
  simpleFromAdvancedFilter,
  summarizeTaskFilterLabels,
  taskAssigneeValue,
  taskFilterOptionCount,
  taskProjectValue,
  taskVersionValue,
  toggleTaskFilterValue,
  type TaskAdvancedFilter,
  type TaskDimensionCondition,
  type TaskFilterContext,
  type TaskFilterDimension,
  type TaskFilterFacetCounts,
  type TaskFilterItem,
  type TaskFilterState,
} from "./task-filter-model";

export interface TaskFilterOption {
  value: string;
  label: string;
  icon: ReactNode;
  group?: string;
}

export type TaskFilterCatalog = Record<TaskFilterDimension, TaskFilterOption[]>;

const FIELD_ICONS = {
  status: CircleDot,
  priority: SignalHigh,
  assignee: User,
  role: UserPen,
  project: FolderKanban,
  version: Layers,
  planning: Milestone,
} satisfies Record<TaskFilterDimension, React.ComponentType<{ className?: string }>>;

const CHIP_ICON_CLASS = "size-3 shrink-0 text-muted-foreground";

export function useTaskFilterContext(): TaskFilterContext {
  return useMemo<TaskFilterContext>(
    () => ({
      members: listMembers(),
      projects: listProjects(),
    }),
    [],
  );
}

function useTaskFilterCatalog(items: readonly TaskFilterItem[]) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const context = useTaskFilterContext();
  const fieldLabels = useMemo<Record<TaskFilterDimension, string>>(
    () => ({
      status: t(($) => $.filters.section_status),
      priority: t(($) => $.filters.section_priority),
      assignee: t(($) => $.filters.section_assignee),
      role: t(($) => $.permissions.role_col),
      project: t(($) => $.filters.section_project),
      version: t(($) => $.common.version),
      planning: t(($) => $.detail.planning),
    }),
    [t],
  );

  const catalog = useMemo<TaskFilterCatalog>(() => {
    const membersGroup = t(($) => $.filters.members_group);
    const agentsGroup = t(($) => $.filters.agents_group);
    const squadsGroup = t(($) => $.filters.squads_group);

    const assigneeOptions: TaskFilterOption[] = [
      {
        value: FILTER_NONE_VALUE,
        label: t(($) => $.filters.no_assignee),
        icon: <UserMinus className="size-3.5 text-muted-foreground" />,
      },
      ...context.members.map((member) => ({
        value: `member:${member.id}`,
        label: member.name,
        group: membersGroup,
        icon: (
          <InitialAvatar
            name={member.name}
            avatarUrl={member.avatarUrl}
            size="xs"
          />
        ),
      })),
    ];
    const seenAssignees = new Set(assigneeOptions.map((option) => option.value));
    for (const item of items) {
      const value = taskAssigneeValue(item.issue, context);
      if (seenAssignees.has(value) || value === FILTER_NONE_VALUE) continue;
      seenAssignees.add(value);
      const isAgent = value.startsWith("agent:");
      const isSquad = value.startsWith("squad:");
      assigneeOptions.push({
        value,
        label: item.issue.assignee,
        group: isAgent ? agentsGroup : isSquad ? squadsGroup : membersGroup,
        icon: (
          <InitialAvatar
            name={item.issue.assignee}
            size="xs"
            kind={isAgent ? "agent" : "member"}
          />
        ),
      });
    }

    const projectOptions: TaskFilterOption[] = [
      {
        value: FILTER_NONE_VALUE,
        label: t(($) => $.filters.no_project),
        icon: <FolderMinus className="size-3.5 text-muted-foreground" />,
      },
      ...context.projects.map((project) => ({
        value: project.id,
        label: project.name,
        icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
      })),
    ];
    const seenProjects = new Set(projectOptions.map((option) => option.value));
    for (const item of items) {
      const value = taskProjectValue(item.issue);
      if (seenProjects.has(value) || value === FILTER_NONE_VALUE) continue;
      seenProjects.add(value);
      projectOptions.push({
        value,
        label: item.issue.projectName || value,
        icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
      });
    }

    const versionOptions: TaskFilterOption[] = [
      {
        value: FILTER_NONE_VALUE,
        label: t(($) => $.detail.no_version),
        icon: <Layers className="size-3.5 text-muted-foreground" />,
      },
    ];
    const seenVersions = new Set(versionOptions.map((option) => option.value));
    for (const item of items) {
      const value = taskVersionValue(item.issue);
      if (seenVersions.has(value) || value === FILTER_NONE_VALUE) continue;
      seenVersions.add(value);
      versionOptions.push({
        value,
        label: item.issue.versionName || value,
        icon: <Layers className="size-3.5 text-muted-foreground" />,
      });
    }

    const planningOptions: TaskFilterOption[] = [
      {
        value: FILTER_NONE_VALUE,
        label: t(($) => $.detail.no_plan),
        icon: <Milestone className="size-3.5 text-muted-foreground" />,
      },
    ];
    const seenPlans = new Set(planningOptions.map((option) => option.value));
    for (const item of items) {
      for (const planName of item.planNames ?? []) {
        if (!planName || seenPlans.has(planName)) continue;
        seenPlans.add(planName);
        planningOptions.push({
          value: planName,
          label: planName,
          icon: <Milestone className="size-3.5 text-muted-foreground" />,
        });
      }
    }

    return {
      status: TASK_STATUS_ORDER.map((status) => ({
        value: status,
        label: labels.issueStatus[status],
        icon: <IssueStatusIcon status={status} className="size-3.5" />,
      })),
      priority: [
        {
          value: FILTER_NONE_VALUE,
          label: t(($) => $.common.none),
          icon: <CircleDashed className="size-3.5 text-muted-foreground" />,
        },
        ...TASK_PRIORITY_ORDER.map((priority) => ({
          value: priority,
          label: labels.priority[priority],
          icon: <PriorityIcon priority={priority} />,
        })),
      ],
      assignee: assigneeOptions,
      role: TASK_ROLE_ORDER.map((role) => ({
        value: role,
        label: labels.issueRole[role],
        icon: <UserPen className="size-3.5 text-muted-foreground" />,
      })),
      project: projectOptions,
      version: versionOptions,
      planning: planningOptions,
    };
  }, [context, labels, t, items]);

  const counts = useMemo(
    () => computeTaskFacetCounts(items, context),
    [context, items],
  );

  return { context, catalog, counts, fieldLabels };
}

function matchesFilterQuery(text: string, query: string): boolean {
  if (!query) return true;
  return text.toLowerCase().includes(query) || matchesPinyin(text, query);
}

function summarize(names: readonly (string | undefined)[]): string {
  return summarizeTaskFilterLabels(names);
}

function selectedLabels(
  dimension: TaskFilterDimension,
  filters: TaskFilterState,
  catalog: TaskFilterCatalog,
): string[] {
  return simpleFieldValues(filters, dimension).map(
    (value) =>
      catalog[dimension].find((option) => option.value === value)?.label ?? value,
  );
}

function FieldIcon({
  dimension,
  className,
}: {
  dimension: TaskFilterDimension;
  className?: string;
}) {
  const Icon = FIELD_ICONS[dimension];
  return <Icon className={className} />;
}

function FilterOperator({ negated }: { negated?: boolean }) {
  const { t } = useT("tickets");
  return negated ? (
    <span className="shrink-0 rounded-sm bg-muted px-1 font-semibold text-foreground">
      {t(($) => $.filters.operator_is_not)}
    </span>
  ) : (
    <span className="shrink-0 text-muted-foreground">
      {t(($) => $.filters.operator_is)}
    </span>
  );
}

function FilterTriggerValue({
  values,
  negated,
}: {
  values: readonly string[];
  negated?: boolean;
}) {
  if (values.length === 0) return null;
  return (
    <span className="ml-3 flex min-w-0 items-center gap-1 text-caption">
      <FilterOperator negated={negated} />
      <span className="max-w-40 truncate font-medium text-primary">
        {summarize(values)}
      </span>
    </span>
  );
}

const OPERATOR_SEGMENT_CLASS =
  "h-6 flex-1 justify-center rounded-md px-3 py-0 text-caption text-muted-foreground focus:bg-background/60 data-checked:bg-background data-checked:font-medium data-checked:text-foreground data-checked:shadow-surface [&>[data-slot=dropdown-menu-radio-item-indicator]]:hidden";

function FilterOperatorToggle({
  negated,
  onNegatedChange,
}: {
  negated: boolean;
  onNegatedChange: (negated: boolean) => void;
}) {
  const { t } = useT("tickets");
  return (
    <>
      <DropdownMenuRadioGroup
        aria-label={t(($) => $.filters.operator_label)}
        value={negated ? "is_not" : "is"}
        onValueChange={(value) => onNegatedChange(value === "is_not")}
        className="m-1 flex gap-0.5 rounded-lg bg-muted p-0.5"
      >
        <DropdownMenuRadioItem value="is" closeOnClick={false} className={OPERATOR_SEGMENT_CLASS}>
          {t(($) => $.filters.operator_is)}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          value="is_not"
          closeOnClick={false}
          className={OPERATOR_SEGMENT_CLASS}
        >
          {t(($) => $.filters.operator_is_not)}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
    </>
  );
}

function stopMenuSearchKeys(event: React.KeyboardEvent) {
  if (isImeComposing(event)) {
    event.stopPropagation();
    return;
  }
  if (["Escape", "Tab", "ArrowDown", "ArrowUp"].includes(event.key)) return;
  event.stopPropagation();
}

function ChoiceContent({
  dimension,
  options,
  selected,
  counts,
  searchable = false,
  onToggle,
}: {
  dimension: TaskFilterDimension;
  options: readonly TaskFilterOption[];
  selected: readonly string[];
  counts: TaskFilterFacetCounts;
  searchable?: boolean;
  onToggle: (value: string) => void;
}) {
  const { t } = useT("tickets");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const filtered = options.filter((option) =>
    matchesFilterQuery(option.label, query),
  );
  const groups: { group?: string; options: TaskFilterOption[] }[] = [];
  for (const option of filtered) {
    const last = groups[groups.length - 1];
    if (last && last.group === option.group) last.options.push(option);
    else groups.push({ group: option.group, options: [option] });
  }
  return (
    <>
      {searchable && (
        <div className="border-b border-foreground/5 px-2 py-1.5">
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={stopMenuSearchKeys}
            placeholder={t(($) => $.filters.placeholder)}
            aria-label={t(($) => $.filters.placeholder)}
            className="w-full bg-transparent text-body placeholder:text-muted-foreground outline-none"
            autoFocus
          />
        </div>
      )}
      <div className="max-h-64 overflow-y-auto p-1">
        {groups.map((group, index) => (
          <div key={`${group.group ?? "none"}-${index}`}>
            {group.group && (
              <DropdownMenuGroup>
                <DropdownMenuLabel>{group.group}</DropdownMenuLabel>
              </DropdownMenuGroup>
            )}
            {group.options.map((option) => {
              const checked = selected.includes(option.value);
              const count = taskFilterOptionCount(counts, dimension, option.value);
              return (
                <DropdownMenuCheckboxItem
                  key={option.value}
                  checked={checked}
                  onCheckedChange={() => onToggle(option.value)}
                  className={FILTER_ITEM_CLASS}
                >
                  <HoverCheck checked={checked} />
                  {option.icon}
                  <span className="truncate">{option.label}</span>
                  {count > 0 && (
                    <span className="ml-auto text-caption text-muted-foreground">
                      {t(($) => $.detail.requirement_project_issue_count, { count })}
                    </span>
                  )}
                </DropdownMenuCheckboxItem>
              );
            })}
          </div>
        ))}
        {filtered.length === 0 && search && (
          <div className="px-2 py-3 text-center text-body text-muted-foreground">
            {t(($) => $.filters.no_results)}
          </div>
        )}
      </div>
    </>
  );
}

function SimpleDimensionMenu({
  dimension,
  filters,
  onChange,
  catalog,
  counts,
  fieldLabels,
}: {
  dimension: TaskFilterDimension;
  filters: TaskFilterState;
  onChange: (next: TaskFilterState) => void;
  catalog: TaskFilterCatalog;
  counts: TaskFilterFacetCounts;
  fieldLabels: Record<TaskFilterDimension, string>;
}) {
  const selectedValues = simpleFieldValues(filters, dimension);
  const negated = filters.negatedFilters.includes(dimension);
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <FieldIcon dimension={dimension} className="size-3.5" />
        <span className="flex-1">{fieldLabels[dimension]}</span>
        <FilterTriggerValue
          values={selectedLabels(dimension, filters, catalog)}
          negated={negated}
        />
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-auto min-w-52 p-0">
        <FilterOperatorToggle
          negated={negated}
          onNegatedChange={(next) =>
            onChange({
              ...filters,
              negatedFilters: next
                ? [...filters.negatedFilters.filter((item) => item !== dimension), dimension]
                : filters.negatedFilters.filter((item) => item !== dimension),
            })
          }
        />
        <ChoiceContent
          dimension={dimension}
          options={catalog[dimension]}
          selected={selectedValues}
          counts={counts}
          searchable={
            dimension === "assignee" ||
            dimension === "project" ||
            dimension === "version" ||
            dimension === "planning"
          }
          onToggle={(value) =>
            onChange(toggleTaskFilterValue(filters, dimension, value))
          }
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// ---------------------------------------------------------------------------
// Advanced filter panel

interface FieldOption {
  field: TaskFilterDimension;
  label: string;
  icon: ReactNode;
}

function MatchSelect({
  value,
  onChange,
  className,
}: {
  value: "all" | "any";
  onChange: (value: "all" | "any") => void;
  className?: string;
}) {
  const { t } = useT("tickets");
  const items = [
    { value: "all", label: t(($) => $.filters.match_all) },
    { value: "any", label: t(($) => $.filters.match_any) },
  ];
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next === "all" || next === "any") onChange(next);
      }}
    >
      <SelectTrigger size="sm" className={cn("h-7 w-auto rounded-md text-caption", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value} className="text-caption">
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const CONNECTOR_CLASS =
  "flex h-7 w-14 shrink-0 items-center text-caption text-muted-foreground";
const ROW_SELECT_CLASS = "h-7 rounded-md text-caption";
const VALUE_TRIGGER_CLASS =
  "flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input px-2 text-left text-caption outline-none hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 dark:bg-input/30";

type TaskFilterOperator = "is" | "is_not" | "is_empty" | "is_not_empty";

function operatorsFor(field: TaskFilterDimension): TaskFilterOperator[] {
  return TASK_FILTER_NULLABLE_DIMENSIONS.includes(field)
    ? ["is", "is_not", "is_empty", "is_not_empty"]
    : ["is", "is_not"];
}

function conditionOperator(condition: TaskDimensionCondition): TaskFilterOperator {
  if (
    TASK_FILTER_NULLABLE_DIMENSIONS.includes(condition.field) &&
    condition.values.length === 1 &&
    condition.values[0] === FILTER_NONE_VALUE
  ) {
    return condition.negated ? "is_not_empty" : "is_empty";
  }
  return condition.negated ? "is_not" : "is";
}

function isEmptinessOperator(op: TaskFilterOperator): boolean {
  return op === "is_empty" || op === "is_not_empty";
}

function withConditionOperator(
  condition: TaskDimensionCondition,
  field: TaskFilterDimension,
  op: TaskFilterOperator,
): TaskDimensionCondition {
  const nullable = TASK_FILTER_NULLABLE_DIMENSIONS.includes(field);
  if (isEmptinessOperator(op)) {
    if (!nullable) return { ...condition, negated: false };
    return {
      ...condition,
      negated: op === "is_not_empty",
      values: [FILTER_NONE_VALUE],
    };
  }
  const wasEmpty =
    conditionOperator(condition) === "is_empty" ||
    conditionOperator(condition) === "is_not_empty";
  return {
    ...condition,
    negated: op === "is_not",
    values: wasEmpty ? [] : condition.values,
  };
}

function ValuePicker({
  condition,
  options,
  onChange,
}: {
  condition: TaskDimensionCondition;
  options: readonly TaskFilterOption[];
  onChange: (values: string[]) => void;
}) {
  const { t } = useT("tickets");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visible = options.filter((option) => matchesFilterQuery(option.label, query));
  const selected = options.filter((option) => condition.values.includes(option.value));
  const toggle = (value: string) =>
    onChange(
      condition.values.includes(value)
        ? condition.values.filter((item) => item !== value)
        : [...condition.values, value],
    );
  const [first] = selected;
  const summary =
    condition.values.length === 0
      ? null
      : first
        ? condition.values.length > 1
          ? `${first.label} +${condition.values.length - 1}`
          : first.label
        : String(condition.values.length);
  let lastGroup: string | undefined;
  return (
    <DropdownMenu onOpenChange={(open) => !open && setSearch("")}>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={t(($) => $.filters.advanced_values_label)}
            className={VALUE_TRIGGER_CLASS}
          />
        }
      >
        {selected.slice(0, 3).map((option) => (
          <span key={option.value} className="flex shrink-0 items-center">
            {option.icon}
          </span>
        ))}
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            summary ? "font-medium" : "text-muted-foreground",
          )}
        >
          {summary ?? t(($) => $.filters.advanced_values_placeholder)}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 p-0">
        <div className="border-b border-foreground/5 px-2 py-1.5">
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={stopMenuSearchKeys}
            placeholder={t(($) => $.filters.placeholder)}
            className="w-full bg-transparent text-body outline-none placeholder:text-muted-foreground"
            autoFocus
          />
        </div>
        <div className="max-h-64 overflow-y-auto p-1">
          {visible.map((option) => {
            const checked = condition.values.includes(option.value);
            const heading =
              option.group && option.group !== lastGroup ? option.group : undefined;
            lastGroup = option.group;
            return (
              <div key={option.value}>
                {heading && (
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{heading}</DropdownMenuLabel>
                  </DropdownMenuGroup>
                )}
                <DropdownMenuCheckboxItem
                  checked={checked}
                  onCheckedChange={() => toggle(option.value)}
                  className={FILTER_ITEM_CLASS}
                >
                  <HoverCheck checked={checked} />
                  {option.icon}
                  <span className="truncate">{option.label}</span>
                </DropdownMenuCheckboxItem>
              </div>
            );
          })}
          {visible.length === 0 && (
            <div className="px-2 py-3 text-center text-body text-muted-foreground">
              {t(($) => $.filters.no_results)}
            </div>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RowActions({ children }: { children: ReactNode }) {
  const { t } = useT("tickets");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t(($) => $.filters.advanced_actions)}
            className="size-7 shrink-0 text-muted-foreground"
          />
        }
      >
        <Ellipsis className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ConditionRow({
  condition,
  fields,
  catalog,
  onEdit,
}: {
  condition: TaskDimensionCondition;
  fields: ConditionFields;
  catalog: TaskFilterCatalog;
  onEdit: (next: TaskDimensionCondition | null) => void;
}) {
  const { t } = useT("tickets");
  const current = fields.describe(condition.field);
  const [pendingOp, setPendingOp] = useState<TaskFilterOperator | null>(null);
  const derived = conditionOperator(condition);
  const operator =
    pendingOp &&
    (condition.values.length === 0 ||
      (isEmptinessOperator(derived) &&
        (pendingOp === "is" || pendingOp === "is_not")))
      ? pendingOp
      : derived;
  const operators = operatorsFor(condition.field);
  if (!operators.includes(operator)) operators.push(operator);
  const operatorLabelText = (op: TaskFilterOperator): string => {
    switch (op) {
      case "is":
        return t(($) => $.filters.operator_is);
      case "is_not":
        return t(($) => $.filters.operator_is_not);
      case "is_empty":
        return t(($) => $.filters.operator_empty);
      case "is_not_empty":
        return t(($) => $.filters.operator_not_empty);
    }
  };
  const operatorItems = operators.map((op) => ({
    value: op,
    label: operatorLabelText(op),
  }));
  const fieldItems = fields.builtIn.map((option) => ({
    value: option.field,
    label: option.label,
  }));
  return (
    <>
      <Select
        items={fieldItems}
        value={condition.field}
        onValueChange={(next) => {
          if (next && next !== condition.field) {
            setPendingOp(null);
            onEdit(createTaskFilterCondition(next as TaskFilterDimension));
          }
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label={t(($) => $.filters.advanced_field_label)}
          className={cn(ROW_SELECT_CLASS, "w-36 shrink-0")}
        >
          {current.icon}
          <SelectValue className="truncate" />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="start" className="max-h-80">
          {fields.builtIn.map((option) => (
            <SelectItem key={option.field} value={option.field} className="text-caption">
              {option.icon}
              <span className="truncate">{option.label}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        items={operatorItems}
        value={operator}
        onValueChange={(next) => {
          const op = next as TaskFilterOperator;
          setPendingOp(op);
          onEdit(withConditionOperator(condition, condition.field, op));
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label={t(($) => $.filters.operator_label)}
          className={cn(ROW_SELECT_CLASS, "w-32 shrink-0")}
        >
          <SelectValue className="truncate" />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="start">
          {operatorItems.map((item) => (
            <SelectItem key={item.value} value={item.value} className="text-caption">
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {isEmptinessOperator(operator) ? (
        <span className="min-w-0 flex-1" />
      ) : (
        <ValuePicker
          condition={condition}
          options={catalog[condition.field]}
          onChange={(values) => {
            setPendingOp(operator);
            onEdit({ ...condition, values });
          }}
        />
      )}
      <RowActions>
        <DropdownMenuItem variant="destructive" onClick={() => onEdit(null)}>
          {t(($) => $.filters.advanced_delete)}
        </DropdownMenuItem>
      </RowActions>
    </>
  );
}

function AddButton({ children, ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 gap-1.5 px-2 text-caption text-muted-foreground"
      {...props}
    >
      <Plus className="size-3.5" />
      {children}
    </Button>
  );
}

interface ConditionFields {
  builtIn: FieldOption[];
  describe: (field: TaskFilterDimension) => FieldOption;
}

function FieldPickerMenu({
  fields,
  trigger,
  onPick,
}: {
  fields: ConditionFields;
  trigger: React.ReactElement;
  onPick: (field: TaskFilterDimension) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="start" className="w-52">
        {fields.builtIn.map((option) => (
          <DropdownMenuItem key={option.field} onClick={() => onPick(option.field)}>
            {option.icon}
            <span className="truncate">{option.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TaskAdvancedFilterPanel({
  filters,
  onChange,
  onExitAdvanced,
  catalog,
  fieldLabels,
}: {
  filters: TaskFilterState;
  onChange: (next: TaskFilterState) => void;
  onExitAdvanced: () => void;
  catalog: TaskFilterCatalog;
  fieldLabels: Record<TaskFilterDimension, string>;
}) {
  const { t } = useT("tickets");
  const emptyRoot = useMemo(() => createTaskAdvancedFilter(), []);
  const root = filters.advancedFilter ?? emptyRoot;
  const fields = useMemo<ConditionFields>(() => {
    const dimension = (field: TaskFilterDimension): FieldOption => ({
      field,
      label: fieldLabels[field],
      icon: <FieldIcon dimension={field} className="size-3.5 text-muted-foreground" />,
    });
    return {
      builtIn: TASK_FILTER_DIMENSIONS.map(dimension),
      describe: dimension,
    };
  }, [fieldLabels]);
  const representable = simpleFromAdvancedFilter(root) !== null;
  const setRoot = (next: TaskAdvancedFilter) =>
    onChange({ ...filters, advancedFilter: next });
  const updateCondition = (
    id: string,
    next: TaskDimensionCondition | null,
  ) =>
    setRoot({
      ...root,
      children: next
        ? root.children.map((child) => (child.id === id ? next : child))
        : root.children.filter((child) => child.id !== id),
    });
  const toSimpleButton = (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 shrink-0 px-2 text-caption"
      disabled={!representable}
      onClick={onExitAdvanced}
    >
      {t(($) => $.filters.advanced_to_simple)}
    </Button>
  );
  const joinWord =
    root.match === "any"
      ? t(($) => $.filters.advanced_or)
      : t(($) => $.filters.advanced_and);
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1.5 px-3 pt-3 pb-2">
        <ListTree className="size-3.5 text-muted-foreground" />
        <span className="font-medium">{t(($) => $.filters.advanced_title)}</span>
        <span className="ml-2 text-caption text-muted-foreground">
          {t(($) => $.filters.advanced_match_leading)}
        </span>
        <MatchSelect
          value={root.match}
          onChange={(match) => setRoot({ ...root, match })}
        />
        <span className="text-caption text-muted-foreground">
          {t(($) => $.filters.advanced_match_trailing)}
        </span>
      </div>
      <div className="flex max-h-[60vh] flex-col gap-1.5 overflow-y-auto px-3 py-1">
        {root.children.length === 0 && (
          <p className="py-3 text-caption text-muted-foreground">
            {t(($) => $.filters.advanced_empty)}
          </p>
        )}
        {root.children.map((child, index) => (
          <div
            key={child.id}
            className="flex items-start gap-1.5"
            data-testid="advanced-filter-row"
          >
            <span className={CONNECTOR_CLASS}>
              {index === 0 ? t(($) => $.filters.advanced_where) : joinWord}
            </span>
            <ConditionRow
              condition={child}
              fields={fields}
              catalog={catalog}
              onEdit={(next) => updateCondition(child.id, next)}
            />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1 px-2 py-1.5">
        <FieldPickerMenu
          fields={fields}
          trigger={<AddButton>{t(($) => $.filters.advanced_add_condition)}</AddButton>}
          onPick={(field) =>
            setRoot({
              ...root,
              children: [...root.children, createTaskFilterCondition(field)],
            })
          }
        />
      </div>
      <div className="flex items-center gap-2 border-t border-border px-2 py-1.5">
        {representable ? (
          toSimpleButton
        ) : (
          <Tooltip>
            <TooltipTrigger
              render={<span tabIndex={0} className="shrink-0 rounded-lg outline-none" />}
            >
              {toSimpleButton}
            </TooltipTrigger>
            <TooltipContent side="top">
              {t(($) => $.filters.advanced_to_simple_blocked)}
            </TooltipContent>
          </Tooltip>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-7 shrink-0 px-2 text-caption text-muted-foreground"
          disabled={root.children.length === 0}
          onClick={() => setRoot(createTaskAdvancedFilter(root.match))}
        >
          {t(($) => $.filters.advanced_clear)}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filter menu trigger + body

export function TaskFilterMenu({
  filters,
  onChange,
  tasks = [],
  align = "start",
}: {
  filters: TaskFilterState;
  onChange: (next: TaskFilterState) => void;
  tasks?: readonly TaskFilterItem[];
  align?: "start" | "end";
}) {
  const { t } = useT("tickets");
  const { catalog, counts, fieldLabels } = useTaskFilterCatalog(tasks);
  const [search, setSearch] = useState("");
  const [activeAtOpen, setActiveAtOpen] = useState<ReadonlySet<string> | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const query = search.trim().toLowerCase();
  const advancedMode = filters.advancedFilter !== null;
  const activeCount = countActiveTaskFilters(filters);

  useEffect(() => {
    if (!advancedMode) setPanelOpen(false);
  }, [advancedMode]);

  const simpleActiveKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const dimension of TASK_FILTER_DIMENSIONS) {
      if (simpleFieldValues(filters, dimension).length > 0) keys.add(dimension);
    }
    return keys;
  }, [filters]);

  const activeKeys = activeAtOpen ?? simpleActiveKeys;
  const sectionLabel = (key: string): string =>
    fieldLabels[key as TaskFilterDimension] ?? "";

  const openAdvanced = () => {
    onChange({
      ...createEmptyTaskFilterState(),
      advancedFilter: advancedFilterFromSimple(filters),
    });
    setPanelOpen(true);
  };
  const exitAdvanced = () => {
    const simple = simpleFromAdvancedFilter(filters.advancedFilter);
    if (!simple) return;
    onChange({
      ...createEmptyTaskFilterState(),
      ...simple,
      advancedFilter: null,
    });
    setPanelOpen(false);
  };
  const resetFilters = () => {
    onChange(createEmptyTaskFilterState());
  };

  const activeFilterLabel = t(($) => $.filters.active_count, { count: activeCount });
  const triggerLabel = activeCount > 0 ? activeFilterLabel : t(($) => $.filters.tooltip);
  const trigger = (
    <CollectionFilterButton
      count={activeCount}
      label={triggerLabel}
      aria-label={triggerLabel}
    />
  );

  if (advancedMode) {
    return (
      <Popover open={panelOpen} onOpenChange={setPanelOpen}>
        <PopoverTrigger render={trigger} />
        <PopoverContent
          align={align}
          className="w-[680px] max-w-[calc(100vw-2rem)] gap-0 p-0"
          data-testid="advanced-filter-panel"
        >
          <TaskAdvancedFilterPanel
            filters={filters}
            onChange={onChange}
            onExitAdvanced={exitAdvanced}
            catalog={catalog}
            fieldLabels={fieldLabels}
          />
        </PopoverContent>
      </Popover>
    );
  }

  const valueHits = query
    ? TASK_FILTER_DIMENSIONS.flatMap((dimension) =>
        catalog[dimension]
          .filter((option) => matchesFilterQuery(option.label, query))
          .map((option) => ({ dimension, option })),
      ).slice(0, 50)
    : [];
  const fieldHits = query
    ? [...TASK_FILTER_DIMENSIONS].filter((key) =>
        matchesFilterQuery(sectionLabel(key), query),
      )
    : [];
  const renderDimension = (key: TaskFilterDimension) => (
    <SimpleDimensionMenu
      key={key}
      dimension={key}
      filters={filters}
      onChange={onChange}
      catalog={catalog}
      counts={counts}
      fieldLabels={fieldLabels}
    />
  );
  const renderSections = (pass: "active" | "rest" | "search") => (
    <>
      {(pass === "search" ? fieldHits : [...TASK_FILTER_DIMENSIONS]).map(
        (key) => {
          if (pass === "search" && !fieldHits.includes(key)) return null;
          if (pass !== "search" && activeKeys.has(key) !== (pass === "active")) {
            return null;
          }
          return renderDimension(key as TaskFilterDimension);
        },
      )}
    </>
  );

  return (
    <DropdownMenu
      onOpenChange={(next) => {
        setActiveAtOpen(next ? new Set(simpleActiveKeys) : null);
        if (!next) setSearch("");
      }}
    >
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} className="w-auto min-w-64 p-0">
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
              {fieldHits.length > 0 && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t(($) => $.filters.search_fields)}</DropdownMenuLabel>
                  {renderSections("search")}
                </DropdownMenuGroup>
              )}
              {fieldHits.length > 0 && valueHits.length > 0 && <DropdownMenuSeparator />}
              {valueHits.length > 0 && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t(($) => $.filters.search_values)}</DropdownMenuLabel>
                  {valueHits.map(({ dimension, option }) => {
                    const selected = simpleFieldValues(filters, dimension);
                    const checked = selected.includes(option.value);
                    const negated = filters.negatedFilters.includes(dimension);
                    return (
                      <DropdownMenuCheckboxItem
                        key={`${dimension}:${option.value}`}
                        checked={checked}
                        onCheckedChange={() =>
                          onChange(toggleTaskFilterValue(filters, dimension, option.value))
                        }
                        className={FILTER_ITEM_CLASS}
                      >
                        <HoverCheck checked={checked} />
                        <FieldIcon
                          dimension={dimension}
                          className="size-3.5 text-muted-foreground"
                        />
                        <span className="shrink-0 text-muted-foreground">
                          {fieldLabels[dimension]}
                        </span>
                        <FilterOperator negated={negated} />
                        {option.icon}
                        <span className="truncate">{option.label}</span>
                      </DropdownMenuCheckboxItem>
                    );
                  })}
                </DropdownMenuGroup>
              )}
              {fieldHits.length === 0 && valueHits.length === 0 && (
                <div className="px-2 py-3 text-center text-body text-muted-foreground">
                  {t(($) => $.filters.no_results)}
                </div>
              )}
            </>
          ) : (
            <>
              {activeKeys.size > 0 && (
                <>
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t(($) => $.filters.active_section)}</DropdownMenuLabel>
                    {renderSections("active")}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                </>
              )}
              {renderSections("rest")}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={openAdvanced}>
                <ListTree className="size-3.5" />
                {t(($) => $.filters.advanced_switch)}
              </DropdownMenuItem>
              {activeCount > 0 && (
                <DropdownMenuItem onClick={resetFilters}>
                  <X className="size-3.5" />
                  {t(($) => $.filters.reset)}
                </DropdownMenuItem>
              )}
            </>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Active filter chips

interface TaskFilterChip {
  key: string;
  icon: ReactNode;
  label: string;
  value: string;
  valueIcons?: ReactNode;
  negated?: boolean;
  onRemove: () => void;
}

function IconStack({ children }: { children: ReactNode[] }) {
  return (
    <span className="flex items-center -space-x-1">
      {children.map((child, index) => (
        <span
          key={index}
          className="inline-flex size-4 items-center justify-center rounded-full bg-background ring-1 ring-border"
        >
          {child}
        </span>
      ))}
    </span>
  );
}

function TaskFilterChipSpan({
  ref,
  chip,
  className,
  compact = false,
}: {
  ref?: Ref<HTMLSpanElement>;
  chip: TaskFilterChip;
  className?: string;
  compact?: boolean;
}) {
  const { t } = useT("tickets");
  const reduceMotion = useReducedMotion();
  const isPresent = useIsPresent();
  const removeLabel = t(($) => $.filters.chip_remove, { name: chip.label });
  const operator = chip.negated
    ? t(($) => $.filters.operator_is_not)
    : t(($) => $.filters.operator_is);
  return (
    <motion.span
      ref={ref}
      layout={reduceMotion ? false : "position"}
      inert={!isPresent || undefined}
      initial={reduceMotion ? false : { opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={
        reduceMotion
          ? { opacity: 0, transition: { duration: 0 } }
          : {
              opacity: 0,
              scale: 0.92,
              transition: { duration: UI_MOTION_DURATION.micro, ease: UI_EASE_IN },
            }
      }
      transition={reduceMotion ? { duration: 0 } : UI_SPRING_SNAPPY}
      title={compact ? `${chip.label} ${operator} ${chip.value}` : undefined}
      className={cn(
        "flex h-6 max-w-72 shrink-0 items-center gap-1.5 rounded-md bg-background pl-2 pr-1 text-caption shadow-surface",
        compact && "min-w-0 max-w-full shrink",
        className,
      )}
    >
      <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
        {chip.icon}
        {!compact && <span>{chip.label}</span>}
      </span>
      <span className="flex min-w-0 items-center gap-1">
        {chip.negated && <FilterOperator negated />}
        {chip.valueIcons}
        <span className="truncate font-medium">{chip.value}</span>
      </span>
      <TooltipHint label={removeLabel}>
        <button
          type="button"
          aria-label={removeLabel}
          onClick={chip.onRemove}
          className="flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      </TooltipHint>
    </motion.span>
  );
}

export function TaskFilterChipsBar({
  filters,
  onChange,
  tasks = [],
}: {
  filters: TaskFilterState;
  onChange: (next: TaskFilterState) => void;
  tasks?: readonly TaskFilterItem[];
}) {
  const { t } = useT("tickets");
  const reduceMotion = useReducedMotion();
  const { catalog, fieldLabels } = useTaskFilterCatalog(tasks);
  const negated = new Set(filters.negatedFilters);
  const chips: TaskFilterChip[] = [];

  for (const dimension of TASK_FILTER_DIMENSIONS) {
    const values = simpleFieldValues(filters, dimension);
    if (values.length === 0) continue;
    const options = catalog[dimension];
    const labels = values.map(
      (value) => options.find((option) => option.value === value)?.label ?? value,
    );
    const valueIcons = (
      <IconStack>
        {values.slice(0, 3).map((value) => (
          <span key={value} className="flex size-4 items-center justify-center">
            {options.find((option) => option.value === value)?.icon}
          </span>
        ))}
      </IconStack>
    );
    chips.push({
      key: dimension,
      icon: <FieldIcon dimension={dimension} className={CHIP_ICON_CLASS} />,
      label: fieldLabels[dimension],
      valueIcons,
      value: summarize(labels),
      negated: negated.has(dimension),
      onRemove: () => onChange(clearTaskFilterDimension(filters, dimension)),
    });
  }
  if (filters.advancedFilter !== null) {
    chips.push({
      key: "advanced",
      icon: <ListTree className={CHIP_ICON_CLASS} />,
      label: t(($) => $.filters.advanced_title),
      value: t(($) => $.filters.advanced_conditions, {
        count: countAdvancedConditions(filters.advancedFilter),
      }),
      onRemove: () => onChange({ ...filters, advancedFilter: null }),
    });
  }

  const clearAll = () => onChange(createEmptyTaskFilterState());

  return (
    <AnimatePresence initial={false}>
      {chips.length > 0 && (
        <motion.div
          key="task-filter-chips-bar"
          initial={
            reduceMotion
              ? false
              : { opacity: 0, height: 0, marginBottom: 0, overflow: "hidden" }
          }
          animate={{
            opacity: 1,
            height: "auto",
            marginBottom: 8,
            transition: {
              duration: reduceMotion ? 0 : UI_MOTION_DURATION.fast,
              ease: UI_EASE_OUT,
            },
            transitionEnd: { overflow: "visible" },
          }}
          exit={
            reduceMotion
              ? { opacity: 0, transition: { duration: 0 } }
              : {
                  opacity: 0,
                  height: 0,
                  marginBottom: 0,
                  overflow: "hidden",
                  transition: { duration: UI_MOTION_DURATION.micro, ease: UI_EASE_IN },
                }
          }
          className="mx-4 shrink-0"
        >
          <div className="relative flex flex-wrap items-center gap-1.5 rounded-lg bg-muted/50 px-2 py-1.5">
            <AnimatePresence initial={false} mode="popLayout">
              {chips.map((chip) => (
                <TaskFilterChipSpan key={chip.key} chip={chip} />
              ))}
            </AnimatePresence>
            <span className="ml-auto flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={clearAll}
                className="h-6 px-2 text-caption text-muted-foreground"
              >
                {t(($) => $.filters.chip_clear)}
              </Button>
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
