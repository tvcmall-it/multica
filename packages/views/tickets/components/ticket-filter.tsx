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
import { useAuthStore } from "@multica/core/auth";
import { dateOnlyToLocalDate, formatDateOnly, toDateOnly } from "@multica/core/issues/date";
import {
  UI_EASE_IN,
  UI_EASE_OUT,
  UI_MOTION_DURATION,
  UI_SPRING_SNAPPY,
} from "@multica/ui/lib/motion";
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
import { LazyCalendar } from "@multica/ui/components/ui/lazy-calendar";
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
  Archive,
  BellRing,
  Bot,
  BotOff,
  CalendarDays,
  ChevronDown,
  CircleDashed,
  CircleDot,
  CircleUser,
  Ellipsis,
  FolderKanban,
  FolderMinus,
  Inbox,
  ListTree,
  Plus,
  Search,
  SignalHigh,
  Star,
  Type,
  User,
  UserMinus,
  UserPen,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { isImeComposing } from "@multica/core/utils";
import { matchesPinyin } from "../../editor/extensions/pinyin-match";
import { useT } from "../../i18n";
import { FILTER_ITEM_CLASS, HoverCheck } from "../../common/hover-check";
import { CollectionFilterButton } from "../../layout/collection-page";
import { getTicketAgentSettings, listProjects, MOCK_CURRENT_USER } from "../mock-data";
import { listMembers } from "../permissions-data";
import {
  InitialAvatar,
  PriorityIcon,
  TicketStatusIcon,
  useTicketLabels,
} from "../labels";
import { TicketSourceIcon, TicketTypeIcon } from "./ticket-icons";
import {
  ADVANCED_FILTER_MAX_CONDITIONS,
  advancedFilterConditionSlots,
  advancedFilterFromSimple,
  clearTicketFilterDimension,
  computeTicketFacetCounts,
  countActiveTicketFilters,
  countAdvancedConditions,
  createEmptyTicketFilterState,
  createTicketFilterCondition,
  createTicketFilterGroup,
  editAdvancedFilter,
  FILTER_NONE_VALUE,
  simpleFieldValues,
  simpleFromAdvancedFilter,
  TICKET_CORE_FILTERS,
  TICKET_EXPECTED_LAUNCH_FILTERS,
  TICKET_FILTER_DIMENSIONS,
  TICKET_NULLABLE_FILTER_DIMENSIONS,
  TICKET_PRIORITY_ORDER,
  TICKET_PROJECT_STATUS_ORDER,
  TICKET_RELATION_FILTERS,
  TICKET_SOURCE_ORDER,
  TICKET_STATUS_ORDER,
  TICKET_TYPE_ORDER,
  ticketDateFieldLabelKey,
  ticketDatePresetLabelKey,
  ticketExpectedLaunchLabelKey,
  ticketHumanAssigneeName,
  ticketProjectStatusLabelKey,
  ticketRelationLabelKey,
  ticketAssignedAgent,
  type TicketAdvancedFilterGroup,
  type TicketAdvancedFilterNode,
  type TicketExpectedLaunchFilter,
  type TicketCoreFilter,
  type TicketDimensionCondition,
  type TicketFilterContext,
  type TicketFilterDate,
  type TicketFilterDateField,
  type TicketFilterDatePreset,
  type TicketFilterDimension,
  type TicketFilterState,
  type TicketFilterFacetCounts,
  type TicketProjectStatus,
  type TicketRelationFilter,
} from "./ticket-filter-model";
import type {
  TicketPriority,
  TicketSource,
  TicketStatus,
  TicketType,
  Ticket,
} from "../types";

export interface TicketFilterOption {
  value: string;
  label: string;
  icon: ReactNode;
  group?: string;
}

export type TicketFilterCatalog = Record<TicketFilterDimension, TicketFilterOption[]>;

const FIELD_ICONS = {
  status: CircleDot,
  priority: SignalHigh,
  type: Type,
  source: Inbox,
  core: Star,
  assignee: User,
  agent: Bot,
  creator: UserPen,
  relation: CircleUser,
  project: FolderKanban,
  projectStatus: CircleDashed,
  expectedLaunch: CalendarDays,
} satisfies Record<TicketFilterDimension, React.ComponentType<{ className?: string }>>;

const RELATION_ICONS = {
  assigned: CircleUser,
  created: UserPen,
  subscribed: BellRing,
} satisfies Record<TicketRelationFilter, React.ComponentType<{ className?: string }>>;

const CHIP_ICON_CLASS = "size-3 shrink-0 text-muted-foreground";

export function useTicketFilterContext(): TicketFilterContext {
  const user = useAuthStore((state) => state.user);
  const userName = user?.name || user?.email || MOCK_CURRENT_USER;
  return useMemo<TicketFilterContext>(
    () => ({
      members: listMembers(),
      agents: getTicketAgentSettings().agents,
      projects: listProjects(),
      currentUser: {
        name: userName,
        email: user?.email,
      },
    }),
    [user?.email, userName],
  );
}

function useTicketFilterCatalog(tickets: readonly Ticket[]) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const context = useTicketFilterContext();
  const fieldLabels = useMemo<Record<TicketFilterDimension, string>>(
    () => ({
      status: t(($) => $.filters.section_status),
      priority: t(($) => $.filters.section_priority),
      type: t(($) => $.filters.section_type),
      source: t(($) => $.filters.section_source),
      core: t(($) => $.filters.section_core),
      assignee: t(($) => $.filters.section_assignee),
      agent: t(($) => $.filters.section_agent),
      creator: t(($) => $.filters.section_creator),
      relation: t(($) => $.filters.section_relation),
      project: t(($) => $.filters.section_project),
      projectStatus: t(($) => $.filters.section_project_status),
      expectedLaunch: t(($) => $.filters.section_expected_launch),
    }),
    [t],
  );

  const catalog = useMemo<TicketFilterCatalog>(() => {
    const membersGroup = t(($) => $.filters.members_group);
    const agentsGroup = t(($) => $.filters.agents_group);
    const noneAssignee = t(($) => $.filters.no_assignee);
    const noneAgent = t(($) => $.filters.no_agent);
    const noneProject = t(($) => $.filters.no_project);

    const memberOptions = context.members.map<TicketFilterOption>((member) => ({
      value: `member:${member.id}`,
      label: member.name,
      group: membersGroup,
      icon: <InitialAvatar name={member.name} avatarUrl={member.avatarUrl} size="xs" />,
    }));
    const memberNames = new Set(context.members.map((member) => member.name));
    const observedNames = new Map<string, string>();
    for (const ticket of tickets) {
      const assigneeName = ticketHumanAssigneeName(ticket);
      if (assigneeName && !memberNames.has(assigneeName)) {
        observedNames.set(`member-name:${assigneeName}`, assigneeName);
      }
      const reporterName = ticket.reporterName?.trim();
      if (reporterName && !memberNames.has(reporterName)) {
        observedNames.set(`member-name:${reporterName}`, reporterName);
      }
    }
    const observedOptions = [...observedNames.entries()].map<TicketFilterOption>(
      ([value, label]) => ({
        value,
        label,
        group: membersGroup,
        icon: <InitialAvatar name={label} size="xs" />,
      }),
    );
    const creatorOptions = [...memberOptions, ...observedOptions];

    const configuredAgentOptions = context.agents.map<TicketFilterOption>((agent) => ({
      value: `agent:${agent.id}`,
      label: agent.name,
      group: agentsGroup,
      icon: (
        <InitialAvatar
          name={agent.name}
          avatarUrl={agent.avatarUrl}
          size="xs"
          kind="agent"
        />
      ),
    }));
    const configuredAgentIds = new Set(context.agents.map((agent) => agent.id));
    const configuredAgentNames = new Set(context.agents.map((agent) => agent.name));
    const observedAgents = new Map<string, string>();
    for (const ticket of tickets) {
      const assigned = ticketAssignedAgent(ticket);
      const name = assigned.name || assigned.id || "";
      if (!name) continue;
      if (
        (assigned.id && configuredAgentIds.has(assigned.id)) ||
        configuredAgentNames.has(name)
      ) {
        continue;
      }
      observedAgents.set(
        assigned.id ? `agent:${assigned.id}` : `agent-name:${name}`,
        name,
      );
    }
    const observedAgentOptions = [...observedAgents.entries()].map<TicketFilterOption>(
      ([value, label]) => ({
        value,
        label,
        group: agentsGroup,
        icon: <InitialAvatar name={label} size="xs" kind="agent" />,
      }),
    );

    return {
      status: TICKET_STATUS_ORDER.map((status) => ({
        value: status,
        label: labels.status[status],
        icon: <TicketStatusIcon status={status} className="size-3.5" />,
      })),
      priority: TICKET_PRIORITY_ORDER.map((priority) => ({
        value: priority,
        label: labels.priority[priority],
        icon: <PriorityIcon priority={priority} />,
      })),
      type: TICKET_TYPE_ORDER.map((type) => ({
        value: type,
        label: labels.type[type],
        icon: <TicketTypeIcon type={type} />,
      })),
      source: TICKET_SOURCE_ORDER.map((source) => ({
        value: source,
        label: labels.source[source],
        icon: <TicketSourceIcon source={source} />,
      })),
      core: TICKET_CORE_FILTERS.map((value) => ({
        value,
        label: value === "core" ? t(($) => $.filters.core_yes) : t(($) => $.filters.core_no),
        icon:
          value === "core" ? (
            <Star className="size-3.5 text-brand" />
          ) : (
            <CircleDashed className="size-3.5 text-muted-foreground" />
          ),
      })),
      assignee: [
        {
          value: FILTER_NONE_VALUE,
          label: noneAssignee,
          icon: <UserMinus className="size-3.5 text-muted-foreground" />,
        },
        ...memberOptions,
        ...observedOptions,
      ],
      agent: [
        {
          value: FILTER_NONE_VALUE,
          label: noneAgent,
          icon: <BotOff className="size-3.5 text-muted-foreground" />,
        },
        ...configuredAgentOptions,
        ...observedAgentOptions,
      ],
      creator: creatorOptions,
      relation: TICKET_RELATION_FILTERS.map((relation) => {
        const Icon = RELATION_ICONS[relation];
        return {
          value: relation,
          label: t(($) => $.filters[ticketRelationLabelKey(relation)]),
          icon: <Icon className="size-3.5 text-muted-foreground" />,
        };
      }),
      project: [
        {
          value: FILTER_NONE_VALUE,
          label: noneProject,
          icon: <FolderMinus className="size-3.5 text-muted-foreground" />,
        },
        ...context.projects.map((project) => ({
          value: project.id,
          label: project.name,
          icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
        })),
      ],
      projectStatus: TICKET_PROJECT_STATUS_ORDER.map((status) => ({
        value: status,
        label: t(($) => $.filters[ticketProjectStatusLabelKey(status)]),
        icon: (
          <span
            className={cn(
              "size-2 rounded-full",
              status === "active"
                ? "bg-success"
                : status === "paused"
                  ? "bg-warning"
                  : "bg-muted-foreground",
            )}
          />
        ),
      })),
      expectedLaunch: TICKET_EXPECTED_LAUNCH_FILTERS.map((bucket) => ({
        value: bucket,
        label: t(($) => $.filters[ticketExpectedLaunchLabelKey(bucket)]),
        icon: <CalendarDays className="size-3.5 text-muted-foreground" />,
      })),
    };
  }, [context, labels, t, tickets]);

  const counts = useMemo(
    () => computeTicketFacetCounts(tickets, context),
    [context, tickets],
  );

  return { context, catalog, counts, fieldLabels };
}

function matchesFilterQuery(text: string, query: string): boolean {
  if (!query) return true;
  return text.toLowerCase().includes(query) || matchesPinyin(text, query);
}

function countForOption(
  dimension: TicketFilterDimension,
  value: string,
  counts: TicketFilterFacetCounts,
): number {
  switch (dimension) {
    case "status":
      return counts.status.get(value) ?? 0;
    case "priority":
      return counts.priority.get(value) ?? 0;
    case "type":
      return counts.type.get(value) ?? 0;
    case "source":
      return counts.source.get(value) ?? 0;
    case "core":
      return counts.core.get(value) ?? 0;
    case "assignee":
      return value === FILTER_NONE_VALUE
        ? counts.noAssignee
        : (counts.assignee.get(value) ?? 0);
    case "agent":
      return value === FILTER_NONE_VALUE
        ? counts.noAgent
        : (counts.agent.get(value) ?? 0);
    case "creator":
      return counts.creator.get(value) ?? 0;
    case "project":
      return value === FILTER_NONE_VALUE
        ? counts.noProject
        : (counts.project.get(value) ?? 0);
    case "projectStatus":
      return counts.projectStatus.get(value) ?? 0;
    case "relation":
      return counts.relation.get(value) ?? 0;
    case "expectedLaunch":
      return counts.expectedLaunch.get(value) ?? 0;
  }
}

function summarize(names: readonly (string | undefined)[]): string {
  const first = names.find((name): name is string => !!name);
  if (first === undefined) return String(names.length);
  const rest = names.length - 1;
  return rest > 0 ? `${first} +${rest}` : first;
}

function selectedLabels(
  dimension: TicketFilterDimension,
  filters: TicketFilterState,
  catalog: TicketFilterCatalog,
): string[] {
  const values = simpleFieldValues(filters, dimension);
  return values.map(
    (value) =>
      catalog[dimension].find((option) => option.value === value)?.label ?? value,
  );
}

function toggleArrayValue<T extends string>(values: readonly T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

function FieldIcon({ dimension, className }: { dimension: TicketFilterDimension; className?: string }) {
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

function setSimpleValue(
  filters: TicketFilterState,
  dimension: TicketFilterDimension,
  value: string,
): TicketFilterState {
  switch (dimension) {
    case "status":
      return { ...filters, statusFilters: toggleArrayValue(filters.statusFilters, value as TicketStatus) };
    case "priority":
      return { ...filters, priorityFilters: toggleArrayValue(filters.priorityFilters, value as TicketPriority) };
    case "type":
      return { ...filters, typeFilters: toggleArrayValue(filters.typeFilters, value as TicketType) };
    case "source":
      return { ...filters, sourceFilters: toggleArrayValue(filters.sourceFilters, value as TicketSource) };
    case "core":
      return { ...filters, coreFilters: toggleArrayValue(filters.coreFilters, value as TicketCoreFilter) };
    case "assignee":
      if (value === FILTER_NONE_VALUE) {
        return { ...filters, includeNoAssignee: !filters.includeNoAssignee };
      }
      return { ...filters, assigneeFilters: toggleArrayValue(filters.assigneeFilters, value) };
    case "agent":
      if (value === FILTER_NONE_VALUE) {
        return { ...filters, includeNoAgent: !filters.includeNoAgent };
      }
      return { ...filters, agentFilters: toggleArrayValue(filters.agentFilters, value) };
    case "creator":
      return { ...filters, creatorFilters: toggleArrayValue(filters.creatorFilters, value) };
    case "project":
      if (value === FILTER_NONE_VALUE) {
        return { ...filters, includeNoProject: !filters.includeNoProject };
      }
      return { ...filters, projectFilters: toggleArrayValue(filters.projectFilters, value) };
    case "projectStatus":
      return {
        ...filters,
        projectStatusFilters: toggleArrayValue(
          filters.projectStatusFilters,
          value as TicketProjectStatus,
        ),
      };
    case "relation":
      return {
        ...filters,
        relationFilters: toggleArrayValue(filters.relationFilters, value as TicketRelationFilter),
      };
    case "expectedLaunch":
      return {
        ...filters,
        expectedLaunchFilters: toggleArrayValue(
          filters.expectedLaunchFilters,
          value as TicketExpectedLaunchFilter,
        ),
      };
  }
}

// ---------------------------------------------------------------------------
// Simple menu shared controls

function ChoiceContent({
  dimension,
  options,
  selected,
  counts,
  searchable = false,
  onToggle,
}: {
  dimension: TicketFilterDimension;
  options: readonly TicketFilterOption[];
  selected: readonly string[];
  counts: TicketFilterFacetCounts;
  searchable?: boolean;
  onToggle: (value: string) => void;
}) {
  const { t } = useT("tickets");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const filtered = options.filter((option) =>
    matchesFilterQuery(option.label, query),
  );
  const groups: { group?: string; options: TicketFilterOption[] }[] = [];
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
              const count = countForOption(dimension, option.value, counts);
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
                      {t(($) => $.filters.ticket_count, { count })}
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

function DateSubContent({
  value,
  onChange,
}: {
  value: TicketFilterDate | null;
  onChange: (filter: TicketFilterDate | null) => void;
}) {
  const { t } = useT("tickets");
  const [field, setField] = useState<TicketFilterDateField>(value?.field ?? "created_at");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [range, setRange] = useState<{ from: Date | undefined; to?: Date } | undefined>(
    () => {
      if (!value || "preset" in value) return undefined;
      const from = dateOnlyToLocalDate(value.from);
      if (!from) return undefined;
      return { from, to: dateOnlyToLocalDate(value.to) };
    },
  );

  const setFieldValue = (next: TicketFilterDateField) => {
    setField(next);
    if (value) onChange({ ...value, field: next });
  };
  const applyPreset = (preset: TicketFilterDatePreset) => {
    setRange(undefined);
    onChange({ field, preset });
  };
  const applyCustom = () => {
    if (!range?.from) return;
    const from = range.from <= (range.to ?? range.from) ? range.from : (range.to ?? range.from);
    const to = range.from <= (range.to ?? range.from) ? (range.to ?? range.from) : range.from;
    onChange({ field, from: toDateOnly(from), to: toDateOnly(to) });
    setCalendarOpen(false);
  };

  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{t(($) => $.filters.date_field)}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={field}
          onValueChange={(next) => setFieldValue(next as TicketFilterDateField)}
        >
          {(["created_at", "updated_at"] as const).map((option) => (
            <DropdownMenuRadioItem key={option} value={option} closeOnClick={false}>
              {t(($) => $.filters[ticketDateFieldLabelKey(option)])}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      {(["today", "last_3_days", "last_7_days"] as const).map((preset) => (
        <DropdownMenuItem
          key={preset}
          closeOnClick={false}
          onClick={() => applyPreset(preset)}
        >
          {t(($) => $.filters[ticketDatePresetLabelKey(preset)])}
        </DropdownMenuItem>
      ))}
      <div className="px-1.5 py-1">
        <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-full justify-start px-0 text-body font-normal"
              >
                {t(($) => $.filters.date_custom_range)}
              </Button>
            }
          />
          <PopoverContent align="start" side="right" className="w-auto gap-0 p-0">
            <LazyCalendar
              autoFocus
              mode="range"
              selected={range}
              onSelect={(next) => setRange(next)}
              captionLayout="dropdown"
            />
            <div className="flex justify-end border-t p-2">
              <Button size="sm" onClick={applyCustom} disabled={!range?.from}>
                {t(($) => $.filters.date_apply)}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {value && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            closeOnClick={false}
            onClick={() => {
              setRange(undefined);
              onChange(null);
            }}
          >
            {t(($) => $.filters.date_clear)}
          </DropdownMenuItem>
        </>
      )}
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
  dimension: TicketFilterDimension;
  filters: TicketFilterState;
  onChange: (next: TicketFilterState) => void;
  catalog: TicketFilterCatalog;
  counts: TicketFilterFacetCounts;
  fieldLabels: Record<TicketFilterDimension, string>;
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
            dimension === "agent" ||
            dimension === "creator" ||
            dimension === "project"
          }
          onToggle={(value) =>
            onChange(setSimpleValue(filters, dimension, value))
          }
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function SimpleDateMenu({
  filters,
  onChange,
}: {
  filters: TicketFilterState;
  onChange: (next: TicketFilterState) => void;
}) {
  const { t } = useT("tickets");
  const value = filters.dateFilter;
  const label = value
    ? `${t(($) => $.filters[ticketDateFieldLabelKey(value.field)])}: ${
        "preset" in value
          ? t(($) => $.filters[ticketDatePresetLabelKey(value.preset)])
          : value.from === value.to
            ? formatDateOnly(value.from, { month: "short", day: "numeric" }) || value.from
            : `${formatDateOnly(value.from, { month: "short", day: "numeric" }) || value.from} - ${
                formatDateOnly(value.to, { month: "short", day: "numeric" }) || value.to
              }`
      }`
    : null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <CalendarDays className="size-3.5" />
        <span className="flex-1">{t(($) => $.filters.section_date)}</span>
        {label && (
          <span className="max-w-36 truncate text-caption font-medium text-primary">
            {label}
          </span>
        )}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-56">
        <DateSubContent
          value={value}
          onChange={(dateFilter) => onChange({ ...filters, dateFilter })}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// ---------------------------------------------------------------------------
// Advanced filter panel

interface FieldOption {
  field: TicketFilterDimension;
  label: string;
  icon: ReactNode;
}

interface ConditionFields {
  builtIn: FieldOption[];
  describe: (field: TicketFilterDimension) => FieldOption;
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

function useJoinWord() {
  const { t } = useT("tickets");
  return (match: "all" | "any") =>
    match === "any" ? t(($) => $.filters.advanced_or) : t(($) => $.filters.advanced_and);
}

const CONNECTOR_CLASS = "flex h-7 w-14 shrink-0 items-center text-caption text-muted-foreground";
const ROW_SELECT_CLASS = "h-7 rounded-md text-caption";
const VALUE_TRIGGER_CLASS =
  "flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input px-2 text-left text-caption outline-none hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 dark:bg-input/30";

function RowConnector({ index, match }: { index: number; match: "all" | "any" }) {
  const { t } = useT("tickets");
  const joinWord = useJoinWord();
  return (
    <span className={CONNECTOR_CLASS}>
      {index === 0 ? t(($) => $.filters.advanced_where) : joinWord(match)}
    </span>
  );
}

function FieldPickerMenu({
  fields,
  trigger,
  heading,
  defaultOpen,
  onOpenChange,
  onPick,
}: {
  fields: ConditionFields;
  trigger: React.ReactElement;
  heading?: string;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onPick: (field: TicketFilterDimension) => void;
}) {
  return (
    <DropdownMenu defaultOpen={defaultOpen} onOpenChange={(open) => onOpenChange?.(open)}>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="start" className="w-52">
        {heading && (
          <DropdownMenuGroup>
            <DropdownMenuLabel>{heading}</DropdownMenuLabel>
          </DropdownMenuGroup>
        )}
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

type TicketFilterOperator = "is" | "is_not" | "is_empty" | "is_not_empty";

function operatorsFor(field: TicketFilterDimension): TicketFilterOperator[] {
  const nullable = TICKET_NULLABLE_FILTER_DIMENSIONS.includes(field);
  return nullable
    ? ["is", "is_not", "is_empty", "is_not_empty"]
    : ["is", "is_not"];
}

function conditionOperator(condition: TicketDimensionCondition): TicketFilterOperator {
  const values = condition.values;
  if (
    TICKET_NULLABLE_FILTER_DIMENSIONS.includes(condition.field) &&
    values.length === 1 &&
    values[0] === FILTER_NONE_VALUE
  ) {
    return condition.negated ? "is_not_empty" : "is_empty";
  }
  return condition.negated ? "is_not" : "is";
}

function isEmptinessOperator(op: TicketFilterOperator): boolean {
  return op === "is_empty" || op === "is_not_empty";
}

function withConditionOperator(
  condition: TicketDimensionCondition,
  field: TicketFilterDimension,
  op: TicketFilterOperator,
): TicketDimensionCondition {
  const nullable = TICKET_NULLABLE_FILTER_DIMENSIONS.includes(field);
  if (isEmptinessOperator(op)) {
    if (!nullable) return { ...condition, negated: false };
    return {
      ...condition,
      negated: op === "is_not_empty",
      values: [FILTER_NONE_VALUE],
    };
  }
  const wasEmpty = conditionOperator(condition) === "is_empty" || conditionOperator(condition) === "is_not_empty";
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
  condition: TicketDimensionCondition;
  options: readonly TicketFilterOption[];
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
  canAdd,
  onEdit,
  onTurnIntoGroup,
}: {
  condition: TicketDimensionCondition;
  fields: ConditionFields;
  catalog: TicketFilterCatalog;
  canAdd: boolean;
  onEdit: (edit: (node: TicketAdvancedFilterNode) => TicketAdvancedFilterNode[]) => void;
  onTurnIntoGroup?: () => void;
}) {
  const { t } = useT("tickets");
  const current = fields.describe(condition.field);
  const [pendingOp, setPendingOp] = useState<TicketFilterOperator | null>(null);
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
  const operatorLabelText = (op: TicketFilterOperator): string => {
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
  const replace = (next: TicketDimensionCondition) => onEdit(() => [next]);
  const setValues = (next: TicketDimensionCondition) => {
    setPendingOp(operator);
    replace(next);
  };
  return (
    <>
      <Select
        items={fieldItems}
        value={condition.field}
        onValueChange={(next) => {
          if (next && next !== condition.field) {
            setPendingOp(null);
            replace(createTicketFilterCondition(next as TicketFilterDimension));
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
          const op = next as TicketFilterOperator;
          setPendingOp(op);
          replace(withConditionOperator(condition, condition.field, op));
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
          onChange={(values) => setValues({ ...condition, values })}
        />
      )}
      <RowActions>
        {onTurnIntoGroup && (
          <DropdownMenuItem onClick={onTurnIntoGroup}>
            {t(($) => $.filters.advanced_turn_into_group)}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          disabled={!canAdd}
          onClick={() =>
            onEdit((node) => [
              node,
              createTicketFilterCondition(
                condition.field,
                [...condition.values],
                condition.negated,
              ),
            ])
          }
        >
          {t(($) => $.filters.advanced_duplicate)}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={() => onEdit(() => [])}>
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

function FilterGroupCard({
  group,
  fields,
  catalog,
  canAdd,
  openAddMenu,
  onAddMenuClosed,
  edit,
  onAppend,
  onMatchChange,
  onDelete,
}: {
  group: TicketAdvancedFilterGroup;
  fields: ConditionFields;
  catalog: TicketFilterCatalog;
  canAdd: boolean;
  openAddMenu: boolean;
  onAddMenuClosed: () => void;
  edit: (id: string) => (fn: (node: TicketAdvancedFilterNode) => TicketAdvancedFilterNode[]) => void;
  onAppend: (node: TicketAdvancedFilterNode) => void;
  onMatchChange: (match: "all" | "any") => void;
  onDelete: () => void;
}) {
  const { t } = useT("tickets");
  const joinWord = useJoinWord();
  const addMenu = (
    <FieldPickerMenu
      fields={fields}
      heading={t(($) => $.filters.advanced_add_to_group)}
      defaultOpen={openAddMenu && canAdd}
      onOpenChange={(open) => {
        if (!open) onAddMenuClosed();
      }}
      trigger={<AddButton disabled={!canAdd}>{t(($) => $.filters.advanced_add_condition)}</AddButton>}
      onPick={(field) => {
        onAddMenuClosed();
        onAppend(createTicketFilterCondition(field));
      }}
    />
  );
  return (
    <div
      className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg border border-border bg-muted/40 p-2"
      data-testid="advanced-filter-group"
    >
      <div className="flex items-center gap-1.5">
        <span className="pl-1 text-caption text-muted-foreground">
          {t(($) => $.filters.advanced_group_match_leading)}
        </span>
        <MatchSelect value={group.match} onChange={onMatchChange} />
        <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
          {t(($) => $.filters.advanced_group_match_trailing)}
        </span>
        <RowActions>
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            {t(($) => $.filters.advanced_delete_group)}
          </DropdownMenuItem>
        </RowActions>
      </div>
      {group.children.length === 0 ? (
        <div className="flex items-center gap-2 rounded-md border border-dashed border-border p-0.5">
          {addMenu}
          <span className="min-w-0 truncate text-caption text-muted-foreground">
            {t(($) => $.filters.advanced_group_hint, { word: joinWord(group.match) })}
          </span>
        </div>
      ) : (
        <>
          {group.children.map((child, index) =>
            child.type === "condition" ? (
              <div key={child.id} className="flex items-start gap-1.5">
                <RowConnector index={index} match={group.match} />
                <ConditionRow
                  condition={child}
                  fields={fields}
                  catalog={catalog}
                  canAdd={canAdd}
                  onEdit={edit(child.id)}
                />
              </div>
            ) : null,
          )}
          <div>{addMenu}</div>
        </>
      )}
    </div>
  );
}

function TicketAdvancedFilterPanel({
  filters,
  onChange,
  onExitAdvanced,
  catalog,
  fieldLabels,
}: {
  filters: TicketFilterState;
  onChange: (next: TicketFilterState) => void;
  onExitAdvanced: () => void;
  catalog: TicketFilterCatalog;
  fieldLabels: Record<TicketFilterDimension, string>;
}) {
  const { t } = useT("tickets");
  const emptyRoot = useMemo(() => createTicketFilterGroup(), []);
  const root = filters.advancedFilter ?? emptyRoot;
  const fields = useMemo<ConditionFields>(() => {
    const dimension = (field: TicketFilterDimension): FieldOption => ({
      field,
      label: fieldLabels[field],
      icon: <FieldIcon dimension={field} className="size-3.5 text-muted-foreground" />,
    });
    return {
      builtIn: TICKET_FILTER_DIMENSIONS.map(dimension),
      describe: dimension,
    };
  }, [fieldLabels]);
  const canAdd = advancedFilterConditionSlots(root) < ADVANCED_FILTER_MAX_CONDITIONS;
  const representable = simpleFromAdvancedFilter(root) !== null;
  const setRoot = (next: TicketAdvancedFilterGroup) =>
    onChange({ ...filters, advancedFilter: next });
  const edit =
    (id: string) =>
    (fn: (node: TicketAdvancedFilterNode) => TicketAdvancedFilterNode[]) =>
      setRoot(editAdvancedFilter(root, id, fn));
  const append = (groupId: string, node: TicketAdvancedFilterNode) =>
    edit(groupId)((group) => [
      { ...(group as TicketAdvancedFilterGroup), children: [...(group as TicketAdvancedFilterGroup).children, node] },
    ]);
  const setMatch = (groupId: string) => (match: "all" | "any") =>
    edit(groupId)((group) => [{ ...(group as TicketAdvancedFilterGroup), match }]);
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const newGroup = (children: TicketAdvancedFilterNode[] = []) =>
    createTicketFilterGroup(root.match === "all" ? "any" : "all", children);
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

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1.5 px-3 pt-3 pb-2">
        <ListTree className="size-3.5 text-muted-foreground" />
        <span className="font-medium">{t(($) => $.filters.advanced_title)}</span>
        <span className="ml-2 text-caption text-muted-foreground">
          {t(($) => $.filters.advanced_match_leading)}
        </span>
        <MatchSelect value={root.match} onChange={setMatch(root.id)} />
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
            <RowConnector index={index} match={root.match} />
            {child.type === "condition" ? (
              <ConditionRow
                condition={child}
                fields={fields}
                catalog={catalog}
                canAdd={canAdd}
                onEdit={edit(child.id)}
                onTurnIntoGroup={() => {
                  const group = newGroup([child]);
                  edit(child.id)(() => [group]);
                  setOpenGroupId(group.id);
                }}
              />
            ) : (
              <FilterGroupCard
                group={child}
                fields={fields}
                catalog={catalog}
                canAdd={canAdd}
                openAddMenu={openGroupId === child.id}
                onAddMenuClosed={() => setOpenGroupId(null)}
                edit={edit}
                onAppend={(node) => append(child.id, node)}
                onMatchChange={setMatch(child.id)}
                onDelete={() => edit(child.id)(() => [])}
              />
            )}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1 px-2 py-1.5">
        <FieldPickerMenu
          fields={fields}
          trigger={<AddButton disabled={!canAdd}>{t(($) => $.filters.advanced_add_condition)}</AddButton>}
          onPick={(field) => append(root.id, createTicketFilterCondition(field))}
        />
        <AddButton
          disabled={!canAdd}
          onClick={() => {
            const group = newGroup();
            append(root.id, group);
            setOpenGroupId(group.id);
          }}
        >
          {t(($) => $.filters.advanced_add_group)}
        </AddButton>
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
          onClick={() => setRoot(createTicketFilterGroup(root.match))}
        >
          {t(($) => $.filters.advanced_clear)}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filter menu trigger + body

export function TicketFilterMenu({
  filters,
  onChange,
  tickets = [],
  align = "start",
}: {
  filters: TicketFilterState;
  onChange: (next: TicketFilterState) => void;
  tickets?: readonly Ticket[];
  align?: "start" | "end";
}) {
  const { t } = useT("tickets");
  const { catalog, counts, fieldLabels } = useTicketFilterCatalog(tickets);
  const [search, setSearch] = useState("");
  const [activeAtOpen, setActiveAtOpen] = useState<ReadonlySet<string> | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const query = search.trim().toLowerCase();
  const advancedMode = filters.advancedFilter !== null;
  const activeCount = countActiveTicketFilters(filters);

  useEffect(() => {
    if (!advancedMode) setPanelOpen(false);
  }, [advancedMode]);

  const simpleActiveKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const dimension of TICKET_FILTER_DIMENSIONS) {
      if (simpleFieldValues(filters, dimension).length > 0) keys.add(dimension);
    }
    if (filters.dateFilter) keys.add("date");
    return keys;
  }, [filters]);

  const activeKeys = activeAtOpen ?? simpleActiveKeys;
  const sectionLabel = (key: string): string => {
    if (key === "date") return t(($) => $.filters.section_date);
    return fieldLabels[key as TicketFilterDimension] ?? "";
  };
  const openAdvanced = () => {
    const advancedFilter = advancedFilterFromSimple(filters, filters.negatedFilters);
    onChange({
      ...createEmptyTicketFilterState(),
      dateFilter: filters.dateFilter,
      includeArchived: filters.includeArchived,
      onlyArchived: filters.onlyArchived,
      advancedFilter,
    });
    setPanelOpen(true);
  };
  const exitAdvanced = () => {
    const simple = simpleFromAdvancedFilter(filters.advancedFilter);
    if (!simple) return;
    onChange({
      ...createEmptyTicketFilterState(),
      ...simple,
      dateFilter: filters.dateFilter,
      includeArchived: filters.includeArchived,
      onlyArchived: filters.onlyArchived,
      advancedFilter: null,
    });
    setPanelOpen(false);
  };
  const resetFilters = () => {
    onChange(createEmptyTicketFilterState());
  };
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

  if (advancedMode) {
    return (
      <Popover open={panelOpen} onOpenChange={setPanelOpen}>
        <PopoverTrigger render={trigger} />
        <PopoverContent
          align={align}
          className="w-[680px] max-w-[calc(100vw-2rem)] gap-0 p-0"
          data-testid="advanced-filter-panel"
        >
          <TicketAdvancedFilterPanel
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
    ? TICKET_FILTER_DIMENSIONS.flatMap((dimension) =>
        catalog[dimension]
          .filter((option) => matchesFilterQuery(option.label, query))
          .map((option) => ({ dimension, option })),
      ).slice(0, 50)
    : [];
  const fieldHits = query
    ? [...TICKET_FILTER_DIMENSIONS, "date"].filter((key) =>
        matchesFilterQuery(sectionLabel(key), query),
      )
    : [];
  const renderDimension = (key: TicketFilterDimension | "date") =>
    key === "date" ? (
      <SimpleDateMenu key="date" filters={filters} onChange={onChange} />
    ) : (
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
  const inPass = (key: string, pass: "active" | "rest") =>
    activeKeys.has(key) === (pass === "active");
  const renderSections = (pass: "active" | "rest" | "search") => (
    <>
      {(pass === "search"
        ? fieldHits
        : [...TICKET_FILTER_DIMENSIONS, "date"]
      ).map((key) => {
        if (pass === "search" && !fieldHits.includes(key)) return null;
        if (pass !== "search" && !inPass(key, pass)) return null;
        return renderDimension(key as TicketFilterDimension | "date");
      })}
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
                          onChange(setSimpleValue(filters, dimension, option.value))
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
              <DropdownMenuCheckboxItem
                checked={Boolean(filters.includeArchived || filters.onlyArchived)}
                onCheckedChange={(checked) =>
                  onChange({
                    ...filters,
                    includeArchived: checked === true,
                    onlyArchived:
                      checked === true ? Boolean(filters.onlyArchived) : false,
                  })
                }
                className={FILTER_ITEM_CLASS}
              >
                <HoverCheck checked={Boolean(filters.includeArchived || filters.onlyArchived)} />
                <Archive className="size-3.5 text-muted-foreground" />
                {t(($) => $.filters.include_archived)}
              </DropdownMenuCheckboxItem>
              {(filters.includeArchived || filters.onlyArchived) && (
                <DropdownMenuCheckboxItem
                  checked={Boolean(filters.onlyArchived)}
                  onCheckedChange={(checked) =>
                    onChange({
                      ...filters,
                      includeArchived: true,
                      onlyArchived: checked === true,
                    })
                  }
                  className={cn(FILTER_ITEM_CLASS, "pl-6")}
                >
                  <HoverCheck checked={Boolean(filters.onlyArchived)} />
                  {t(($) => $.filters.only_archived)}
                </DropdownMenuCheckboxItem>
              )}
              <DropdownMenuSeparator />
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
// Active filter chips (copied from the Issues filter chips bar)

interface TicketFilterChip {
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

function TicketFilterChipSpan({
  ref,
  chip,
  className,
  compact = false,
}: {
  ref?: Ref<HTMLSpanElement>;
  chip: TicketFilterChip;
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

export function TicketFilterChipsBar({
  filters,
  onChange,
  tickets = [],
}: {
  filters: TicketFilterState;
  onChange: (next: TicketFilterState) => void;
  tickets?: readonly Ticket[];
}) {
  const { t } = useT("tickets");
  const reduceMotion = useReducedMotion();
  const { catalog, fieldLabels } = useTicketFilterCatalog(tickets);
  const negated = new Set(filters.negatedFilters);
  const chips: TicketFilterChip[] = [];

  for (const dimension of TICKET_FILTER_DIMENSIONS) {
    const values = simpleFieldValues(filters, dimension);
    if (values.length === 0) continue;
    const options = catalog[dimension];
    const labels = values.map(
      (value) => options.find((option) => option.value === value)?.label ?? value,
    );
    const valueIcons =
      values.length > 0
        ? (
            <IconStack>
              {values.slice(0, 3).map((value) => (
                <span key={value} className="flex size-4 items-center justify-center">
                  {options.find((option) => option.value === value)?.icon}
                </span>
              ))}
            </IconStack>
          )
        : undefined;
    chips.push({
      key: dimension,
      icon: <FieldIcon dimension={dimension} className={CHIP_ICON_CLASS} />,
      label: fieldLabels[dimension],
      valueIcons,
      value: summarize(labels),
      negated: negated.has(dimension),
      onRemove: () => onChange(clearTicketFilterDimension(filters, dimension)),
    });
  }
  if (filters.includeArchived || filters.onlyArchived) {
    chips.push({
      key: "archived",
      icon: <Archive className={CHIP_ICON_CLASS} />,
      label: t(($) => $.filters.archived_section),
      value: t(($) =>
        filters.onlyArchived
          ? $.filters.only_archived
          : $.detail.archived_label,
      ),
      onRemove: () =>
        onChange({ ...filters, includeArchived: false, onlyArchived: false }),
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
  if (filters.dateFilter) {
    const date = filters.dateFilter;
    const short = (dateOnly: string) => {
      const [, month, day] = dateOnly.split("-");
      return `${Number(month)}/${Number(day)}`;
    };
    chips.push({
      key: "date",
      icon: <CalendarDays className={CHIP_ICON_CLASS} />,
      label: t(($) => $.filters[ticketDateFieldLabelKey(date.field)]),
      value:
        "preset" in date
          ? t(($) => $.filters[ticketDatePresetLabelKey(date.preset)])
          : date.from === date.to
            ? short(date.from)
            : `${short(date.from)} - ${short(date.to)}`,
      onRemove: () => onChange({ ...filters, dateFilter: null }),
    });
  }

  const clearAll = () => onChange(createEmptyTicketFilterState());

  return (
    <AnimatePresence initial={false}>
      {chips.length > 0 && (
        <motion.div
          key="ticket-filter-chips-bar"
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
                <TicketFilterChipSpan key={chip.key} chip={chip} />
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
