export type PermissionRole =
  | "owner"
  | "admin"
  | "product"
  | "developer"
  | "business_lead"
  | "business"
  | "viewer";

/**
 * How far a role can see ticket data. Functional permissions decide what a
 * role can do; data scope decides which tickets/projects it can even reach:
 * - all_projects: owner/admin/product see every project and ticket. Product
 *   managers still bind the projects they are responsible for so automatic
 *   ticket assignment can resolve the right owner.
 * - assigned_projects: project roles (developer/viewer) only see
 *   the projects bound on the member (projectIds).
 * - own_tickets: business submitters only see tickets they reported.
 * - team_tickets: business leads see their own tickets plus tickets reported
 *   by business members whose managerId points at them.
 */
export type DataScope =
  | "all_projects"
  | "assigned_projects"
  | "own_tickets"
  | "team_tickets";

export type MemberStatus = "active" | "suspended";

export type PermissionId =
  | "view_all_tickets"
  | "submit_ticket"
  | "review_ticket"
  | "split_requirement"
  | "link_issue"
  | "manage_plan"
  | "manage_version"
  | "manage_members"
  | "manage_permissions"
  | "view_audit";

export type PermissionGroup = "tickets" | "planning" | "delivery" | "admin";

export interface TeamMember {
  id: string;
  userId?: string;
  name: string;
  email: string;
  avatarUrl?: string;
  role: PermissionRole;
  department: string;
  projectIds: string[];
  status: MemberStatus;
  lastActiveAt: string;
  joinedAt: string;
  /** For business members: the business lead they report to. */
  managerId?: string;
}

export const PERMISSION_ROLES: PermissionRole[] = [
  "owner",
  "admin",
  "product",
  "developer",
  "business_lead",
  "business",
  "viewer",
];

export const ROLE_DATA_SCOPE: Record<PermissionRole, DataScope> = {
  owner: "all_projects",
  admin: "all_projects",
  product: "all_projects",
  developer: "assigned_projects",
  business_lead: "team_tickets",
  business: "own_tickets",
  viewer: "assigned_projects",
};

export const PERMISSION_GROUPS: {
  id: PermissionGroup;
  permissions: PermissionId[];
}[] = [
  { id: "tickets", permissions: ["view_all_tickets", "submit_ticket", "review_ticket", "split_requirement", "link_issue"] },
  { id: "planning", permissions: ["manage_plan"] },
  { id: "delivery", permissions: ["manage_version"] },
  { id: "admin", permissions: ["manage_members", "manage_permissions", "view_audit"] },
];

export const PERMISSION_IDS: PermissionId[] = PERMISSION_GROUPS.flatMap(
  (group) => group.permissions,
);

function allPermissions(enabled: boolean): Record<PermissionId, boolean> {
  return Object.fromEntries(PERMISSION_IDS.map((id) => [id, enabled])) as Record<
    PermissionId,
    boolean
  >;
}

const seedRolePermissions: Record<PermissionRole, Record<PermissionId, boolean>> = {
  owner: allPermissions(true),
  admin: {
    ...allPermissions(true),
    manage_permissions: false,
  },
  product: {
    ...allPermissions(false),
    view_all_tickets: true,
    submit_ticket: true,
    review_ticket: true,
    split_requirement: true,
    link_issue: true,
    manage_plan: true,
    manage_version: true,
  },
  developer: {
    ...allPermissions(false),
    view_all_tickets: true,
    submit_ticket: true,
    split_requirement: true,
    link_issue: true,
  },
  business_lead: {
    ...allPermissions(false),
    view_all_tickets: true,
    submit_ticket: true,
  },
  business: {
    ...allPermissions(false),
    view_all_tickets: true,
    submit_ticket: true,
  },
  viewer: {
    ...allPermissions(false),
    view_all_tickets: true,
  },
};

const seedMembers: TeamMember[] = [
  {
    id: "u-chenan",
    name: "陈安",
    email: "chenan@example.com",
    role: "owner",
    department: "产品负责人",
    projectIds: ["proj-ticket", "proj-web", "proj-ops"],
    status: "active",
    lastActiveAt: "12/18 12:20",
    joinedAt: "2026-08-12",
  },
  {
    id: "u-linke",
    name: "林可",
    email: "linke@example.com",
    role: "admin",
    department: "产品经理",
    projectIds: ["proj-ticket", "proj-web"],
    status: "active",
    lastActiveAt: "12/18 12:05",
    joinedAt: "2026-09-01",
  },
  {
    id: "u-sunyue",
    name: "孙悦",
    email: "sunyue@example.com",
    role: "product",
    department: "产品经理",
    projectIds: ["proj-ticket"],
    status: "active",
    lastActiveAt: "12/18 10:50",
    joinedAt: "2026-09-18",
  },
  {
    id: "u-lina",
    name: "李娜",
    email: "lina@example.com",
    role: "product",
    department: "产品经理",
    projectIds: ["proj-web"],
    status: "active",
    lastActiveAt: "12/17 17:30",
    joinedAt: "2026-10-09",
  },
  {
    id: "u-zhouyuan",
    name: "周远",
    email: "zhouyuan@example.com",
    role: "developer",
    department: "研发工程师",
    projectIds: ["proj-ticket", "proj-ops"],
    status: "active",
    lastActiveAt: "12/18 11:40",
    joinedAt: "2026-08-20",
  },
  {
    id: "u-wangmin",
    name: "王敏",
    email: "wangmin@example.com",
    role: "business_lead",
    department: "业务运营",
    projectIds: ["proj-ticket"],
    status: "active",
    lastActiveAt: "12/18 09:35",
    joinedAt: "2026-11-02",
  },
  {
    id: "u-liuyang",
    name: "刘洋",
    email: "liuyang@customer.example.com",
    role: "business",
    department: "客户成功",
    projectIds: ["proj-ticket"],
    status: "active",
    lastActiveAt: "12/18 10:15",
    joinedAt: "2026-11-15",
    managerId: "u-wangmin",
  },
  {
    id: "u-zhaolei",
    name: "赵磊",
    email: "zhaolei@example.com",
    role: "business",
    department: "业务运营",
    projectIds: ["proj-ticket"],
    status: "active",
    lastActiveAt: "12/17 16:10",
    joinedAt: "2026-11-20",
    managerId: "u-wangmin",
  },
  {
    id: "u-wutong",
    name: "吴桐",
    email: "wutong@example.com",
    role: "viewer",
    department: "内审",
    projectIds: ["proj-ticket", "proj-web", "proj-ops"],
    status: "suspended",
    lastActiveAt: "12/02 15:00",
    joinedAt: "2026-10-21",
  },
];

const memberStore = new Map<string, TeamMember>(
  seedMembers.map((member) => [member.id, member]),
);
const rolePermissions: Record<PermissionRole, Record<PermissionId, boolean>> =
  JSON.parse(JSON.stringify(seedRolePermissions));

/**
 * Per-project overrides layered over the global role matrix. An override only
 * stores cells that differ from the global default; clearing the project
 * returns it to inheriting the global matrix.
 */
const projectRolePermissions: Record<
  string,
  Partial<Record<PermissionRole, Partial<Record<PermissionId, boolean>>>>
> = {};

export interface PermissionMutationSync {
  onUpdateMemberRole?: (member: TeamMember, role: PermissionRole) => void;
  onUpdateMemberProjects?: (member: TeamMember, projectIds: string[]) => void;
  onUpdateMemberStatus?: (member: TeamMember, status: MemberStatus) => void;
  onRemoveMember?: (member: TeamMember) => void;
  onSetRolePermission?: (role: PermissionRole, permission: PermissionId, enabled: boolean, projectId?: string) => void;
  onResetRolePermissions?: (projectId?: string) => void;
}

let permissionSync: PermissionMutationSync | null = null;

export function setPermissionMutationSync(handlers: PermissionMutationSync | null): void {
  permissionSync = handlers;
}

export function replacePermissionsFromApi(
  members: TeamMember[],
  matrix: Record<PermissionRole, Record<PermissionId, boolean>>,
): void {
  memberStore.clear();
  for (const member of members) memberStore.set(member.id, member);
  for (const role of PERMISSION_ROLES) {
    rolePermissions[role] = { ...matrix[role] };
  }
  for (const key of Object.keys(projectRolePermissions)) delete projectRolePermissions[key];
}

let currentTicketMemberId: string | null = null;

export function setCurrentTicketMemberId(id: string | null): void {
  currentTicketMemberId = id;
}

export function getCurrentTicketMember(identity?: {
  id?: string | null;
  name?: string | null;
  email?: string | null;
}): TeamMember | undefined {
  if (currentTicketMemberId) {
    const member = memberStore.get(currentTicketMemberId);
    if (member) return member;
  }
  const members = listMembers();
  if (identity?.id) {
    const byId = members.find(
      (member) => member.id === identity.id || member.userId === identity.id,
    );
    if (byId) return byId;
  }
  if (identity?.email) {
    const email = identity.email.toLowerCase();
    const byEmail = members.find(
      (member) => member.email.toLowerCase() === email,
    );
    if (byEmail) return byEmail;
  }
  if (identity?.name) {
    return members.find((member) => member.name === identity.name);
  }
  return undefined;
}

export function ticketRoleCanManagePermissions(
  role: PermissionRole | null | undefined,
): boolean {
  return role === "owner" || role === "admin";
}

export function ticketRoleIsRestrictedNav(
  role: PermissionRole | null | undefined,
): boolean {
  return role === "viewer" || role === "business" || role === "business_lead";
}

export function ticketRoleCanEnterIssues(
  role: PermissionRole | null | undefined,
): boolean {
  return (
    role === "owner" ||
    role === "admin" ||
    role === "product" ||
    role === "developer"
  );
}

export function listMembers(): TeamMember[] {
  return Array.from(memberStore.values());
}

export function updateMemberRole(id: string, role: PermissionRole): TeamMember | undefined {
  const member = memberStore.get(id);
  if (!member) return undefined;
  const next = { ...member, role };
  memberStore.set(id, next);
  permissionSync?.onUpdateMemberRole?.(next, role);
  return next;
}

export function updateMemberProjects(
  id: string,
  projectIds: string[],
): TeamMember | undefined {
  const member = memberStore.get(id);
  if (!member) return undefined;
  const next = { ...member, projectIds };
  memberStore.set(id, next);
  permissionSync?.onUpdateMemberProjects?.(next, projectIds);
  return next;
}

export function setMemberStatus(id: string, status: MemberStatus): TeamMember | undefined {
  const member = memberStore.get(id);
  if (!member) return undefined;
  const next = { ...member, status };
  memberStore.set(id, next);
  permissionSync?.onUpdateMemberStatus?.(next, status);
  return next;
}

export function removeMember(id: string): boolean {
  const existing = memberStore.get(id);
  const removed = memberStore.delete(id);
  if (removed && existing) permissionSync?.onRemoveMember?.(existing);
  return removed;
}

export function roleHasPermission(
  role: PermissionRole | null | undefined,
  permission: PermissionId,
  projectId?: string,
): boolean {
  if (!role) return false;
  return Boolean(listRolePermissions(projectId)[role]?.[permission]);
}

export function listRolePermissions(projectId?: string): Record<
  PermissionRole,
  Record<PermissionId, boolean>
> {
  const next = JSON.parse(JSON.stringify(rolePermissions)) as Record<
    PermissionRole,
    Record<PermissionId, boolean>
  >;
  if (!projectId) return next;
  const overrides = projectRolePermissions[projectId];
  if (!overrides) return next;
  for (const role of PERMISSION_ROLES) {
    const roleOverrides = overrides[role];
    if (!roleOverrides) continue;
    for (const permission of PERMISSION_IDS) {
      const value = roleOverrides[permission];
      if (typeof value === "boolean" && role !== "owner") {
        next[role][permission] = value;
      }
    }
  }
  return next;
}

export function setRolePermission(
  role: PermissionRole,
  permission: PermissionId,
  enabled: boolean,
  projectId?: string,
): void {
  if (role === "owner") return;
  permissionSync?.onSetRolePermission?.(role, permission, enabled, projectId);
  if (!projectId) {
    rolePermissions[role][permission] = enabled;
    return;
  }
  const overrides = (projectRolePermissions[projectId] ??= {});
  const roleOverrides = (overrides[role] ??= {});
  if (enabled === rolePermissions[role][permission]) {
    delete roleOverrides[permission];
    if (Object.keys(roleOverrides).length === 0) delete overrides[role];
    if (Object.keys(overrides).length === 0) delete projectRolePermissions[projectId];
    return;
  }
  roleOverrides[permission] = enabled;
}

export function resetRolePermissions(projectId?: string): void {
  permissionSync?.onResetRolePermissions?.(projectId);
  if (projectId) {
    delete projectRolePermissions[projectId];
    return;
  }
  for (const role of PERMISSION_ROLES) {
    rolePermissions[role] = { ...seedRolePermissions[role] };
  }
}

export function listSubordinates(memberId: string): TeamMember[] {
  return listMembers().filter((member) => member.managerId === memberId);
}

export function findMemberByEmail(email?: string | null): TeamMember | undefined {
  if (!email) return undefined;
  const normalized = email.toLowerCase();
  return listMembers().find((member) => member.email.toLowerCase() === normalized);
}

export interface TicketVisibilityTarget {
  projectId?: string;
  reporterId?: string;
  reporterName?: string;
}

export function canMemberViewTicket(
  member: TeamMember | undefined,
  ticket: TicketVisibilityTarget,
  members: TeamMember[] = listMembers(),
): boolean {
  if (!member) return false;
  const scope = ROLE_DATA_SCOPE[member.role];
  const isOwnTicket = ticket.reporterId
    ? ticket.reporterId === member.id
    : ticket.reporterName === member.name;
  if (scope === "all_projects") return true;
  if (scope === "assigned_projects") {
    return Boolean(ticket.projectId && member.projectIds.includes(ticket.projectId));
  }
  if (scope === "own_tickets") return isOwnTicket;
  if (isOwnTicket) return true;
  const subordinateIds = new Set(
    members
      .filter((candidate) => candidate.managerId === member.id && candidate.role === "business")
      .flatMap((candidate) => [candidate.id, candidate.name]),
  );
  return Boolean(
    (ticket.reporterId && subordinateIds.has(ticket.reporterId)) ||
      (ticket.reporterName && subordinateIds.has(ticket.reporterName)),
  );
}
