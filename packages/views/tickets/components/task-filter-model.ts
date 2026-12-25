import { createSafeId } from "@multica/core/utils";
import type {
  IssueRole,
  IssueStatus,
  LinkedIssue,
  Project,
  Ticket,
  TicketPriority,
} from "../types";
import type { TeamMember } from "../permissions-data";

export type TaskFilterDimension =
  | "status"
  | "priority"
  | "assignee"
  | "role"
  | "project"
  | "version"
  | "planning";

export const TASK_FILTER_DIMENSIONS: readonly TaskFilterDimension[] = [
  "status",
  "priority",
  "assignee",
  "role",
  "project",
  "version",
  "planning",
];

export const TASK_FILTER_NULLABLE_DIMENSIONS: readonly TaskFilterDimension[] = [
  "priority",
  "assignee",
  "project",
  "version",
  "planning",
];

export const TASK_STATUS_ORDER: readonly IssueStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "done",
  "cancelled",
];
export const TASK_PRIORITY_ORDER: readonly TicketPriority[] = [
  "p0",
  "p1",
  "p2",
  "p3",
];
export const TASK_ROLE_ORDER: readonly IssueRole[] = [
  "development",
  "testing",
  "review",
  "fix",
  "other",
];

export const FILTER_NONE_VALUE = "none";

export interface TaskFilterItem {
  ticket: Ticket;
  issue: LinkedIssue;
  planNames?: readonly string[];
}

export interface TaskSimpleFilterFields {
  statusFilters: IssueStatus[];
  priorityFilters: string[];
  assigneeFilters: string[];
  roleFilters: IssueRole[];
  projectFilters: string[];
  versionFilters: string[];
  planningFilters: string[];
}

export interface TaskDimensionCondition {
  type: "condition";
  id: string;
  field: TaskFilterDimension;
  negated: boolean;
  values: string[];
}

export interface TaskAdvancedFilter {
  type: "group";
  id: string;
  match: "all" | "any";
  children: TaskDimensionCondition[];
}

export interface TaskFilterState extends TaskSimpleFilterFields {
  negatedFilters: TaskFilterDimension[];
  advancedFilter: TaskAdvancedFilter | null;
}

export interface TaskFilterContext {
  members: TeamMember[];
  projects: Project[];
}

export interface TaskFilterFacetCounts {
  status: Map<string, number>;
  priority: Map<string, number>;
  assignee: Map<string, number>;
  role: Map<string, number>;
  project: Map<string, number>;
  version: Map<string, number>;
  planning: Map<string, number>;
}

export function createEmptyTaskFilterState(): TaskFilterState {
  return {
    statusFilters: [],
    priorityFilters: [],
    assigneeFilters: [],
    roleFilters: [],
    projectFilters: [],
    versionFilters: [],
    planningFilters: [],
    negatedFilters: [],
    advancedFilter: null,
  };
}

export function createTaskFilterCondition(
  field: TaskFilterDimension,
  values: string[] = [],
  negated = false,
): TaskDimensionCondition {
  return { type: "condition", id: createSafeId(), field, negated, values };
}

export function createTaskAdvancedFilter(
  match: "all" | "any" = "all",
  children: TaskDimensionCondition[] = [],
): TaskAdvancedFilter {
  return { type: "group", id: createSafeId(), match, children };
}

export function simpleFieldValues(
  fields: TaskSimpleFilterFields,
  field: TaskFilterDimension,
): string[] {
  switch (field) {
    case "status":
      return fields.statusFilters;
    case "priority":
      return fields.priorityFilters;
    case "assignee":
      return fields.assigneeFilters;
    case "role":
      return fields.roleFilters;
    case "project":
      return fields.projectFilters;
    case "version":
      return fields.versionFilters;
    case "planning":
      return fields.planningFilters;
  }
}

function setSimpleValues(
  filters: TaskFilterState,
  field: TaskFilterDimension,
  values: string[],
): TaskFilterState {
  switch (field) {
    case "status":
      return { ...filters, statusFilters: values as IssueStatus[] };
    case "priority":
      return { ...filters, priorityFilters: values };
    case "assignee":
      return { ...filters, assigneeFilters: values };
    case "role":
      return { ...filters, roleFilters: values as IssueRole[] };
    case "project":
      return { ...filters, projectFilters: values };
    case "version":
      return { ...filters, versionFilters: values };
    case "planning":
      return { ...filters, planningFilters: values };
  }
}

export function toggleTaskFilterValue(
  filters: TaskFilterState,
  field: TaskFilterDimension,
  value: string,
): TaskFilterState {
  const current = simpleFieldValues(filters, field);
  const next = current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
  return setSimpleValues(filters, field, next);
}

export function clearTaskFilterDimension(
  filters: TaskFilterState,
  field: TaskFilterDimension,
): TaskFilterState {
  return {
    ...setSimpleValues(filters, field, []),
    negatedFilters: filters.negatedFilters.filter((item) => item !== field),
  };
}

export function countAdvancedConditions(
  group: TaskAdvancedFilter | null | undefined,
): number {
  if (!group) return 0;
  return group.children.filter((child) => child.values.length > 0).length;
}

export function countActiveTaskFilters(filters: TaskFilterState): number {
  let count = 0;
  for (const field of TASK_FILTER_DIMENSIONS) {
    if (simpleFieldValues(filters, field).length > 0) count += 1;
  }
  if (filters.advancedFilter) count += countAdvancedConditions(filters.advancedFilter);
  return count;
}

export function advancedFilterFromSimple(
  filters: TaskFilterState,
): TaskAdvancedFilter {
  const children = TASK_FILTER_DIMENSIONS.flatMap((field) => {
    const values = simpleFieldValues(filters, field);
    return values.length > 0
      ? [createTaskFilterCondition(field, [...values], filters.negatedFilters.includes(field))]
      : [];
  });
  return createTaskAdvancedFilter("all", children);
}

export function simpleFromAdvancedFilter(
  group: TaskAdvancedFilter | null | undefined,
): (TaskSimpleFilterFields & { negatedFilters: TaskFilterDimension[] }) | null {
  const fields: TaskSimpleFilterFields = {
    statusFilters: [],
    priorityFilters: [],
    assigneeFilters: [],
    roleFilters: [],
    projectFilters: [],
    versionFilters: [],
    planningFilters: [],
  };
  if (!group) return { ...fields, negatedFilters: [] };
  const active = group.children.filter((child) => child.values.length > 0);
  if (group.match === "any" && active.length > 1) return null;
  const seen = new Set<TaskFilterDimension>();
  const negated: TaskFilterDimension[] = [];
  for (const child of active) {
    if (seen.has(child.field)) return null;
    seen.add(child.field);
    if (child.negated) negated.push(child.field);
    fields[`${child.field}Filters`] = [...child.values] as never;
  }
  return {
    ...fields,
    negatedFilters: TASK_FILTER_DIMENSIONS.filter((field) => negated.includes(field)),
  };
}

const UNASSIGNED_NAMES = new Set(["", "未分配", "待分配"]);

export function taskAssigneeValue(
  issue: Pick<LinkedIssue, "assignee" | "assigneeId" | "assigneeType">,
  context: Pick<TaskFilterContext, "members">,
): string {
  const name = issue.assignee?.trim() ?? "";
  if (UNASSIGNED_NAMES.has(name)) return FILTER_NONE_VALUE;
  if (issue.assigneeType === "agent") {
    return `agent:${issue.assigneeId || name}`;
  }
  if (issue.assigneeType === "squad") {
    return `squad:${issue.assigneeId || name}`;
  }
  const member = context.members.find(
    (item) =>
      (issue.assigneeId && (item.id === issue.assigneeId || item.userId === issue.assigneeId)) ||
      item.name === name,
  );
  return member ? `member:${member.id}` : `member-name:${name}`;
}

export function taskProjectValue(
  issue: Pick<LinkedIssue, "projectId" | "projectName">,
): string {
  if (issue.projectId) return issue.projectId;
  const name = issue.projectName?.trim();
  return name ? `project-name:${name}` : FILTER_NONE_VALUE;
}

export function taskVersionValue(
  issue: Pick<LinkedIssue, "versionId" | "versionName">,
): string {
  if (issue.versionName?.trim()) {
    return issue.versionId || `version-name:${issue.versionName.trim()}`;
  }
  return issue.versionId || FILTER_NONE_VALUE;
}

export function taskDimensionValues(
  item: TaskFilterItem,
  field: TaskFilterDimension,
  context: Pick<TaskFilterContext, "members">,
): string[] {
  switch (field) {
    case "status":
      return [item.issue.status];
    case "priority":
      return [item.issue.priority ?? FILTER_NONE_VALUE];
    case "assignee":
      return [taskAssigneeValue(item.issue, context)];
    case "role":
      return [item.issue.role];
    case "project":
      return [taskProjectValue(item.issue)];
    case "version":
      return [taskVersionValue(item.issue)];
    case "planning": {
      const names = (item.planNames ?? []).filter(Boolean);
      return names.length > 0 ? [...new Set(names)] : [FILTER_NONE_VALUE];
    }
  }
}

function matchesDimension(
  item: TaskFilterItem,
  field: TaskFilterDimension,
  selected: readonly string[],
  context: Pick<TaskFilterContext, "members">,
): boolean {
  if (selected.length === 0) return true;
  const values = taskDimensionValues(item, field, context);
  return selected.some((value) => values.includes(value));
}

export function matchesTaskFilter(
  item: TaskFilterItem,
  filters: TaskFilterState,
  context: TaskFilterContext,
): boolean {
  const negated = new Set(filters.negatedFilters);
  for (const field of TASK_FILTER_DIMENSIONS) {
    const selected = simpleFieldValues(filters, field);
    if (selected.length === 0) continue;
    const base = matchesDimension(item, field, selected, context);
    if (negated.has(field) ? base : !base) return false;
  }
  const advanced = filters.advancedFilter;
  if (advanced) {
    const conditions = advanced.children.filter((child) => child.values.length > 0);
    if (conditions.length > 0) {
      const results = conditions.map((child) => {
        const base = matchesDimension(item, child.field, child.values, context);
        return child.negated ? !base : base;
      });
      const matched =
        advanced.match === "any" ? results.some(Boolean) : results.every(Boolean);
      if (!matched) return false;
    }
  }
  return true;
}

export function computeTaskFacetCounts(
  items: readonly TaskFilterItem[],
  context: TaskFilterContext,
): TaskFilterFacetCounts {
  const counts: TaskFilterFacetCounts = {
    status: new Map(),
    priority: new Map(),
    assignee: new Map(),
    role: new Map(),
    project: new Map(),
    version: new Map(),
    planning: new Map(),
  };
  const bump = (map: Map<string, number>, key: string) =>
    map.set(key, (map.get(key) ?? 0) + 1);
  for (const item of items) {
    for (const field of TASK_FILTER_DIMENSIONS) {
      for (const value of taskDimensionValues(item, field, context)) {
        bump(counts[field], value);
      }
    }
  }
  return counts;
}

export function taskFilterOptionCount(
  counts: TaskFilterFacetCounts,
  field: TaskFilterDimension,
  value: string,
): number {
  return counts[field].get(value) ?? 0;
}

export function summarizeTaskFilterLabels(
  names: readonly (string | undefined)[],
): string {
  const first = names.find((name): name is string => !!name);
  if (first === undefined) return String(names.length);
  const rest = names.length - 1;
  return rest > 0 ? `${first} +${rest}` : first;
}
