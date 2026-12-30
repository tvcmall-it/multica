import { ticketApi, subscribeTicketEvents } from "./api";
import { mapAgentSettings } from "./agent-settings";
import { createTtlCache } from "./project-cache";
import type {
  DepartmentDTO,
  PlanDTO,
  ProjectDTO,
  ReleaseDTO,
  TicketActivityDTO,
  TicketDTO,
  TicketMemberDTO,
  TicketMessageDTO,
  TicketTaskDTO,
  VersionDTO,
} from "./api";
import {
  listPlans,
  listProjects,
  listVersions,
  replaceTicketAgentSettings,
  replaceTicketDataFromApi,
  replaceTicketListFromApi,
  replaceTicketProjects,
  replaceTicketSummary,
  setTicketMutationSync,
  upsertTicket,
} from "./mock-data";
import {
  setPermissionMutationSync,
  replacePermissionsFromApi,
  setCurrentTicketMemberId,
  listMembers,
  PERMISSION_IDS,
  PERMISSION_ROLES,
  type PermissionId,
  type PermissionRole,
  type TeamMember,
} from "./permissions-data";
import type {
  IssueStatus,
  LinkedIssue,
  ProductPlan,
  Project,
  ProjectVersion,
  Release,
  Requirement,
  Ticket,
  TicketActivity,
  TicketMessage,
  TicketPriority,
} from "./types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUUID(value: string | undefined | null): value is string {
  return Boolean(value && UUID_RE.test(value));
}

export function mapIssueStatus(status: string): IssueStatus {
  switch (status) {
    case "in_progress":
    case "blocked":
      return "in_progress";
    case "in_review":
      return "in_review";
    case "done":
      return "done";
    case "cancelled":
      return "cancelled";
    default:
      return "todo";
  }
}

export function mapTaskPriority(priority: string): TicketPriority | undefined {
  switch (priority) {
    case "urgent":
      return "p0";
    case "high":
      return "p1";
    case "medium":
      return "p2";
    case "low":
      return "p3";
    default:
      return undefined;
  }
}

function mapMember(dto: TicketMemberDTO): TeamMember {
  return {
    id: dto.id,
    userId: dto.user_id,
    name: dto.name || dto.email,
    email: dto.email,
    avatarUrl: dto.avatar_url ?? "",
    role: (dto.role as PermissionRole) ?? "viewer",
    department: dto.department_name ?? "",
    projectIds: dto.project_ids ?? [],
    status: dto.status === "suspended" ? "suspended" : "active",
    lastActiveAt: dto.last_active_at ?? "",
    joinedAt: dto.joined_at ?? "",
  };
}

function memberName(membersById: Map<string, TeamMember>, memberId?: string): string {
  if (!memberId) return "";
  return membersById.get(memberId)?.name ?? "";
}

function mapProject(dto: ProjectDTO, membersById: Map<string, TeamMember>): Project {
  return {
    id: dto.id,
    key: dto.key,
    name: dto.name,
    description: dto.description,
    status: dto.status as Project["status"],
    owner: dto.owner_name || memberName(membersById, dto.owner_member_id) || "未分配",
    workspaceSlug: dto.workspace_slug,
    workspaceName: dto.workspace_name || dto.workspace_slug,
  };
}

function mapLinkedIssue(
  task: TicketTaskDTO,
  project: Project | undefined,
  version: ProjectVersion | undefined,
): LinkedIssue {
  return {
    id: task.issue_id,
    issueId: task.issue_id,
    identifier: task.issue_identifier || task.issue_id.slice(0, 8),
    title: task.title,
    description: task.description || undefined,
    workspaceId: task.workspace_id,
    workspaceSlug: task.workspace_slug,
    workspaceName: task.workspace_name || task.workspace_slug,
    projectId: task.ticket_project_id,
    projectName: project?.name ?? task.ticket_project_id,
    versionId: version?.id,
    versionName: version?.versionNumber,
    status: mapIssueStatus(task.status),
    priority: mapTaskPriority(task.priority),
    assignee: task.assignee_name || "未分配",
    assigneeType:
      task.assignee_type === "member" ||
      task.assignee_type === "agent" ||
      task.assignee_type === "squad"
        ? task.assignee_type
        : undefined,
    assigneeId: task.assignee_id || undefined,
    role: "development",
    isPrimary: true,
    syncStatus: task.sync_status === "failed" ? "failed" : task.sync_status === "pending" ? "pending" : "synced",
    lastSyncedAt: task.last_synced_at ?? "",
    run: task.run_status
      ? {
          status: task.run_status as NonNullable<LinkedIssue["run"]>["status"],
          summary: undefined,
        }
      : undefined,
    pullRequest:
      task.pull_request_number
        ? {
            number: task.pull_request_number,
            title: "",
            state: (task.pull_request_state as NonNullable<NonNullable<LinkedIssue["pullRequest"]>["state"]>) || "open",
            ci: (task.ci_status as NonNullable<NonNullable<LinkedIssue["pullRequest"]>["ci"]>) || "pending",
          }
        : undefined,
  };
}

function mapRequirement(
  task: TicketTaskDTO,
  ticketId: string,
  project: Project | undefined,
  version: ProjectVersion | undefined,
): Requirement {
  return {
    id: task.id,
    ticketId,
    priority: mapTaskPriority(task.priority),
    status: mapIssueStatus(task.status),
    projectId: task.ticket_project_id,
    title: task.title,
    description: task.description || "",
    assignee: task.assignee_name || "未分配",
    dueDate: task.due_date || undefined,
    linkedIssues: [mapLinkedIssue(task, project, version)],
    createdAt: task.linked_at || task.created_at,
    updatedAt: task.last_synced_at || task.updated_at,
  };
}

export function mapTicketActivity(dto: TicketActivityDTO): TicketActivity {
  const knownActions = new Set<string>([
    "created_ticket", "submitted", "triaged", "accepted", "rejected",
    "mark_duplicate", "planned", "scheduled", "issue_created", "issue_linked",
    "issue_done", "status_changed", "version_released", "accepted_by_reporter",
    "requirement_created", "requirement_removed", "online_fix_created",
    "survey_sent", "survey_submitted", "comment", "field_changed",
  ]);
  const remap: Record<string, TicketActivity["action"]> = {
    comment_added: "comment",
    task_created: "issue_created",
    task_linked: "issue_linked",
    task_removed: "requirement_removed",
    task_status_changed: "issue_done",
    task_issue_deleted: "issue_linked",
  };
  const action = remap[dto.action] ?? (knownActions.has(dto.action) ? (dto.action as TicketActivity["action"]) : "field_changed");
  const payload = dto.payload ?? {};
  const detail = typeof payload.reason === "string" ? payload.reason : undefined;
  return {
    id: dto.id,
    actor: dto.actor_name || dto.actor_type || "system",
    action,
    detail,
    meta: payload,
    at: dto.created_at,
  };
}

function stripDeadBlobImages(markdown: string): string {
  if (!markdown || !markdown.includes("blob:")) return markdown;
  return markdown
    .replace(/!\[[^\]]*\]\(blob:[^)]*\)/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

export function mapTicketMessage(dto: TicketMessageDTO): TicketMessage {
  return {
    id: dto.id,
    author:
      dto.author_type === "customer"
        ? "customer"
        : dto.author_type === "agent"
          ? "agent"
          : "support",
    authorAgentId: dto.author_agent_id || undefined,
    authorName: dto.author_name || "成员",
    authorAvatarUrl: dto.author_avatar_url || undefined,
    body: stripDeadBlobImages(dto.body),
    at: dto.created_at,
    parentId: dto.parent_id || undefined,
    pinned: dto.pinned,
    resolved: dto.resolved,
    status:
      dto.status === "pending"
        ? "pending"
        : dto.status === "failed"
          ? "failed"
          : "complete",
    error: dto.error || undefined,
    reactions: (dto.reactions ?? []).map((reaction) => ({
      emoji: reaction.emoji,
      count: reaction.count,
      reacted: reaction.reacted,
    })),
  };
}

function mapPlan(
  dto: PlanDTO,
  items: Array<Record<string, unknown>>,
  membersById: Map<string, TeamMember>,
): ProductPlan {
  return {
    id: dto.id,
    projectId: dto.project_id,
    name: dto.name,
    planType: dto.plan_type as ProductPlan["planType"],
    startDate: dto.start_date,
    endDate: dto.end_date,
    objective: dto.objective,
    keyResults: [],
    status: dto.status as ProductPlan["status"],
    owner: memberName(membersById, dto.owner_member_id) || "未分配",
    items: items.map((item) => ({
      planId: String(item.plan_id ?? dto.id),
      ticketId: String(item.ticket_id ?? ""),
      priorityOrder: Number(item.priority_order ?? 0),
      commitment: Boolean(item.commitment),
      note: typeof item.note === "string" && item.note ? item.note : undefined,
      addedAt: String(item.added_at ?? ""),
    })),
  };
}

function mapVersion(
  dto: VersionDTO,
  ticketIds: string[],
  membersById: Map<string, TeamMember>,
): ProjectVersion {
  return {
    id: dto.id,
    projectId: dto.project_id,
    versionNumber: dto.version_number,
    name: dto.name,
    description: dto.description,
    startDate: dto.start_date,
    targetDate: dto.target_date,
    releasedAt: dto.released_at || undefined,
    status: dto.status as ProjectVersion["status"],
    owner: memberName(membersById, dto.owner_member_id) || "未分配",
    ticketIds,
    releaseNotes: dto.release_notes,
  };
}

function mapRelease(dto: ReleaseDTO, membersById: Map<string, TeamMember>): Release {
  return {
    id: dto.id,
    projectId: dto.project_id,
    versionId: dto.version_id,
    releaseNumber: dto.release_number,
    environment: dto.environment as Release["environment"],
    status: dto.status as Release["status"],
    releaseNotes: dto.release_notes,
    approvedBy: memberName(membersById, dto.approved_by_member_id) || undefined,
    deployedBy: memberName(membersById, dto.deployed_by_member_id) || undefined,
    deployedAt: dto.deployed_at || undefined,
    deploymentUrl: dto.deployment_url || undefined,
    resultSummary: dto.result_summary || undefined,
    createdAt: dto.created_at,
  };
}

function mapTicket(
  dto: TicketDTO,
  detail: TicketDTO,
  timeline: { messages: TicketMessageDTO[]; activities: TicketActivityDTO[] } | null,
  projectsById: Map<string, Project>,
  membersById: Map<string, TeamMember>,
): { ticket: Ticket; requirements: Requirement[]; issues: LinkedIssue[] } {
  const tasks = detail.tasks ?? [];
  const primaryProjectId =
    dto.project_id || dto.project_ids?.[0] || tasks[0]?.ticket_project_id;
  const requirements: Requirement[] = [];
  const issues: LinkedIssue[] = [];
  for (const task of tasks) {
    const project = projectsById.get(task.ticket_project_id);
    const requirement = mapRequirement(task, dto.id, project, undefined);
    requirements.push(requirement);
    issues.push(requirement.linkedIssues[0]!);
  }
  const assigneeName = dto.assignee_name || memberName(membersById, dto.assignee_member_id) || "未分配";
  const assigneeType =
    dto.assignee_type === "agent" ||
    dto.assignee_type === "member" ||
    dto.assignee_type === "squad" ||
    dto.assignee_type === "none"
      ? dto.assignee_type
      : undefined;
  const subscriberDtos = detail.subscribers ?? dto.subscribers ?? [];
  const subscribers = subscriberDtos.map((subscriber) => ({
    id: subscriber.member_id,
    name: subscriber.name,
    email: subscriber.email || undefined,
    avatarUrl: subscriber.avatar_url || undefined,
  }));
  const subscribed =
    detail.is_subscribed ??
    (currentMemberId
      ? subscribers.some((subscriber) => subscriber.id === currentMemberId)
      : false);
  const ticket: Ticket = {
    id: dto.id,
    projectId: primaryProjectId,
    ticketNumber: dto.ticket_number,
    title: dto.title,
    description: stripDeadBlobImages(dto.description),
    type: dto.type as Ticket["type"],
    priority: dto.priority as TicketPriority,
    status: dto.status as Ticket["status"],
    source: dto.source as Ticket["source"],
    businessImpact: stripDeadBlobImages(dto.business_impact),
    expectedOutcome: stripDeadBlobImages(dto.expected_outcome),
    isCore: dto.is_core,
    acceptanceFeedback: stripDeadBlobImages(dto.acceptance_feedback),
    actualLaunchedAt: dto.actual_launched_at || undefined,
    expectedLaunchedAt: dto.expected_launched_at || undefined,
    assignee: assigneeName,
    assigneeType,
    assigneeAgentId: detail.assignee_agent_id || dto.assignee_agent_id || undefined,
    assigneeMemberId: detail.assignee_member_id || dto.assignee_member_id || undefined,
    agentId: detail.agent_id || dto.agent_id || undefined,
    agentName: detail.agent_name || dto.agent_name || undefined,
    reporterId: dto.reporter_member_id || undefined,
    reporterName: dto.reporter_name || "成员",
    reporterEmail: dto.reporter_email || undefined,
    dueDate: dto.due_date || "",
    estimatedPoints: dto.estimated_points,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    archivedAt: dto.archived_at || undefined,
    planIds: [],
    versionId: undefined,
    relatedTicketId: dto.related_ticket_id || undefined,
    activities: (timeline?.activities ?? []).map(mapTicketActivity),
    messages: (timeline?.messages ?? []).map(mapTicketMessage),
    attachments: [],
    subscribers,
    subscribed,
  };
  return { ticket, requirements, issues };
}

let hydratePromise: Promise<boolean> | null = null;
let hydratePromiseKey = "";
let hydratedOnce = false;
let currentMemberId: string | null = null;

const PROJECT_CACHE_TTL_MS = 5 * 60 * 1000;
const projectDtosCache = createTtlCache<ProjectDTO[]>(() => ticketApi.listProjects(), PROJECT_CACHE_TTL_MS);
let projectCacheUserId: string | null = null;

function loadProjectsCached(userId: string, force: boolean): Promise<ProjectDTO[]> {
  if (projectCacheUserId !== userId) {
    projectCacheUserId = userId;
    projectDtosCache.invalidate();
  }
  return projectDtosCache.get(force);
}

export function invalidateTicketProjectCache(): void {
  projectDtosCache.invalidate();
}

type TicketListScope = "all" | "mine" | "submitted";

type TicketBundle = {
  ticket: Ticket;
  requirements: Requirement[];
  issues: LinkedIssue[];
};

type TicketScopeSnapshot = {
  tickets: Ticket[];
  requirements: Requirement[];
  workspaceIssues: LinkedIssue[];
};

const ticketScopeCache = new Map<TicketListScope, TicketScopeSnapshot>();
const ticketScopeRequests = new Map<TicketListScope, Promise<Ticket[]>>();
const ticketBundleById = new Map<string, TicketBundle>();
const ticketBundleByNumber = new Map<string, TicketBundle>();

function rememberTicketBundle(bundle: TicketBundle): void {
  ticketBundleById.set(bundle.ticket.id, bundle);
  if (bundle.ticket.ticketNumber) {
    ticketBundleByNumber.set(bundle.ticket.ticketNumber.toUpperCase(), bundle);
  }
}

function scopeSnapshot(bundles: TicketBundle[]): TicketScopeSnapshot {
  return {
    tickets: bundles.map((bundle) => bundle.ticket),
    requirements: bundles.flatMap((bundle) => bundle.requirements),
    workspaceIssues: bundles.flatMap((bundle) => bundle.issues),
  };
}

function linkTicketPlanning(ticket: Ticket): void {
  const byId = ticketBundleById;
  const byNumber = ticketBundleByNumber;
  for (const plan of listPlans()) {
    for (const item of plan.items) {
      const entry =
        byId.get(item.ticketId)?.ticket ??
        byNumber.get(item.ticketId.toUpperCase())?.ticket;
      if (
        (entry?.id === ticket.id || entry?.ticketNumber === ticket.ticketNumber) &&
        !ticket.planIds.includes(plan.id)
      ) {
        ticket.planIds.push(plan.id);
      }
    }
  }
  for (const version of listVersions()) {
    if (
      version.ticketIds.some(
        (ticketId) =>
          byId.get(ticketId)?.ticket.id === ticket.id ||
          byNumber.get(ticketId.toUpperCase())?.ticket.ticketNumber === ticket.ticketNumber,
      )
    ) {
      ticket.versionId = version.id;
    }
  }
}

/**
 * Loads a scoped ticket list from the backend through the existing API query.
 * Tickets whose details were already hydrated are reused, so switching scopes
 * only fetches the list (not members, permissions, plans or per-ticket
 * details/timelines again).
 */
export function loadTicketScope(scope: TicketListScope): Promise<Ticket[]> {
  const cached = ticketScopeCache.get(scope);
  if (cached) {
    replaceTicketListFromApi(cached);
    return Promise.resolve(cached.tickets);
  }
  const pending = ticketScopeRequests.get(scope);
  if (pending) return pending;
  const request = (async () => {
    const list = await ticketApi.listTickets({
      limit: 100,
      ...(scope === "all" ? {} : { scope }),
      archived: "all",
    });
    const members = listMembers();
    const membersById = new Map(members.map((member) => [member.id, member]));
    const projects = listProjects();
    const projectsById = new Map(projects.map((project) => [project.id, project]));

    const bundles = await Promise.all(
      list.items.map(async (dto) => {
        const key = (dto.ticket_number || "").toUpperCase();
        const cachedBundle =
          (dto.id ? ticketBundleById.get(dto.id) : undefined) ??
          (key ? ticketBundleByNumber.get(key) : undefined);
        if (cachedBundle) return cachedBundle;
        const ref = dto.ticket_number || dto.id;
        const [detail, timeline] = await Promise.all([
          ticketApi.getTicket(ref).catch(() => dto),
          ticketApi.getTimeline(ref).catch(() => null),
        ]);
        const bundle = mapTicket(dto, detail, timeline, projectsById, membersById);
        rememberTicketBundle(bundle);
        return bundle;
      }),
    );
    const snapshot = scopeSnapshot(bundles);
    for (const ticket of snapshot.tickets) linkTicketPlanning(ticket);
    replaceTicketListFromApi(snapshot);
    ticketScopeCache.set(scope, snapshot);
    return snapshot.tickets;
  })();
  const tracked = request.finally(() => {
    ticketScopeRequests.delete(scope);
  });
  ticketScopeRequests.set(scope, tracked);
  return tracked;
}

/** Fetches one ticket's latest detail and timeline into the local cache. */
export async function refreshTicketFromApi(idOrRef: string): Promise<Ticket | null> {
  const dto = await ticketApi.getTicket(idOrRef).catch(() => null);
  if (!dto) return null;
  const ref = dto.ticket_number || idOrRef;
  const timeline = await ticketApi.getTimeline(ref).catch(() => null);
  const members = listMembers();
  const membersById = new Map(members.map((member) => [member.id, member]));
  const projects = listProjects();
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const bundle = mapTicket(dto, dto, timeline, projectsById, membersById);
  rememberTicketBundle(bundle);
  linkTicketPlanning(bundle.ticket);
  upsertTicket(bundle.ticket);
  invalidateTicketScopeCache();
  return bundle.ticket;
}

/** Inserts a ticket returned by a create endpoint into the local cache. */
export function importCreatedTicket(dto: TicketDTO): Ticket {
  const bundle = mapTicket(dto, dto, null, new Map(), new Map());
  upsertTicket(bundle.ticket);
  rememberTicketBundle(bundle);
  invalidateTicketScopeCache();
  return bundle.ticket;
}

export function invalidateTicketScopeCache(scope?: TicketListScope): void {
  if (scope) ticketScopeCache.delete(scope);
  else ticketScopeCache.clear();
}

let hydrateGeneration = 0;
let hydratedScope: "mine" | "submitted" | null = null;

async function hydrateInternal(
  forceProjects: boolean,
  scope: "mine" | "submitted" | null,
  generation: number,
): Promise<boolean> {
  try {
    const me = await ticketApi.me();
    currentMemberId = me.member.id;
    const [projectDtos, memberDtos, permissionDto, ticketList, agentSettingsDto, ticketSummaryDto] =
      await Promise.all([
        loadProjectsCached(me.member.id, forceProjects),
        ticketApi.listMembers(),
        ticketApi.getPermissions(),
        ticketApi.listTickets({
          limit: 100,
          ...(scope ? { scope } : {}),
          archived: "all",
        }),
        ticketApi.getAgentSettings().catch(() => null),
        ticketApi.getTicketSummary().catch(() => null),
      ]);
    if (generation !== hydrateGeneration) return false;
    if (agentSettingsDto) {
      replaceTicketAgentSettings(mapAgentSettings(agentSettingsDto));
    }
    const members = memberDtos.map(mapMember);
    const membersById = new Map(members.map((m) => [m.id, m]));
    const projects = projectDtos.map((p) => mapProject(p, membersById));
    const projectsById = new Map(projects.map((p) => [p.id, p]));

    const planDtos = await ticketApi.listPlans();
    const planDetails = await Promise.all(planDtos.map((plan) => ticketApi.getPlan(plan.id).catch(() => ({ plan, items: [] }))));
    const plans = planDetails.map((detail) => mapPlan(detail.plan, detail.items, membersById));

    const versionDtos = await ticketApi.listVersions();
    const versionDetails = await Promise.all(
      versionDtos.map(async (version) => {
        const [detail, releases] = await Promise.all([
          ticketApi.getVersion(version.id).catch(() => ({ version, ticket_ids: [] })),
          ticketApi.listReleases(version.id).catch(() => []),
        ]);
        return { version: detail.version, ticketIds: detail.ticket_ids, releases };
      }),
    );
    const versions = versionDetails.map((detail) => mapVersion(detail.version, detail.ticketIds, membersById));

    const ticketsWithDetails = await Promise.all(
      ticketList.items.map(async (dto) => {
        const [detail, timeline] = await Promise.all([
          ticketApi.getTicket(dto.ticket_number || dto.id).catch(() => dto),
          ticketApi.getTimeline(dto.ticket_number || dto.id).catch(() => null),
        ]);
        return mapTicket(dto, detail, timeline, projectsById, membersById);
      }),
    );
    const tickets = ticketsWithDetails.map((entry) => entry.ticket);
    const ticketById = new Map(tickets.map((t) => [t.id, t]));
    const ticketByNumber = new Map(tickets.map((t) => [t.ticketNumber, t]));
    const requirements = ticketsWithDetails.flatMap((entry) => entry.requirements);
    const issues = ticketsWithDetails.flatMap((entry) => entry.issues);

    // Wire plan/version links back into ticket view models.
    for (const plan of plans) {
      for (const item of plan.items) {
        const ticket = ticketById.get(item.ticketId) ?? ticketByNumber.get(item.ticketId);
        if (ticket && !ticket.planIds.includes(plan.id)) ticket.planIds.push(plan.id);
      }
    }
    for (const version of versions) {
      for (const ticketId of version.ticketIds) {
        const ticket = ticketById.get(ticketId) ?? ticketByNumber.get(ticketId);
        if (ticket) ticket.versionId = version.id;
        for (const req of requirements) {
          if (req.ticketId === ticketId || req.ticketId === ticket?.id) {
            for (const linked of req.linkedIssues) {
              linked.versionId = version.id;
              linked.versionName = version.versionNumber;
            }
          }
        }
      }
    }
    const releases = versionDetails.flatMap((detail) =>
      detail.releases.map((release) => mapRelease(release, membersById)),
    );
    // Workspace issues available for linking: linked tasks plus (if the backend
    // later exposes workspace issue search) any extra issues can be appended here.
    replaceTicketDataFromApi({ projects, tickets, requirements, workspaceIssues: issues, plans, versions, releases });

    const matrix = {} as Record<PermissionRole, Record<PermissionId, boolean>>;
    for (const role of PERMISSION_ROLES) {
      matrix[role] = {} as Record<PermissionId, boolean>;
      for (const permission of PERMISSION_IDS) {
        matrix[role][permission] = Boolean(permissionDto.matrix?.[role]?.[permission]);
      }
    }
    replacePermissionsFromApi(members, matrix);
    setCurrentTicketMemberId(me.member.id);
    if (ticketSummaryDto) {
      replaceTicketSummary({
        total: ticketSummaryDto.total,
        noProject: ticketSummaryDto.no_project,
        surveyCount: Number(ticketSummaryDto.survey_count) || 0,
        assignedCount: Number(ticketSummaryDto.assigned_count) || 0,
        submittedCount: Number(ticketSummaryDto.submitted_count) || 0,
        projects: Object.fromEntries(
          Object.entries(ticketSummaryDto.projects ?? {}).map(([id, count]) => [
            id,
            Number(count) || 0,
          ]),
        ),
      });
    } else if (!scope) {
      const projects: Record<string, number> = {};
      let noProject = 0;
      for (const ticket of tickets) {
        if (!ticket.projectId) {
          noProject += 1;
        } else {
          projects[ticket.projectId] = (projects[ticket.projectId] ?? 0) + 1;
        }
      }
      replaceTicketSummary({
        total: ticketList.total || tickets.length,
        noProject,
        projects,
      });
    }
    // Cache this scope and remember the hydrated ticket bundles for reuse
    // when switching between views.
    const hydratedBundles = ticketsWithDetails.map((entry) => {
      const bundle: TicketBundle = {
        ticket: entry.ticket,
        requirements: entry.requirements,
        issues: entry.issues,
      };
      rememberTicketBundle(bundle);
      return bundle;
    });
    ticketScopeCache.clear();
    ticketScopeCache.set(scope ?? "all", scopeSnapshot(hydratedBundles));
    hydratedScope = scope;
    hydratedOnce = true;
    return true;
  } catch (error) {
    if (generation !== hydrateGeneration) return false;
    console.warn("[tickets] API hydrate failed; clearing local ticket cache", error);
    replaceTicketDataFromApi({
      projects: [],
      tickets: [],
      requirements: [],
      workspaceIssues: [],
      plans: [],
      versions: [],
      releases: [],
    });
    const emptyMatrix = {} as Record<PermissionRole, Record<PermissionId, boolean>>;
    for (const role of PERMISSION_ROLES) {
      emptyMatrix[role] = {} as Record<PermissionId, boolean>;
      for (const permission of PERMISSION_IDS) emptyMatrix[role][permission] = false;
    }
    replacePermissionsFromApi([], emptyMatrix);
    replaceTicketSummary(null);
    setCurrentTicketMemberId(null);
    ticketScopeCache.clear();
    projectDtosCache.invalidate();
    return false;
  }
}

export async function refreshTicketProjectsFromApi(): Promise<Project[]> {
  try {
    const dtos = await ticketApi.listProjects();
    const members = listMembers();
    const membersById = new Map(members.map((member) => [member.id, member]));
    const projects = dtos.map((dto) => mapProject(dto, membersById));
    replaceTicketProjects(projects);
    return projects;
  } catch {
    return [];
  }
}

export async function refreshTicketSummaryFromApi(): Promise<boolean> {
  try {
    const dto = await ticketApi.getTicketSummary();
    replaceTicketSummary({
      total: dto.total,
      noProject: dto.no_project,
      surveyCount: Number(dto.survey_count) || 0,
      assignedCount: Number(dto.assigned_count) || 0,
      submittedCount: Number(dto.submitted_count) || 0,
      projects: Object.fromEntries(
        Object.entries(dto.projects ?? {}).map(([id, count]) => [
          id,
          Number(count) || 0,
        ]),
      ),
    });
    return true;
  } catch {
    return false;
  }
}

export function hydrateTicketDataFromApi(
  force = false,
  forceProjects = false,
  scope?: "mine" | "submitted",
): Promise<boolean> {
  const normalizedScope = scope ?? null;
  if (hydratedOnce && !force && hydratedScope === normalizedScope) {
    return Promise.resolve(true);
  }
  const key = `${normalizedScope ?? "all"}:${forceProjects ? "p" : ""}`;
  if (hydratePromise && hydratePromiseKey === key) return hydratePromise;
  const generation = ++hydrateGeneration;
  hydratePromiseKey = key;
  hydratePromise = hydrateInternal(forceProjects, normalizedScope, generation).finally(
    () => {
      if (hydratePromiseKey === key) {
        hydratePromise = null;
        hydratePromiseKey = "";
      }
    },
  );
  return hydratePromise;
}

function syncTicketRef(ticket: Ticket): string {
  return ticket.ticketNumber || ticket.id;
}

function ignoreError(label: string) {
  return (error: unknown) => console.warn(`[tickets] ${label} failed`, error);
}

let handlersRegistered = false;

export function registerTicketSyncHandlers(): void {
  if (handlersRegistered) return;
  handlersRegistered = true;

  setTicketMutationSync({
    onCreateTicket(input, ticket) {
      const body: Record<string, unknown> = {
        title: input.title,
        description: input.description,
        type: input.type,
        priority: input.priority,
        source: input.source,
        business_impact: input.businessImpact ?? "",
        expected_outcome: input.expectedOutcome ?? "",
        is_core: input.isCore ?? false,
        estimated_points: input.estimatedPoints ?? 0,
      };
      if (input.projectId) body.project_id = input.projectId;
      if (input.dueDate) body.due_date = input.dueDate;
      if (input.expectedLaunchedAt) body.expected_launched_at = input.expectedLaunchedAt;
      if (input.relatedTicketId) body.related_ticket_id = input.relatedTicketId;
      if (input.agentId) body.agent_id = input.agentId;
      if (input.assigneeType === "agent" && input.assigneeAgentId && !input.agentId) {
        body.assignee_type = "agent";
        body.assignee_agent_id = input.assigneeAgentId;
      } else if (input.assigneeType === "member" && input.assigneeMemberId) {
        body.assignee_type = "member";
        body.assignee_member_id = input.assigneeMemberId;
      } else if (input.assigneeType !== "none" && input.assignee) {
        const assigneeMember = listMembers().find(
          (member) =>
            member.id === input.assigneeMemberId ||
            member.name === input.assignee,
        );
        if (assigneeMember) {
          body.assignee_type = "member";
          body.assignee_member_id = assigneeMember.id;
        }
      }
      const idem = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : undefined;
      void ticketApi.createTicket(body as never, idem).then((created) => {
        // Keep the local cache aligned with the backend-assigned id/number and
        // the project owner resolved by the backend.
        if (created.id) ticket.id = created.id;
        if (created.ticket_number && created.ticket_number !== ticket.ticketNumber) {
          ticket.ticketNumber = created.ticket_number;
        }
        if (created.assignee_name) {
          ticket.assignee = created.assignee_name;
          ticket.assigneeType = created.assignee_type as Ticket["assigneeType"];
          ticket.assigneeMemberId = created.assignee_member_id;
        }
      }).catch(ignoreError("create ticket"));
    },
    onArchiveTicket(ticket, archived) {
      void ticketApi
        .setTicketArchived(syncTicketRef(ticket), archived)
        .catch(ignoreError("archive ticket"));
    },
    onUpdateTicket(ticket, previous, patch) {
      const ref = syncTicketRef(ticket);
      if (patch.status && patch.status !== previous.status) {
        const acceptanceFeedback =
          patch.acceptanceFeedback ?? ticket.acceptanceFeedback;
        void ticketApi
          .transitionTicket(ref, {
            to: patch.status,
            acceptance_feedback: acceptanceFeedback,
            actual_launched_at: patch.actualLaunchedAt ?? ticket.actualLaunchedAt,
            ...(patch.status === "deferred" && acceptanceFeedback.trim()
              ? { reason: acceptanceFeedback }
              : {}),
          })
          .catch(ignoreError("transition ticket"));
        return;
      }
      const body: Record<string, unknown> = {};
      const map: Array<[keyof Ticket, string]> = [
        ["projectId", "project_id"],
        ["title", "title"],
        ["description", "description"],
        ["type", "type"],
        ["priority", "priority"],
        ["source", "source"],
        ["businessImpact", "business_impact"],
        ["expectedOutcome", "expected_outcome"],
        ["isCore", "is_core"],
        ["acceptanceFeedback", "acceptance_feedback"],
        ["actualLaunchedAt", "actual_launched_at"],
        ["expectedLaunchedAt", "expected_launched_at"],
        ["dueDate", "due_date"],
        ["estimatedPoints", "estimated_points"],
        ["relatedTicketId", "related_ticket_id"],
        ["agentId", "agent_id"],
      ];
      for (const [key, wire] of map) {
        if (key in patch) body[wire] = patch[key];
      }
      if (
        "assignee" in patch ||
        "assigneeType" in patch ||
        "assigneeAgentId" in patch ||
        "assigneeMemberId" in patch
      ) {
        const assigneeName = ticket.assignee ?? "";
        const unassigned =
          ticket.assigneeType === "none" ||
          !assigneeName ||
          assigneeName === "未分配" ||
          assigneeName === "待分配";
        if (ticket.assigneeType === "agent" && ticket.assigneeAgentId) {
          body.assignee_type = "agent";
          body.assignee_agent_id = ticket.assigneeAgentId;
        } else if (ticket.assigneeType === "agent") {
          body.assignee_type = "none";
        } else if (!unassigned) {
          const member = listMembers().find(
            (item) =>
              (ticket.assigneeMemberId && item.id === ticket.assigneeMemberId) ||
              item.name === assigneeName,
          );
          if (member) {
            body.assignee_type = "member";
            body.assignee_member_id = member.id;
          } else if (ticket.assigneeType === "none") {
            body.assignee_type = "none";
          }
        } else {
          body.assignee_type = "none";
        }
      }
      if (Object.keys(body).length > 0) {
        void ticketApi.updateTicket(ref, body).catch(ignoreError("update ticket"));
      }
    },
    onLinkIssues(ticket, project, requirements, issues) {
      if (!isUUID(project.id)) return;
      const issueIDs = Array.from(
        new Set(
          [...requirements.flatMap((r) => r.linkedIssues), ...issues]
            .map((issue) => issue.issueId)
            .filter(isUUID),
        ),
      );
      if (issueIDs.length === 0) return;
      void ticketApi
        .addTasksFromIssues(syncTicketRef(ticket), { project_id: project.id, issue_ids: issueIDs })
        .catch(ignoreError("link issues to ticket"));
    },
    onNewIssue(ticket, project, _result, input) {
      if (!isUUID(project.id)) return;
      const idem = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : undefined;
      void ticketApi
        .addTaskFromNewIssue(
          syncTicketRef(ticket),
          {
            project_id: project.id,
            title: input.title,
            description: input.description ?? "",
            priority: input.priority ?? "p2",
          },
          idem,
        )
        .catch(ignoreError("create task from new issue"));
    },
    onRemoveRequirement(_ticket, requirement) {
      if (!isUUID(requirement.id)) return;
      void ticketApi.deleteTask(requirement.id).catch(ignoreError("delete task"));
    },
    onSetSubscription(ticket, subscribed, memberId) {
      void ticketApi
        .setSubscription(syncTicketRef(ticket), subscribed, memberId)
        .catch(ignoreError("set ticket subscription"));
    },
    onAddMessage(ticket, message) {
      if (!isUUID(ticket.id)) return;
      void ticketApi
        .createMessage(syncTicketRef(ticket), { body: message.body, parent_id: message.parentId })
        .catch(ignoreError("create message"));
    },
    onUpdateMessage(_ticket, message, patch) {
      if (!isUUID(message.id)) return;
      const body: { body?: string; pinned?: boolean; resolved?: boolean } = {};
      if (typeof patch.body === "string") body.body = patch.body;
      if (typeof patch.pinned === "boolean") body.pinned = patch.pinned;
      if (typeof patch.resolved === "boolean") body.resolved = patch.resolved;
      if (Object.keys(body).length === 0) return;
      void ticketApi.updateMessage(message.id, body).catch(ignoreError("update message"));
    },
    onToggleMessageReaction(_ticket, messageId, emoji, reacted) {
      if (!isUUID(messageId)) return;
      void ticketApi
        .setMessageReaction(messageId, emoji, reacted)
        .catch(ignoreError("set message reaction"));
    },
    onRemoveMessage(_ticket, message) {
      if (!isUUID(message.id)) return;
      void ticketApi.deleteMessage(message.id).catch(ignoreError("delete message"));
    },
    onCreatePlan(plan) {
      if (!isUUID(plan.projectId)) return;
      const owner = listMembers().find((member) => member.name === plan.owner);
      void ticketApi
        .createPlan({
          project_id: plan.projectId,
          name: plan.name,
          plan_type: plan.planType,
          start_date: plan.startDate,
          end_date: plan.endDate,
          objective: plan.objective,
          status: plan.status,
          ...(owner?.id || currentMemberId ? { owner_member_id: owner?.id || currentMemberId } : {}),
        })
        .catch(ignoreError("create plan"));
    },
    onUpdatePlan(plan, previous) {
      if (!isUUID(plan.id)) return;
      if (plan.status !== previous.status) {
        void ticketApi.transitionPlan(plan.id, plan.status).catch(ignoreError("transition plan"));
        return;
      }
      const owner = listMembers().find((member) => member.name === plan.owner);
      void ticketApi
        .updatePlan(plan.id, {
          name: plan.name,
          plan_type: plan.planType,
          start_date: plan.startDate,
          end_date: plan.endDate,
          objective: plan.objective,
          ...(owner ? { owner_member_id: owner.id } : {}),
        })
        .catch(ignoreError("update plan"));
    },
    onUpsertPlanItem(planId, ticketId, item) {
      if (!isUUID(planId) || !isUUID(ticketId)) return;
      void ticketApi
        .upsertPlanItem(planId, {
          ticket_id: ticketId,
          commitment: item.commitment,
          priority_order: item.priorityOrder,
          note: item.note ?? "",
        })
        .catch(ignoreError("upsert plan item"));
    },
    onRemovePlanItem(planId, ticketId) {
      if (!isUUID(planId) || !isUUID(ticketId)) return;
      void ticketApi.deletePlanItem(planId, ticketId).catch(ignoreError("remove plan item"));
    },
    onReplaceVersionTickets(versionId, ticketIds) {
      if (!isUUID(versionId)) return;
      void ticketApi.replaceVersionTickets(versionId, ticketIds).catch(ignoreError("replace version tickets"));
    },
    onUpdateVersion(version, previous) {
      if (!isUUID(version.id)) return;
      if (version.status !== previous.status) {
        void ticketApi.transitionVersion(version.id, version.status).catch(ignoreError("transition version"));
        return;
      }
      void ticketApi
        .updateVersion(version.id, {
          name: version.name,
          description: version.description,
          start_date: version.startDate,
          target_date: version.targetDate,
          release_notes: version.releaseNotes,
        })
        .catch(ignoreError("update version"));
    },
    onCreateRelease(release) {
      if (!isUUID(release.versionId)) return;
      void ticketApi
        .createRelease(release.versionId, {
          release_number: release.releaseNumber,
          environment: release.environment,
          release_notes: release.releaseNotes,
          deployment_url: release.deploymentUrl ?? "",
        })
        .catch(ignoreError("create release"));
    },
    onUpdateRelease(release, previous) {
      if (!isUUID(release.id) || release.status === previous.status) return;
      void ticketApi.transitionRelease(release.id, release.status).catch(ignoreError("transition release"));
    },
  });

  setPermissionMutationSync({
    onUpdateMemberRole(member, role) {
      if (!isUUID(member.id)) return;
      invalidateTicketProjectCache();
      void ticketApi.updateMember(member.id, { role }).catch(ignoreError("update member role"));
    },
    onUpdateMemberProjects(member, projectIds) {
      if (!isUUID(member.id)) return;
      invalidateTicketProjectCache();
      void ticketApi.updateMember(member.id, { project_ids: projectIds }).catch(ignoreError("update member projects"));
    },
    onUpdateMemberStatus(member, status) {
      if (!isUUID(member.id)) return;
      invalidateTicketProjectCache();
      void ticketApi.updateMember(member.id, { status }).catch(ignoreError("update member status"));
    },
    onRemoveMember(member) {
      if (!isUUID(member.id)) return;
      invalidateTicketProjectCache();
      void ticketApi.deleteMember(member.id).catch(ignoreError("remove member"));
    },
    onSetRolePermission(role, permission, enabled, projectId) {
      void ticketApi
        .setPermissions({ role, permission, enabled, project_id: isUUID(projectId) ? projectId : undefined })
        .catch(ignoreError("set permission"));
    },
    onResetRolePermissions(projectId) {
      void ticketApi.resetPermissions(isUUID(projectId) ? projectId : undefined).catch(ignoreError("reset permissions"));
    },
  });
}

registerTicketSyncHandlers();

/** Subscribe to SSE and invoke the callback when a refresh is warranted. */
export function watchTicketEvents(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => onChange(), 250);
  };
  const unsubscribe = subscribeTicketEvents({
    onEvent: (event) => {
      // Task snapshot syncs refresh the ticket workspace; comment/discussion
      // updates are applied in place by the surfaces that render them so the
      // detail page keeps its scroll position and draft state.
      if (event.event === "ticket_task:updated") {
        if (event.data.changed.length === 0 && !event.data.activity_created) return;
        schedule();
        return;
      }
      if (event.event === "ticket_task:issue_deleted") schedule();
    },
  });
  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}

// Keep type imports referenced for consumers that need compile-time checks.
export type { DepartmentDTO, TicketTaskDTO };
