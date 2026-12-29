import { todayDateOnly, dateOnlyToUTCDate } from "@multica/core/issues/date";
import { dueDateMatches } from "@multica/core/issues/stores/filter-tree";
import {
  issueDateFilterDays,
  type IssueDateFilter,
  type IssueDateField,
  type IssueDatePreset,
} from "@multica/core/issues/stores/date-filter";
import { createSafeId } from "@multica/core/utils";
import type { Project, Ticket, TicketAgentSettingAgent, TicketPriority, TicketSource, TicketStatus, TicketType } from "../types";
import type { TeamMember } from "../permissions-data";

export type TicketProjectStatus = Project["status"];

export type TicketFilterDimension =
  | "status"
  | "priority"
  | "type"
  | "source"
  | "core"
  | "assignee"
  | "agent"
  | "creator"
  | "relation"
  | "project"
  | "projectStatus"
  | "expectedLaunch";

export const TICKET_FILTER_DIMENSIONS: readonly TicketFilterDimension[] = [
  "status",
  "priority",
  "type",
  "source",
  "core",
  "assignee",
  "agent",
  "creator",
  "relation",
  "project",
  "projectStatus",
  "expectedLaunch",
];

/** Dimensions whose "no value" sentinel makes is_empty / is_not_empty meaningful. */
export const TICKET_NULLABLE_FILTER_DIMENSIONS: readonly TicketFilterDimension[] = [
  "assignee",
  "agent",
  "project",
  "expectedLaunch",
];

export const TICKET_PRIORITY_ORDER: readonly TicketPriority[] = ["p0", "p1", "p2", "p3"];
export const TICKET_TYPE_ORDER: readonly TicketType[] = [
  "feature",
  "bug",
  "improvement",
  "tech_debt",
  "research",
  "task",
];
export const TICKET_SOURCE_ORDER: readonly TicketSource[] = [
  "business",
  "product",
  "developer",
  "customer",
  "system",
];
export const TICKET_STATUS_ORDER: readonly TicketStatus[] = [
  "pending",
  "accepted",
  "scheduled",
  "in_progress",
  "launched",
  "deferred",
];
export const TICKET_CORE_FILTERS = ["core", "non_core"] as const;
export type TicketCoreFilter = (typeof TICKET_CORE_FILTERS)[number];
export const TICKET_PROJECT_STATUS_ORDER: readonly TicketProjectStatus[] = [
  "active",
  "paused",
  "archived",
];
export const TICKET_RELATION_FILTERS = ["assigned", "created", "subscribed"] as const;
export type TicketRelationFilter = (typeof TICKET_RELATION_FILTERS)[number];
export const TICKET_EXPECTED_LAUNCH_FILTERS = [
  "overdue",
  "today",
  "this_week",
  "next_7_days",
  "none",
] as const;
export type TicketExpectedLaunchFilter =
  (typeof TICKET_EXPECTED_LAUNCH_FILTERS)[number];

export const FILTER_NONE_VALUE = "none";

export type TicketFilterDate = IssueDateFilter;
export type TicketFilterDateField = IssueDateField;
export type TicketFilterDatePreset = IssueDatePreset;

export interface TicketSimpleFilterFields {
  statusFilters: TicketStatus[];
  priorityFilters: TicketPriority[];
  typeFilters: TicketType[];
  sourceFilters: TicketSource[];
  coreFilters: TicketCoreFilter[];
  /** Actor values: member:<id> or member-name:<name>. */
  assigneeFilters: string[];
  includeNoAssignee: boolean;
  /** Agent values: agent:<id> or agent-name:<name>. */
  agentFilters: string[];
  includeNoAgent: boolean;
  /** Actor values: member:<id> or member-name:<name>. */
  creatorFilters: string[];
  projectFilters: string[];
  includeNoProject: boolean;
  projectStatusFilters: TicketProjectStatus[];
  relationFilters: TicketRelationFilter[];
  expectedLaunchFilters: TicketExpectedLaunchFilter[];
}

export interface TicketFilterState extends TicketSimpleFilterFields {
  negatedFilters: TicketFilterDimension[];
  advancedFilter: TicketAdvancedFilterGroup | null;
  dateFilter: TicketFilterDate | null;
  includeArchived: boolean;
  onlyArchived: boolean;
}

export interface TicketDimensionCondition {
  type: "condition";
  id: string;
  field: TicketFilterDimension;
  negated: boolean;
  values: string[];
}

export interface TicketAdvancedFilterGroup {
  type: "group";
  id: string;
  match: "all" | "any";
  children: TicketAdvancedFilterNode[];
}

export type TicketAdvancedFilterNode = TicketDimensionCondition | TicketAdvancedFilterGroup;

export function createEmptyTicketSimpleFields(): TicketSimpleFilterFields {
  return {
    statusFilters: [],
    priorityFilters: [],
    typeFilters: [],
    sourceFilters: [],
    coreFilters: [],
    assigneeFilters: [],
    includeNoAssignee: false,
    agentFilters: [],
    includeNoAgent: false,
    creatorFilters: [],
    projectFilters: [],
    includeNoProject: false,
    projectStatusFilters: [],
    relationFilters: [],
    expectedLaunchFilters: [],
  };
}

export function createEmptyTicketFilterState(): TicketFilterState {
  return {
    ...createEmptyTicketSimpleFields(),
    negatedFilters: [],
    advancedFilter: null,
    dateFilter: null,
    includeArchived: false,
    onlyArchived: false,
  };
}

export function createTicketFilterCondition(
  field: TicketFilterDimension,
  values: string[] = [],
  negated = false,
): TicketDimensionCondition {
  return { type: "condition", id: createSafeId(), field, negated, values };
}

export function createTicketFilterGroup(
  match: "all" | "any" = "all",
  children: TicketAdvancedFilterNode[] = [],
): TicketAdvancedFilterGroup {
  return { type: "group", id: createSafeId(), match, children };
}

export function countAdvancedConditions(
  group: TicketAdvancedFilterGroup | null | undefined,
): number {
  if (!group) return 0;
  let count = 0;
  for (const child of group.children) {
    if (child.type === "group") count += countAdvancedConditions(child);
    else if (child.values.length > 0) count++;
  }
  return count;
}

export function pruneAdvancedFilter(
  group: TicketAdvancedFilterGroup | null | undefined,
): TicketAdvancedFilterGroup | null {
  if (!group) return null;
  const children: TicketAdvancedFilterNode[] = [];
  for (const child of group.children) {
    if (child.type === "group") {
      const pruned = pruneAdvancedFilter(child);
      if (pruned) children.push(pruned);
    } else if (child.values.length > 0) {
      children.push(child);
    }
  }
  return children.length > 0 ? { ...group, children } : null;
}

export function editAdvancedFilter(
  root: TicketAdvancedFilterGroup,
  id: string,
  edit: (node: TicketAdvancedFilterNode) => TicketAdvancedFilterNode[],
): TicketAdvancedFilterGroup {
  if (root.id === id) {
    const [next] = edit(root);
    return next?.type === "group" ? next : { ...root, children: [] };
  }
  const visit = (group: TicketAdvancedFilterGroup): TicketAdvancedFilterGroup => ({
    ...group,
    children: group.children.flatMap((child) =>
      child.id === id ? edit(child) : child.type === "group" ? [visit(child)] : [child],
    ),
  });
  return visit(root);
}

export function advancedFilterConditionSlots(
  group: TicketAdvancedFilterGroup | null | undefined,
): number {
  if (!group) return 0;
  return group.children.reduce(
    (sum, child) =>
      sum + (child.type === "group" ? advancedFilterConditionSlots(child) : 1),
    0,
  );
}

export const ADVANCED_FILTER_MAX_CONDITIONS = 50;

export function advancedFilterSignature(
  group: TicketAdvancedFilterGroup | null | undefined,
): string {
  const pruned = pruneAdvancedFilter(group);
  if (!pruned) return "";
  const sign = (node: TicketAdvancedFilterNode): unknown =>
    node.type === "group"
      ? [node.match, node.children.map(sign)]
      : [node.field, node.negated, [...node.values].sort()];
  return JSON.stringify(sign(pruned));
}

export function simpleFieldValues(
  fields: TicketSimpleFilterFields,
  field: TicketFilterDimension,
): string[] {
  switch (field) {
    case "status":
      return fields.statusFilters;
    case "priority":
      return fields.priorityFilters;
    case "type":
      return fields.typeFilters;
    case "source":
      return fields.sourceFilters;
    case "core":
      return fields.coreFilters;
    case "assignee":
      return [
        ...fields.assigneeFilters,
        ...(fields.includeNoAssignee ? [FILTER_NONE_VALUE] : []),
      ];
    case "agent":
      return [
        ...fields.agentFilters,
        ...(fields.includeNoAgent ? [FILTER_NONE_VALUE] : []),
      ];
    case "creator":
      return fields.creatorFilters;
    case "project":
      return [
        ...fields.projectFilters,
        ...(fields.includeNoProject ? [FILTER_NONE_VALUE] : []),
      ];
    case "projectStatus":
      return fields.projectStatusFilters;
    case "relation":
      return fields.relationFilters;
    case "expectedLaunch":
      return fields.expectedLaunchFilters;
  }
}

export function advancedFilterFromSimple(
  fields: TicketSimpleFilterFields,
  negated: readonly TicketFilterDimension[],
): TicketAdvancedFilterGroup {
  const children: TicketAdvancedFilterNode[] = TICKET_FILTER_DIMENSIONS.flatMap((field) => {
    const values = simpleFieldValues(fields, field);
    return values.length > 0
      ? [createTicketFilterCondition(field, [...values], negated.includes(field))]
      : [];
  });
  return createTicketFilterGroup("all", children);
}

export function simpleFromAdvancedFilter(
  group: TicketAdvancedFilterGroup | null | undefined,
): (TicketSimpleFilterFields & { negatedFilters: TicketFilterDimension[] }) | null {
  const pruned = pruneAdvancedFilter(group);
  const fields: TicketSimpleFilterFields = createEmptyTicketSimpleFields();
  const negated: TicketFilterDimension[] = [];
  if (!pruned) return { ...fields, negatedFilters: negated };
  if (pruned.match === "any" && pruned.children.length > 1) return null;
  const seen = new Set<TicketFilterDimension>();
  for (const child of pruned.children) {
    if (child.type === "group" || seen.has(child.field)) return null;
    seen.add(child.field);
    if (child.negated) negated.push(child.field);
    const values = child.values;
    const none = values.includes(FILTER_NONE_VALUE);
    const concrete = values.filter((value) => value !== FILTER_NONE_VALUE);
    switch (child.field) {
      case "status":
        fields.statusFilters = values as TicketStatus[];
        break;
      case "priority":
        fields.priorityFilters = values as TicketPriority[];
        break;
      case "type":
        fields.typeFilters = values as TicketType[];
        break;
      case "source":
        fields.sourceFilters = values as TicketSource[];
        break;
      case "core":
        fields.coreFilters = values as TicketCoreFilter[];
        break;
      case "assignee":
        fields.assigneeFilters = concrete;
        fields.includeNoAssignee = none;
        break;
      case "agent":
        fields.agentFilters = concrete;
        fields.includeNoAgent = none;
        break;
      case "creator":
        fields.creatorFilters = concrete;
        break;
      case "project":
        fields.projectFilters = concrete;
        fields.includeNoProject = none;
        break;
      case "projectStatus":
        fields.projectStatusFilters = values as TicketProjectStatus[];
        break;
      case "relation":
        fields.relationFilters = values as TicketRelationFilter[];
        break;
      case "expectedLaunch":
        fields.expectedLaunchFilters = values as TicketExpectedLaunchFilter[];
        break;
    }
  }
  return {
    ...fields,
    negatedFilters: TICKET_FILTER_DIMENSIONS.filter((dimension) =>
      negated.includes(dimension),
    ),
  };
}

export interface TicketFilterCurrentUser {
  id?: string;
  name?: string;
  email?: string;
}

export interface TicketFilterContext {
  members: TeamMember[];
  agents: TicketAgentSettingAgent[];
  projects: Project[];
  currentUser?: TicketFilterCurrentUser;
  today?: string;
}

const UNASSIGNED_NAMES = new Set(["", "未分配", "待分配"]);

export function ticketHumanAssigneeName(ticket: Ticket): string {
  if (ticket.assigneeType === "agent") return "";
  const name = ticket.assignee?.trim() ?? "";
  return UNASSIGNED_NAMES.has(name) ? "" : name;
}

export function ticketAssignedAgent(ticket: Ticket): { id?: string; name?: string } {
  const id =
    ticket.agentId ||
    (ticket.assigneeType === "agent" ? ticket.assigneeAgentId : undefined);
  const rawName =
    ticket.agentName ||
    (ticket.assigneeType === "agent" ? ticket.assignee : undefined) ||
    "";
  const name = UNASSIGNED_NAMES.has(rawName.trim()) ? "" : rawName.trim();
  if (!id && !name) return {};
  return { id: id || undefined, name: name || undefined };
}

export function ticketIsUnassigned(ticket: Ticket): boolean {
  return !ticketHumanAssigneeName(ticket);
}

export function ticketHasAgent(ticket: Ticket): boolean {
  const agent = ticketAssignedAgent(ticket);
  return Boolean(agent.id || agent.name);
}

function memberForValue(value: string, context: TicketFilterContext): TeamMember | undefined {
  if (!value.startsWith("member:")) return undefined;
  const id = value.slice("member:".length);
  return context.members.find((member) => member.id === id || member.userId === id);
}

function memberMatchesCurrentUser(member: TeamMember, user: TicketFilterCurrentUser): boolean {
  if (user.id && (member.id === user.id || member.userId === user.id)) return true;
  if (user.name && member.name === user.name) return true;
  return Boolean(user.email && member.email.toLowerCase() === user.email.toLowerCase());
}

function ticketMemberAssigneeMatchesCurrentUser(
  ticket: Ticket,
  context: TicketFilterContext,
): boolean {
  const user = context.currentUser;
  if (!user) return false;
  const member = context.members.find((item) => memberMatchesCurrentUser(item, user));
  if (member) {
    if (
      ticket.assigneeMemberId === member.id ||
      (member.userId && ticket.assigneeMemberId === member.userId)
    ) {
      return true;
    }
  }
  const name = ticketHumanAssigneeName(ticket);
  return Boolean(
    name &&
      ((user.name && name === user.name) ||
        (user.email &&
          context.members.find((item) => item.email === user.email)?.name === name)),
  );
}

function ticketReporterMatchesCurrentUser(
  ticket: Ticket,
  context: TicketFilterContext,
): boolean {
  const user = context.currentUser;
  if (!user) return false;
  const member = context.members.find((item) => memberMatchesCurrentUser(item, user));
  if (member) {
    if (
      ticket.reporterId === member.id ||
      (member.userId && ticket.reporterId === member.userId) ||
      ticket.reporterName === member.name ||
      ticket.reporterEmail?.toLowerCase() === member.email.toLowerCase()
    ) {
      return true;
    }
  }
  if (user.id && ticket.reporterId === user.id) return true;
  if (user.name && ticket.reporterName === user.name) return true;
  return Boolean(
    user.email && ticket.reporterEmail?.toLowerCase() === user.email.toLowerCase(),
  );
}

function ticketSubscriberMatchesCurrentUser(
  ticket: Ticket,
  context: TicketFilterContext,
): boolean {
  const user = context.currentUser;
  if (!user) return false;
  if (ticket.subscribed) return true;
  const member = context.members.find((item) => memberMatchesCurrentUser(item, user));
  return Boolean(
    ticket.subscribers?.some(
      (subscriber) =>
        (member &&
          (subscriber.id === member.id || (member.userId && subscriber.id === member.userId))) ||
        Boolean(user.name && subscriber.name === user.name) ||
        Boolean(user.email && subscriber.email?.toLowerCase() === user.email.toLowerCase()),
    ),
  );
}

function actorOptionMatches(
  field: "assignee" | "agent" | "creator",
  ticket: Ticket,
  value: string,
  context: TicketFilterContext,
): boolean {
  if (value === FILTER_NONE_VALUE) {
    if (field === "assignee") return ticketIsUnassigned(ticket);
    if (field === "agent") return !ticketHasAgent(ticket);
    return false;
  }
  if (field === "assignee") {
    const name = ticketHumanAssigneeName(ticket);
    if (!name) return false;
    const member = memberForValue(value, context);
    if (member) {
      return (
        ticket.assigneeMemberId === member.id ||
        (member.userId && ticket.assigneeMemberId === member.userId) ||
        name === member.name
      );
    }
    if (value.startsWith("member-name:")) {
      return name === value.slice("member-name:".length);
    }
    return value.startsWith("member:") && ticket.assigneeMemberId === value.slice(7);
  }
  if (field === "creator") {
    const member = memberForValue(value, context);
    if (member) {
      return (
        ticket.reporterId === member.id ||
        (member.userId && ticket.reporterId === member.userId) ||
        ticket.reporterName === member.name ||
        ticket.reporterEmail?.toLowerCase() === member.email.toLowerCase()
      );
    }
    if (value.startsWith("member-name:")) {
      return ticket.reporterName === value.slice("member-name:".length);
    }
    return value.startsWith("member:") && ticket.reporterId === value.slice(7);
  }
  const assigned = ticketAssignedAgent(ticket);
  if (!assigned.id && !assigned.name) return false;
  const agentId = value.startsWith("agent:") ? value.slice("agent:".length) : undefined;
  const agentName = value.startsWith("agent-name:")
    ? value.slice("agent-name:".length)
    : undefined;
  if (agentId) {
    const agent = context.agents.find((item) => item.id === agentId);
    if (assigned.id === agentId) return true;
    if (agent && (assigned.name === agent.name || assigned.name === agent.id)) return true;
    return assigned.id === agentId || assigned.name === agentId;
  }
  if (agentName) return assigned.name === agentName || assigned.id === agentName;
  return assigned.id === value || assigned.name === value;
}

function dimensionValueMatches(
  field: TicketFilterDimension,
  ticket: Ticket,
  value: string,
  context: TicketFilterContext,
  today: string,
): boolean {
  switch (field) {
    case "status":
      return ticket.status === value;
    case "priority":
      return ticket.priority === value;
    case "type":
      return ticket.type === value;
    case "source":
      return ticket.source === value;
    case "core":
      return value === "core" ? ticket.isCore : !ticket.isCore;
    case "assignee":
    case "agent":
    case "creator":
      return actorOptionMatches(field, ticket, value, context);
    case "project":
      return value === FILTER_NONE_VALUE
        ? !ticket.projectId
        : ticket.projectId === value;
    case "projectStatus": {
      const project = ticket.projectId
        ? context.projects.find((item) => item.id === ticket.projectId)
        : undefined;
      return project?.status === value;
    }
    case "relation":
      switch (value) {
        case "assigned":
          return ticketMemberAssigneeMatchesCurrentUser(ticket, context);
        case "created":
          return ticketReporterMatchesCurrentUser(ticket, context);
        case "subscribed":
          return ticketSubscriberMatchesCurrentUser(ticket, context);
        default:
          return false;
      }
    case "expectedLaunch":
      return dueDateMatches(
        ticket.expectedLaunchedAt || null,
        value as TicketExpectedLaunchFilter,
        today,
      );
  }
}

function matchesValues(
  field: TicketFilterDimension,
  ticket: Ticket,
  values: readonly string[],
  context: TicketFilterContext,
  today: string,
): boolean {
  return values.some((value) =>
    dimensionValueMatches(field, ticket, value, context, today),
  );
}

function matchesDateFilter(
  ticket: Ticket,
  filter: TicketFilterDate,
  today: string,
): boolean {
  const raw = filter.field === "created_at" ? ticket.createdAt : ticket.updatedAt;
  const ts = parseTicketTimestamp(raw, today);
  if (ts === null) return false;
  const days = issueDateFilterDays(filter, today);
  const date = new Date(ts);
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return day >= days.from && day <= days.to;
}

function parseTicketTimestamp(value: string, today: string): number | null {
  if (!value) return null;
  const mock = /^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (mock) {
    const year = Number(today.slice(0, 4));
    return new Date(
      year,
      Number(mock[1]) - 1,
      Number(mock[2]),
      Number(mock[3]),
      Number(mock[4]),
    ).getTime();
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function matchesAdvancedGroup(
  ticket: Ticket,
  group: TicketAdvancedFilterGroup,
  context: TicketFilterContext,
  today: string,
): boolean {
  let answered = false;
  for (const child of group.children) {
    if (child.type === "group") {
      const nested = pruneAdvancedFilter(child);
      if (!nested) continue;
      answered = true;
      const matched = matchesAdvancedGroup(ticket, nested, context, today);
      if (group.match === "any" && matched) return true;
      if (group.match === "all" && !matched) return false;
      continue;
    }
    if (child.values.length === 0) continue;
    answered = true;
    const base = matchesValues(child.field, ticket, child.values, context, today);
    const matched = child.negated ? !base : base;
    if (group.match === "any" && matched) return true;
    if (group.match === "all" && !matched) return false;
  }
  if (!answered) return true;
  return group.match === "all";
}

export function matchesTicketFilter(
  ticket: Ticket,
  filters: TicketFilterState,
  context: TicketFilterContext,
): boolean {
  if (filters.onlyArchived && !ticket.archivedAt) return false;
  if (ticket.archivedAt && !filters.includeArchived && !filters.onlyArchived) return false;
  const today = context.today ?? todayDateOnly();
  const negated = new Set(filters.negatedFilters);
  const passes = (dimension: TicketFilterDimension, matched: boolean) =>
    negated.has(dimension) ? !matched : matched;
  const check = (
    dimension: TicketFilterDimension,
    values: readonly string[],
    includeNone = false,
  ): boolean => {
    if (values.length === 0 && !includeNone) return true;
    const base = matchesValues(
      dimension,
      ticket,
      includeNone ? [...values, FILTER_NONE_VALUE] : values,
      context,
      today,
    );
    return passes(dimension, base);
  };

  if (!check("status", filters.statusFilters)) return false;
  if (!check("priority", filters.priorityFilters)) return false;
  if (!check("type", filters.typeFilters)) return false;
  if (!check("source", filters.sourceFilters)) return false;
  if (!check("core", filters.coreFilters)) return false;
  if (
    !check(
      "assignee",
      filters.assigneeFilters,
      filters.includeNoAssignee,
    )
  ) {
    return false;
  }
  if (!check("agent", filters.agentFilters, filters.includeNoAgent)) return false;
  if (!check("creator", filters.creatorFilters)) return false;
  if (
    !check(
      "project",
      filters.projectFilters,
      filters.includeNoProject,
    )
  ) {
    return false;
  }
  if (!check("projectStatus", filters.projectStatusFilters)) return false;
  if (!check("relation", filters.relationFilters)) return false;
  if (!check("expectedLaunch", filters.expectedLaunchFilters)) return false;
  if (
    filters.advancedFilter &&
    !matchesAdvancedGroup(ticket, filters.advancedFilter, context, today)
  ) {
    return false;
  }
  if (filters.dateFilter && !matchesDateFilter(ticket, filters.dateFilter, today)) {
    return false;
  }
  return true;
}

export function countActiveTicketFilters(filters: TicketFilterState): number {
  let count = 0;
  if (filters.statusFilters.length > 0) count++;
  if (filters.priorityFilters.length > 0) count++;
  if (filters.typeFilters.length > 0) count++;
  if (filters.sourceFilters.length > 0) count++;
  if (filters.coreFilters.length > 0) count++;
  if (filters.assigneeFilters.length > 0 || filters.includeNoAssignee) count++;
  if (filters.agentFilters.length > 0 || filters.includeNoAgent) count++;
  if (filters.creatorFilters.length > 0) count++;
  if (filters.projectFilters.length > 0 || filters.includeNoProject) count++;
  if (filters.projectStatusFilters.length > 0) count++;
  if (filters.relationFilters.length > 0) count++;
  if (filters.expectedLaunchFilters.length > 0) count++;
  count += countAdvancedConditions(filters.advancedFilter);
  if (filters.dateFilter) count++;
  if (filters.includeArchived || filters.onlyArchived) count++;
  return count;
}

export function hasActiveTicketFilters(filters: TicketFilterState): boolean {
  return countActiveTicketFilters(filters) > 0;
}

export function clearTicketFilterDimension(
  filters: TicketFilterState,
  dimension: TicketFilterDimension | "advanced" | "date",
): TicketFilterState {
  if (dimension === "advanced") return { ...filters, advancedFilter: null };
  if (dimension === "date") return { ...filters, dateFilter: null };
  const simple = createEmptyTicketSimpleFields();
  const next: TicketFilterState = { ...filters };
  switch (dimension) {
    case "status":
      next.statusFilters = simple.statusFilters;
      break;
    case "priority":
      next.priorityFilters = simple.priorityFilters;
      break;
    case "type":
      next.typeFilters = simple.typeFilters;
      break;
    case "source":
      next.sourceFilters = simple.sourceFilters;
      break;
    case "core":
      next.coreFilters = simple.coreFilters;
      break;
    case "assignee":
      next.assigneeFilters = [];
      next.includeNoAssignee = false;
      break;
    case "agent":
      next.agentFilters = [];
      next.includeNoAgent = false;
      break;
    case "creator":
      next.creatorFilters = [];
      break;
    case "project":
      next.projectFilters = [];
      next.includeNoProject = false;
      break;
    case "projectStatus":
      next.projectStatusFilters = [];
      break;
    case "relation":
      next.relationFilters = [];
      break;
    case "expectedLaunch":
      next.expectedLaunchFilters = [];
      break;
  }
  next.negatedFilters = filters.negatedFilters.filter((item) => item !== dimension);
  return next;
}

export interface TicketFilterFacetCounts {
  status: Map<string, number>;
  priority: Map<string, number>;
  type: Map<string, number>;
  source: Map<string, number>;
  core: Map<string, number>;
  assignee: Map<string, number>;
  agent: Map<string, number>;
  creator: Map<string, number>;
  project: Map<string, number>;
  projectStatus: Map<string, number>;
  relation: Map<string, number>;
  expectedLaunch: Map<string, number>;
  noAssignee: number;
  noAgent: number;
  noProject: number;
}

export function computeTicketFacetCounts(
  tickets: readonly Ticket[],
  context: TicketFilterContext,
): TicketFilterFacetCounts {
  const status = new Map<string, number>();
  const priority = new Map<string, number>();
  const type = new Map<string, number>();
  const source = new Map<string, number>();
  const core = new Map<string, number>();
  const assignee = new Map<string, number>();
  const agent = new Map<string, number>();
  const creator = new Map<string, number>();
  const project = new Map<string, number>();
  const projectStatus = new Map<string, number>();
  const relation = new Map<string, number>();
  const expectedLaunch = new Map<string, number>();
  let noAssignee = 0;
  let noAgent = 0;
  let noProject = 0;
  const bump = (map: Map<string, number>, key: string) =>
    map.set(key, (map.get(key) ?? 0) + 1);
  const memberKey = (ticket: Ticket, kind: "assignee" | "creator"): string => {
    const member = context.members.find((item) => {
      if (kind === "assignee") {
        return (
          ticket.assigneeMemberId === item.id ||
          (item.userId && ticket.assigneeMemberId === item.userId) ||
          ticketHumanAssigneeName(ticket) === item.name
        );
      }
      return (
        ticket.reporterId === item.id ||
        (item.userId && ticket.reporterId === item.userId) ||
        ticket.reporterName === item.name ||
        ticket.reporterEmail?.toLowerCase() === item.email.toLowerCase()
      );
    });
    if (member) return `member:${member.id}`;
    const name = kind === "assignee" ? ticketHumanAssigneeName(ticket) : ticket.reporterName;
    return `member-name:${name}`;
  };
  const agentKey = (ticket: Ticket): string => {
    const assigned = ticketAssignedAgent(ticket);
    const configured = context.agents.find(
      (item) =>
        assigned.id === item.id ||
        Boolean(assigned.name && assigned.name === item.name),
    );
    if (configured) return `agent:${configured.id}`;
    return `agent-name:${assigned.name ?? assigned.id ?? ""}`;
  };
  const today = context.today ?? todayDateOnly();

  for (const ticket of tickets) {
    bump(status, ticket.status);
    bump(priority, ticket.priority);
    bump(type, ticket.type);
    bump(source, ticket.source);
    bump(core, ticket.isCore ? "core" : "non_core");
    if (ticketIsUnassigned(ticket)) {
      noAssignee++;
    } else {
      bump(assignee, memberKey(ticket, "assignee"));
    }
    if (!ticketHasAgent(ticket)) {
      noAgent++;
    } else {
      bump(agent, agentKey(ticket));
    }
    if (ticket.reporterName || ticket.reporterId) {
      bump(creator, memberKey(ticket, "creator"));
    }
    if (!ticket.projectId) {
      noProject++;
    } else {
      bump(project, ticket.projectId);
      const projectStatusValue = context.projects.find(
        (item) => item.id === ticket.projectId,
      )?.status;
      if (projectStatusValue) bump(projectStatus, projectStatusValue);
    }
    for (const value of TICKET_RELATION_FILTERS) {
      if (dimensionValueMatches("relation", ticket, value, context, today)) {
        bump(relation, value);
      }
    }
    for (const bucket of TICKET_EXPECTED_LAUNCH_FILTERS) {
      if (dueDateMatches(ticket.expectedLaunchedAt || null, bucket, today)) {
        bump(expectedLaunch, bucket);
      }
    }
  }
  return {
    status,
    priority,
    type,
    source,
    core,
    assignee,
    agent,
    creator,
    project,
    projectStatus,
    relation,
    expectedLaunch,
    noAssignee,
    noAgent,
    noProject,
  };
}

export function ticketDateFieldLabelKey(
  field: TicketFilterDateField,
): "date_field_created" | "date_field_updated" {
  return field === "created_at" ? "date_field_created" : "date_field_updated";
}

export function ticketDatePresetLabelKey(
  preset: TicketFilterDatePreset,
): "date_today" | "date_last_3_days" | "date_last_7_days" {
  return preset === "today"
    ? "date_today"
    : preset === "last_3_days"
      ? "date_last_3_days"
      : "date_last_7_days";
}

export function ticketExpectedLaunchLabelKey(
  bucket: TicketExpectedLaunchFilter,
): "due_overdue" | "due_today" | "due_this_week" | "due_next_7_days" | "due_none" {
  return bucket === "overdue"
    ? "due_overdue"
    : bucket === "today"
      ? "due_today"
      : bucket === "this_week"
        ? "due_this_week"
        : bucket === "next_7_days"
          ? "due_next_7_days"
          : "due_none";
}

export function ticketRelationLabelKey(
  relation: TicketRelationFilter,
): "relation_assigned" | "relation_created" | "relation_subscribed" {
  return relation === "assigned"
    ? "relation_assigned"
    : relation === "created"
      ? "relation_created"
      : "relation_subscribed";
}

export function ticketProjectStatusLabelKey(
  status: TicketProjectStatus,
): "project_status_active" | "project_status_paused" | "project_status_archived" {
  return status === "active"
    ? "project_status_active"
    : status === "paused"
      ? "project_status_paused"
      : "project_status_archived";
}

export function ticketProjectMatchesDate(
  ticket: Ticket,
  filter: TicketFilterDate,
  today = todayDateOnly(),
): boolean {
  return matchesDateFilter(ticket, filter, today);
}

export function ticketDateRangeDays(
  filter: TicketFilterDate,
  today = todayDateOnly(),
): { from: string; to: string } {
  const days = issueDateFilterDays(filter, today);
  const from = dateOnlyToUTCDate(days.from);
  const to = dateOnlyToUTCDate(days.to);
  return {
    from: from ? from.toISOString().slice(0, 10) : days.from,
    to: to ? to.toISOString().slice(0, 10) : days.to,
  };
}
