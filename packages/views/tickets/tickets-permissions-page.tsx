"use client";

import { useEffect, useMemo, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Input } from "@multica/ui/components/ui/input";
import { Switch } from "@multica/ui/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@multica/ui/components/ui/tabs";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Crown,
  Eye,
  FolderKanban,
  GripVertical,
  MoreHorizontal,
  Search,
  Shield,
  Trash2,
  User,
  UserMinus,
  UserPlus,
  Users,
  type IconComponent,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useAuthStore } from "@multica/core/auth";
import { ticketPaths as paths } from "./routes";
import { useNavigation } from "../navigation";
import { useT } from "../i18n";
import { PageHeader } from "../layout/page-header";
import { InitialAvatar, StatusBadge } from "./labels";
import { PillButton } from "./components/pill-button";
import { findProject, listProjects } from "./mock-data";
import {
  PERMISSION_GROUPS,
  PERMISSION_ROLES,
  ROLE_DATA_SCOPE,
  getCurrentTicketMember,
  listMembers,
  listSubordinates,
  listRolePermissions,
  removeMember,
  resetRolePermissions,
  setMemberStatus,
  setRolePermission,
  ticketRoleCanManagePermissions,
  updateMemberProjects,
  updateMemberRole,
  type PermissionRole,
  type TeamMember,
} from "./permissions-data";
import { TicketWorkbenchShell } from "./workbench-shell";

type PermissionsTab = "members" | "roles";

const ROLE_ICONS: Record<PermissionRole, IconComponent> = {
  owner: Crown,
  admin: Shield,
  product: User,
  developer: User,
  business_lead: Users,
  business: User,
  viewer: Eye,
};

const ROLE_TONES: Record<
  PermissionRole,
  "brand" | "info" | "success" | "warning" | "neutral" | "muted"
> = {
  owner: "brand",
  admin: "info",
  product: "success",
  developer: "warning",
  business_lead: "info",
  business: "neutral",
  viewer: "muted",
};

function getProjectIds(): string[] {
  return listProjects().map((project) => project.id);
}

const PROJECT_ORDER_STORAGE_KEY = "tickets.permissions.project_order";

function getStoredProjectIds(): string[] {
  const projectIds = getProjectIds();
  if (typeof window === "undefined") return projectIds;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PROJECT_ORDER_STORAGE_KEY) ?? "null");
    if (!Array.isArray(parsed) || !parsed.every((id) => typeof id === "string")) {
      return projectIds;
    }
    const stored = parsed.filter(
      (id, index) => projectIds.includes(id) && parsed.indexOf(id) === index,
    );
    return [...stored, ...projectIds.filter((id) => !stored.includes(id))];
  } catch {
    return projectIds;
  }
}

function storeProjectIds(projectIds: string[]): void {
  try {
    window.localStorage.setItem(PROJECT_ORDER_STORAGE_KEY, JSON.stringify(projectIds));
  } catch {
    // The in-memory order still applies when browser storage is unavailable.
  }
}

export function TicketsPermissionsPage() {
  const { t } = useT("tickets");
  const { searchParams, replace } = useNavigation();
  const tabParam = searchParams.get("tab");
  const tab: PermissionsTab = tabParam === "roles" ? "roles" : "members";
  const setTab = (next: PermissionsTab) => {
    replace(`${paths.ticketPermissions()}?tab=${next}`);
  };

  const [members, setMembers] = useState<TeamMember[]>(() => listMembers());
  const [scopeProjectId, setScopeProjectId] = useState("");
  const [matrix, setMatrix] = useState(() => listRolePermissions());
  const [savedMatrix, setSavedMatrix] = useState(() => listRolePermissions());
  const [projectMember, setProjectMember] = useState<TeamMember | null>(null);
  const [removeTarget, setRemoveTarget] = useState<TeamMember | null>(null);

  const dirty = useMemo(
    () => JSON.stringify(matrix) !== JSON.stringify(savedMatrix),
    [matrix, savedMatrix],
  );
  const user = useAuthStore((state) => state.user);
  const currentMember = getCurrentTicketMember({
    id: user?.id,
    name: user?.name,
    email: user?.email,
  });
  const canViewPermissions = ticketRoleCanManagePermissions(
    currentMember?.role,
  );
  useEffect(() => {
    if (!canViewPermissions) replace(paths.tickets());
  }, [canViewPermissions, replace]);
  if (!canViewPermissions) return null;

  const refresh = () => {
    setMembers(listMembers());
  };

  const projectIdForScope = scopeProjectId || undefined;

  const loadPermissionScope = (nextProjectId: string) => {
    setScopeProjectId(nextProjectId);
    const fresh = listRolePermissions(nextProjectId || undefined);
    setMatrix(fresh);
    setSavedMatrix(fresh);
  };

  const savePermissions = () => {
    for (const role of PERMISSION_ROLES) {
      for (const group of PERMISSION_GROUPS) {
        for (const permission of group.permissions) {
          setRolePermission(role, permission, matrix[role][permission], projectIdForScope);
        }
      }
    }
    setSavedMatrix(listRolePermissions(projectIdForScope));
    toast.success(t(($) => $.permissions.permissions_saved));
  };

  const resetPermissions = () => {
    resetRolePermissions(projectIdForScope);
    const fresh = listRolePermissions(projectIdForScope);
    setMatrix(fresh);
    setSavedMatrix(fresh);
    toast.success(t(($) => $.permissions.permissions_reset));
  };

  return (
    <TicketWorkbenchShell active="permissions">
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as PermissionsTab)}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <PageHeader>
          <div className="flex min-w-0 flex-1 items-center gap-2 self-stretch">
            <h1 className="flex min-w-0 items-center gap-2 px-2 text-body font-medium">
              <Shield aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{t(($) => $.nav.permissions)}</span>
            </h1>
            <TabsList
              variant="line"
              className="shrink-0 gap-0 p-0 group-data-horizontal/tabs:h-full"
            >
              <TabsTrigger value="members" className="h-full rounded-none px-2.5">
                {t(($) => $.permissions.tabs.members)}
              </TabsTrigger>
              <TabsTrigger value="roles" className="h-full rounded-none px-2.5">
                {t(($) => $.permissions.tabs.roles)}
              </TabsTrigger>
            </TabsList>
          </div>
          {tab === "roles" && (
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-muted-foreground"
                onClick={resetPermissions}
              >
                {t(($) => $.permissions.reset_permissions)}
              </Button>
              <Button size="sm" className="h-7" disabled={!dirty} onClick={savePermissions}>
                {t(($) => $.permissions.save_permissions)}
              </Button>
            </div>
          )}
        </PageHeader>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-6xl p-6">
            <TabsContent value="members" className="space-y-4">
              <MembersTab
                members={members}
                onRoleChange={(member, role) => {
                  updateMemberRole(member.id, role);
                  refresh();
                  toast.success(
                    t(($) => $.permissions.member_role_changed, {
                      name: member.name,
                      role: t(($) => $.permissions.roles[role]),
                    }),
                  );
                }}
                onManageProjects={setProjectMember}
                onToggleStatus={(member) => {
                  const next = member.status === "active" ? "suspended" : "active";
                  setMemberStatus(member.id, next);
                  refresh();
                  toast.success(
                    next === "active"
                      ? t(($) => $.permissions.member_enabled, { name: member.name })
                      : t(($) => $.permissions.member_suspended, { name: member.name }),
                  );
                }}
                onRemove={setRemoveTarget}
              />
            </TabsContent>

            <TabsContent value="roles" className="space-y-4">
              <div className="rounded-lg border border-border bg-surface p-4">
                <p className="text-body text-foreground">
                  {t(($) => $.permissions.roles_desc)}
                </p>
                <p className="mt-1 text-caption text-muted-foreground">
                  {t(($) => $.permissions.owner_locked_hint)}
                </p>
              </div>

              <div className="rounded-lg border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-caption font-medium text-muted-foreground">
                      {t(($) => $.permissions.permission_scope)}
                    </p>
                    <p className="mt-0.5 truncate text-body font-medium text-foreground">
                      {scopeProjectId
                        ? (findProject(scopeProjectId)?.name ?? scopeProjectId)
                        : t(($) => $.permissions.global_default)}
                    </p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <PillButton className="h-8 px-2.5">
                          <FolderKanban className="size-3.5 text-muted-foreground" />
                          <span className="max-w-40 truncate">
                            {scopeProjectId
                              ? (findProject(scopeProjectId)?.name ?? scopeProjectId)
                              : t(($) => $.permissions.global_default)}
                          </span>
                          <ChevronDown className="size-3.5 text-muted-foreground" />
                        </PillButton>
                      }
                    />
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>
                          {t(($) => $.permissions.permission_scope)}
                        </DropdownMenuLabel>
                        <DropdownMenuItem
                          onClick={() => loadPermissionScope("")}
                          className="justify-between"
                        >
                          {t(($) => $.permissions.global_default)}
                          {!scopeProjectId && <Check />}
                        </DropdownMenuItem>
                        {getProjectIds().map((projectId) => {
                          const project = findProject(projectId);
                          if (!project) return null;
                          return (
                            <DropdownMenuItem
                              key={projectId}
                              onClick={() => loadPermissionScope(projectId)}
                              className="justify-between"
                            >
                              {project.name}
                              {scopeProjectId === projectId && <Check />}
                            </DropdownMenuItem>
                          );
                        })}
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {scopeProjectId && (
                  <p className="mt-2 text-caption text-muted-foreground">
                    {t(($) => $.permissions.project_scope_hint, {
                      project: findProject(scopeProjectId)?.name ?? scopeProjectId,
                    })}
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-border bg-surface p-4">
                <h2 className="text-body font-medium text-foreground">
                  {t(($) => $.permissions.data_scope_title)}
                </h2>
                <p className="mt-1 text-caption text-muted-foreground">
                  {t(($) => $.permissions.data_scope_desc)}
                </p>
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  {PERMISSION_ROLES.map((role) => {
                    const Icon = ROLE_ICONS[role];
                    const scope = ROLE_DATA_SCOPE[role];
                    return (
                      <div
                        key={role}
                        className="rounded-md border border-border bg-background/50 p-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Icon className="size-3.5 text-muted-foreground" />
                          <span className="text-caption font-medium text-foreground">
                            {t(($) => $.permissions.roles[role])}
                          </span>
                          <StatusBadge tone="neutral">
                            {t(($) => $.permissions.scopes[scope])}
                          </StatusBadge>
                        </div>
                        <p className="mt-1 text-caption text-muted-foreground">
                          {t(($) => $.permissions.scope_desc[role])}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-3 flex items-start gap-1.5 text-caption text-muted-foreground">
                  <FolderKanban className="mt-0.5 size-3.5 shrink-0" />
                  <span>{t(($) => $.permissions.project_scope_note)}</span>
                </p>
              </div>

              <div className="overflow-hidden rounded-lg border border-border bg-surface">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1040px] border-collapse text-body">
                    <thead className="sticky top-0 z-10 bg-surface-hover/85 text-caption text-muted-foreground backdrop-blur">
                      <tr className="border-b border-border">
                        <th className="w-[300px] px-4 py-3 text-left font-medium">
                          {t(($) => $.permissions.permission_col)}
                        </th>
                        {PERMISSION_ROLES.map((role) => {
                          const Icon = ROLE_ICONS[role];
                          return (
                            <th key={role} className="px-3 py-3 text-center font-medium">
                              <span className="inline-flex flex-col items-center gap-1">
                                <Icon className="size-4 text-muted-foreground" />
                                <span>{t(($) => $.permissions.roles[role])}</span>
                              </span>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    {PERMISSION_GROUPS.map((group) => (
                      <tbody key={group.id}>
                        <tr className="border-b border-border bg-surface-hover/40">
                          <td
                            colSpan={PERMISSION_ROLES.length + 1}
                            className="px-4 py-1.5 text-caption font-medium text-muted-foreground"
                          >
                            {t(($) => $.permissions.groups[group.id])}
                          </td>
                        </tr>
                        {group.permissions.map((permission) => (
                          <tr
                            key={permission}
                            className="border-b border-border last:border-b-0"
                          >
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-foreground">
                                {t(($) => $.permissions.perms[permission])}
                              </p>
                              <p className="mt-0.5 text-caption text-muted-foreground">
                                {t(($) => $.permissions.perm_desc[permission])}
                              </p>
                            </td>
                            {PERMISSION_ROLES.map((role) => (
                              <td key={role} className="px-3 py-2.5 text-center">
                                <Switch
                                  size="sm"
                                  checked={matrix[role][permission]}
                                  disabled={role === "owner"}
                                  onCheckedChange={(checked) =>
                                    setMatrix((current) => ({
                                      ...current,
                                      [role]: {
                                        ...current[role],
                                        [permission]: checked,
                                      },
                                    }))
                                  }
                                  aria-label={`${t(($) => $.permissions.roles[role])} - ${t(($) => $.permissions.perms[permission])}`}
                                  className="mx-auto"
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    ))}
                  </table>
                </div>
              </div>
            </TabsContent>

          </div>
        </div>
      </Tabs>

      <MemberProjectsDialog
        member={projectMember}
        onOpenChange={(open) => {
          if (!open) setProjectMember(null);
        }}
        onSaved={(member, projectIds) => {
          updateMemberProjects(member.id, projectIds);
          refresh();
          setProjectMember(null);
          toast.success(
            t(($) => $.permissions.member_projects_updated, { name: member.name }),
          );
        }}
      />

      <AlertDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(($) => $.permissions.member_remove_title)}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(($) => $.permissions.member_remove_desc, {
                name: removeTarget?.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t(($) => $.common.cancel)}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!removeTarget) return;
                removeMember(removeTarget.id);
                refresh();
                toast.success(
                  t(($) => $.permissions.member_removed, { name: removeTarget.name }),
                );
                setRemoveTarget(null);
              }}
            >
              {t(($) => $.permissions.member_remove_confirm)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TicketWorkbenchShell>
  );
}

function MembersTab({
  members,
  onRoleChange,
  onManageProjects,
  onToggleStatus,
  onRemove,
}: {
  members: TeamMember[];
  onRoleChange: (member: TeamMember, role: PermissionRole) => void;
  onManageProjects: (member: TeamMember) => void;
  onToggleStatus: (member: TeamMember) => void;
  onRemove: (member: TeamMember) => void;
}) {
  const { t } = useT("tickets");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<PermissionRole | "all">("all");
  const ownerCount = members.filter((member) => member.role === "owner").length;

  const visible = members.filter((member) => {
    if (roleFilter !== "all" && member.role !== roleFilter) return false;
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return [member.name, member.email, member.department]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t(($) => $.permissions.search_placeholder)}
            aria-label={t(($) => $.permissions.search_placeholder)}
            className="pl-8"
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <PillButton className="h-8 px-2.5">
                <Shield className="size-3.5 text-muted-foreground" />
                <span className="text-muted-foreground">
                  {t(($) => $.permissions.role_filter)}
                </span>
                <span>
                  ·{" "}
                  {roleFilter === "all"
                    ? t(($) => $.permissions.all_roles)
                    : t(($) => $.permissions.roles[roleFilter])}
                </span>
              </PillButton>
            }
          />
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => setRoleFilter("all")}
                className="justify-between"
              >
                {t(($) => $.permissions.all_roles)}
                {roleFilter === "all" && <Check />}
              </DropdownMenuItem>
              {PERMISSION_ROLES.map((role) => (
                <DropdownMenuItem
                  key={role}
                  onClick={() => setRoleFilter(role)}
                  className="justify-between"
                >
                  {t(($) => $.permissions.roles[role])}
                  {roleFilter === role && <Check />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="ml-auto text-caption text-muted-foreground">
          {t(($) => $.permissions.member_count, { n: members.length })}
        </span>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-4 py-12 text-center">
          <p className="text-body text-muted-foreground">
            {t(($) => $.permissions.empty_members)}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-surface">
          <div className="hidden grid-cols-[minmax(220px,1.4fr)_130px_120px_minmax(160px,1fr)_90px_100px_32px] gap-3 border-b border-border bg-surface-hover/60 px-4 py-2.5 text-caption font-medium text-muted-foreground lg:grid">
            <span>{t(($) => $.permissions.member_col)}</span>
            <span>{t(($) => $.permissions.role_col)}</span>
            <span>{t(($) => $.permissions.department_col)}</span>
            <span>{t(($) => $.permissions.projects_col)}</span>
            <span>{t(($) => $.permissions.status_col)}</span>
            <span>{t(($) => $.permissions.last_active_col)}</span>
            <span />
          </div>
          {visible.map((member) => (
            <MemberRow
              key={member.id}
              member={member}
              ownerCount={ownerCount}
              onRoleChange={onRoleChange}
              onManageProjects={onManageProjects}
              onToggleStatus={onToggleStatus}
              onRemove={onRemove}
            />
          ))}
        </div>
      )}
    </>
  );
}

function MemberRow({
  member,
  ownerCount,
  onRoleChange,
  onManageProjects,
  onToggleStatus,
  onRemove,
}: {
  member: TeamMember;
  ownerCount: number;
  onRoleChange: (member: TeamMember, role: PermissionRole) => void;
  onManageProjects: (member: TeamMember) => void;
  onToggleStatus: (member: TeamMember) => void;
  onRemove: (member: TeamMember) => void;
}) {
  const { t } = useT("tickets");
  const RoleIcon = ROLE_ICONS[member.role];
  const lastOwner = member.role === "owner" && ownerCount <= 1;
  const businessScoped = ROLE_DATA_SCOPE[member.role] === "own_tickets" || ROLE_DATA_SCOPE[member.role] === "team_tickets";

  return (
    <div className="grid gap-3 border-b border-border px-4 py-3 last:border-b-0 lg:grid-cols-[minmax(220px,1.4fr)_130px_120px_minmax(160px,1fr)_90px_100px_32px] lg:items-center lg:hover:bg-issue-row-hover/50">
      <div className="flex min-w-0 items-center gap-2.5">
        <InitialAvatar name={member.name} avatarUrl={member.avatarUrl} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-body font-medium text-foreground">{member.name}</p>
          <p className="truncate text-caption text-muted-foreground">{member.email}</p>
        </div>
      </div>
      <div className="flex items-center lg:block">
        <StatusBadge tone={ROLE_TONES[member.role]}>
          <RoleIcon className="size-3" />
          {t(($) => $.permissions.roles[member.role])}
        </StatusBadge>
      </div>
      <span className="text-caption text-muted-foreground">{member.department}</span>
      <MemberScopeCell member={member} />
      <div>
        <StatusBadge tone={member.status === "active" ? "success" : "muted"}>
          {member.status === "active"
            ? t(($) => $.permissions.status_active)
            : t(($) => $.permissions.status_suspended)}
        </StatusBadge>
      </div>
      <span className="text-caption text-muted-foreground">{member.lastActiveAt}</span>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <IconButton
              label={t(($) => $.common.more)}
              size="icon-xs"
              className="text-muted-foreground"
            >
              <MoreHorizontal />
            </IconButton>
          }
        />
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t(($) => $.permissions.change_role)}</DropdownMenuLabel>
            {PERMISSION_ROLES.map((role) => (
              <DropdownMenuItem
                key={role}
                disabled={lastOwner || role === member.role}
                onClick={() => onRoleChange(member, role)}
                className="justify-between"
              >
                <span className="flex items-center gap-2">
                  {(() => {
                    const RoleOptionIcon = ROLE_ICONS[role];
                    return <RoleOptionIcon className="size-3.5" />;
                  })()}
                  {t(($) => $.permissions.roles[role])}
                </span>
                {role === member.role && <Check />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => onManageProjects(member)}>
              <FolderKanban />
              {businessScoped
                ? t(($) => $.permissions.view_scope)
                : member.role === "product"
                  ? t(($) => $.permissions.manage_responsible_projects)
                  : t(($) => $.permissions.manage_projects)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onToggleStatus(member)}>
              {member.status === "active" ? <UserMinus /> : <UserPlus />}
              {member.status === "active"
                ? t(($) => $.permissions.suspend_member)
                : t(($) => $.permissions.activate_member)}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              disabled={lastOwner}
              onClick={() => onRemove(member)}
            >
              <Trash2 />
              {t(($) => $.permissions.remove_member)}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function ProjectChips({ projectIds }: { projectIds: string[] }) {
  const { t } = useT("tickets");
  if (projectIds.length === 0) {
    return (
      <span className="text-caption text-muted-foreground">
        {t(($) => $.permissions.member_scope_no_projects)}
      </span>
    );
  }
  return (
    <div className="flex flex-wrap gap-1">
      {projectIds.map((projectId) => (
        <span
          key={projectId}
          className="inline-flex max-w-28 items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground"
        >
          <FolderKanban className="size-3 shrink-0" />
          <span className="truncate">
            {findProject(projectId)?.name ?? projectId}
          </span>
        </span>
      ))}
    </div>
  );
}

function MemberScopeCell({ member }: { member: TeamMember }) {
  const { t } = useT("tickets");
  const scope = ROLE_DATA_SCOPE[member.role];
  if (scope === "assigned_projects") {
    return (
      <div className="flex flex-col gap-1">
        <ProjectChips projectIds={member.projectIds} />
        <span className="text-micro text-faint-foreground">
          {t(($) => $.permissions.member_scope_projects)}
        </span>
      </div>
    );
  }
  const productBinding = scope === "all_projects" && member.role === "product";
  const isTeam = scope === "team_tickets";
  const subtitle = isTeam
    ? listSubordinates(member.id)
        .map((subordinate) => subordinate.name)
        .join("、")
    : null;
  return (
    <div className="flex flex-col gap-1">
      <span className="inline-flex w-fit max-w-full items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-micro text-muted-foreground">
        {scope === "all_projects" ? (
          <Shield className="size-3 shrink-0" />
        ) : (
          <Users className="size-3 shrink-0" />
        )}
        <span className="truncate">
          {scope === "all_projects"
            ? t(($) => $.permissions.member_scope_all_projects)
            : isTeam
              ? t(($) => $.permissions.member_scope_team, {
                  count: listSubordinates(member.id).length,
                })
              : t(($) => $.permissions.member_scope_own)}
        </span>
      </span>
      {productBinding && <ProjectChips projectIds={member.projectIds} />}
      {productBinding && (
        <span className="text-micro text-faint-foreground">
          {t(($) => $.permissions.responsible_projects_label)}
        </span>
      )}
      {subtitle && (
        <span className="truncate text-micro text-faint-foreground">{subtitle}</span>
      )}
    </div>
  );
}

function MemberProjectsDialog({
  member,
  onOpenChange,
  onSaved,
}: {
  member: TeamMember | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (member: TeamMember, projectIds: string[]) => void;
}) {
  const { t } = useT("tickets");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [allProjectOrder, setAllProjectOrder] = useState<string[]>(() => getProjectIds());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!member) return;
    setProjectIds(member.projectIds);
    setAllProjectOrder(getStoredProjectIds());
  }, [member]);

  if (!member) return null;

  const scope = ROLE_DATA_SCOPE[member.role];
  const businessScoped = scope === "own_tickets" || scope === "team_tickets";
  const RoleIcon = ROLE_ICONS[member.role];
  const businessDialog = businessScoped;
  // Product managers keep full data visibility, but still choose the projects
  // they are responsible for so automatic ticket assignment resolves correctly.
  const productBinding = member.role === "product";
  const allProjects = scope === "all_projects" && !productBinding;

  const toggleProject = (projectId: string) => {
    setProjectIds((current) =>
      current.includes(projectId)
        ? current.filter((id) => id !== projectId)
        : [...current, projectId],
    );
  };

  const handleProjectDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setProjectIds((current) => {
      const from = current.indexOf(String(active.id));
      const to = current.indexOf(String(over.id));
      return from < 0 || to < 0 ? current : arrayMove(current, from, to);
    });
  };

  const handleAllProjectDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = allProjectOrder.indexOf(String(active.id));
    const to = allProjectOrder.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const next = arrayMove(allProjectOrder, from, to);
    setAllProjectOrder(next);
    storeProjectIds(next);
  };

  return (
    <Dialog open={member !== null} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[85vh] max-h-[85vh] w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="border-b border-border px-5 py-4 text-left">
          <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <Shield className="size-3.5" />
            <span>{t(($) => $.nav.permissions)}</span>
            <ChevronRight className="size-3 text-faint-foreground" />
            <span>{t(($) => $.permissions.tabs.members)}</span>
          </div>
          <DialogTitle className="mt-2 text-title font-semibold">
            {productBinding
              ? t(($) => $.permissions.manage_responsible_projects)
              : businessDialog
                ? t(($) => $.permissions.business_scope_dialog_title)
                : allProjects
                  ? t(($) => $.permissions.view_scope)
                  : t(($) => $.permissions.manage_projects)}
          </DialogTitle>
          <DialogDescription className="mt-1 text-caption text-muted-foreground">
            {productBinding
              ? t(($) => $.permissions.responsible_projects_dialog_desc, {
                  name: member.name,
                })
              : businessDialog
                ? t(($) => $.permissions.business_scope_dialog_desc)
                : allProjects
                  ? t(($) => $.permissions.all_access_note)
                  : t(($) => $.permissions.projects_dialog_desc, { name: member.name })}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <div className="flex items-center gap-3 rounded-lg border border-border bg-background/60 p-3">
            <InitialAvatar name={member.name} avatarUrl={member.avatarUrl} size="lg" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-body font-medium text-foreground">
                  {member.name}
                </span>
                <StatusBadge tone={ROLE_TONES[member.role]}>
                  <RoleIcon className="size-3" />
                  {t(($) => $.permissions.roles[member.role])}
                </StatusBadge>
              </div>
              <p className="mt-0.5 truncate text-caption text-muted-foreground">
                {member.email} · {member.department}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3">
            <FolderKanban className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-caption font-medium text-foreground">
                  {t(($) => $.permissions.data_scope_title)}
                </span>
                <StatusBadge tone="neutral">
                  {t(($) => $.permissions.scopes[scope])}
                </StatusBadge>
              </div>
              <p className="mt-1 text-caption text-muted-foreground">
                {t(($) => $.permissions.scope_desc[member.role])}
              </p>
            </div>
          </div>

          {businessDialog ? (
            scope === "team_tickets" ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-caption font-medium text-muted-foreground">
                    {t(($) => $.permissions.subordinates_label)}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {t(($) => $.permissions.subordinates_count, {
                      count: listSubordinates(member.id).length,
                    })}
                  </span>
                </div>
                {listSubordinates(member.id).length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-caption text-muted-foreground">
                    {t(($) => $.permissions.no_subordinates)}
                  </p>
                ) : (
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                    {listSubordinates(member.id).map((subordinate) => (
                      <div
                        key={subordinate.id}
                        className="flex items-center gap-2.5 px-3 py-2.5"
                      >
                        <InitialAvatar
                          name={subordinate.name}
                          avatarUrl={subordinate.avatarUrl}
                          size="md"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-caption font-medium text-foreground">
                            {subordinate.name}
                          </p>
                          <p className="truncate text-micro text-muted-foreground">
                            {subordinate.email}
                          </p>
                        </div>
                        <StatusBadge tone={ROLE_TONES[subordinate.role]}>
                          {t(($) => $.permissions.roles[subordinate.role])}
                        </StatusBadge>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null
          ) : allProjects ? (
            <div className="space-y-2">
              <p className="px-1 text-micro font-medium text-muted-foreground">
                {t(($) => $.permissions.drag_project)}
              </p>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                modifiers={[restrictToVerticalAxis, restrictToParentElement]}
                onDragEnd={handleAllProjectDragEnd}
              >
                <SortableContext
                  items={allProjectOrder}
                  strategy={verticalListSortingStrategy}
                >
                  {allProjectOrder.map((projectId) => {
                    const project = findProject(projectId);
                    if (!project) return null;
                    return (
                      <SortableProjectRow
                        key={projectId}
                        projectId={projectId}
                        project={project}
                        checked
                        toggleDisabled
                      />
                    );
                  })}
                </SortableContext>
              </DndContext>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-caption font-medium text-muted-foreground">
                  {productBinding
                    ? t(($) => $.permissions.responsible_projects_label)
                    : t(($) => $.permissions.accessible_projects_label)}
                </span>
                <span className="text-caption text-muted-foreground">
                  {t(($) => $.permissions.selected_projects, {
                    count: projectIds.length,
                  })}
                </span>
              </div>
              <div className="space-y-1.5">
                {projectIds.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="px-1 text-micro font-medium text-muted-foreground">
                      {t(($) => $.permissions.selected_projects, {
                        count: projectIds.length,
                      })}
                    </p>
                    <DndContext
                      sensors={sensors}
                      collisionDetection={closestCenter}
                      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
                      onDragEnd={handleProjectDragEnd}
                    >
                      <SortableContext
                        items={projectIds}
                        strategy={verticalListSortingStrategy}
                      >
                        {projectIds.map((projectId) => {
                          const project = findProject(projectId);
                          if (!project) return null;
                          return (
                            <SortableProjectRow
                              key={projectId}
                              projectId={projectId}
                              project={project}
                              onToggle={() => toggleProject(projectId)}
                            />
                          );
                        })}
                      </SortableContext>
                    </DndContext>
                  </div>
                )}
                {getProjectIds()
                  .filter((projectId) => !projectIds.includes(projectId))
                  .map((projectId) => {
                    const project = findProject(projectId);
                    if (!project) return null;
                    return (
                      <label
                        key={projectId}
                        className="flex cursor-pointer items-center gap-3 rounded-lg border border-border bg-background/60 p-3 transition-colors hover:bg-accent/40"
                      >
                        <Checkbox
                          checked={false}
                          onCheckedChange={() => toggleProject(projectId)}
                          aria-label={project.name}
                        />
                        <FolderKanban
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-caption font-medium text-foreground">
                            {project.name}
                          </p>
                          <p className="truncate text-micro text-muted-foreground">
                            {project.description}
                          </p>
                        </div>
                        <span className="rounded-xs bg-muted px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
                          {project.key}
                        </span>
                      </label>
                    );
                  })}
              </div>
              <p className="flex items-start gap-1.5 pt-1 text-caption text-muted-foreground">
                <Check className="mt-0.5 size-3.5 shrink-0 text-faint-foreground" />
                <span>
                  {productBinding
                    ? t(($) => $.permissions.responsible_projects_note)
                    : t(($) => $.permissions.project_scope_note)}
                </span>
              </p>
            </div>
          )}
        </div>

        <DialogFooter className="flex-row items-center justify-between border-t border-border px-5 py-3 sm:justify-between">
          {!businessDialog && !allProjects ? (
            <span className="text-caption text-muted-foreground">
              {t(($) => $.permissions.selected_projects, { count: projectIds.length })}
            </span>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {businessDialog || allProjects ? (
              <Button size="sm" onClick={() => onOpenChange(false)}>
                {t(($) => $.common.close)}
              </Button>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                >
                  {t(($) => $.common.cancel)}
                </Button>
                <Button size="sm" onClick={() => onSaved(member, projectIds)}>
                  {t(($) => $.permissions.save_projects)}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SortableProjectRow({
  projectId,
  project,
  onToggle,
  checked = true,
  toggleDisabled = false,
}: {
  projectId: string;
  project: NonNullable<ReturnType<typeof findProject>>;
  checked?: boolean;
  onToggle?: () => void;
  toggleDisabled?: boolean;
}) {
  const { t } = useT("tickets");
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } =
    useSortable({ id: projectId });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={cn(
        "flex items-center gap-2 rounded-lg border border-brand/30 bg-brand/5 p-3",
        isDragging && "relative z-10 shadow-menu",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        className="touch-none cursor-grab rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground active:cursor-grabbing"
        aria-label={t(($) => $.permissions.drag_project)}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-4" />
      </button>
      <Checkbox
        checked={checked}
        disabled={toggleDisabled}
        onCheckedChange={() => onToggle?.()}
        aria-label={project.name}
      />
      <FolderKanban className="size-4 shrink-0 text-brand" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-caption font-medium text-foreground">
          {project.name}
        </p>
        <p className="truncate text-micro text-muted-foreground">
          {project.description}
        </p>
      </div>
      <span className="rounded-xs bg-muted px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
        {project.key}
      </span>
    </div>
  );
}
