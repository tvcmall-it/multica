import { api } from "@multica/core/api";

// Typed client for the self-contained ticket backend under /api/tickets/v1.
// All DTO field names stay snake_case at the network boundary; React pages map
// them into the camelCase view models in ./types.ts.

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return (await api.request(`/api/tickets/v1${path}`, init)) as T;
}

function jsonRequest<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  return request<T>(path, {
    method,
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function withQuery(path: string, query: Record<string, string | number | undefined | null>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export interface TicketViewPreferenceDTO {
  context: string;
  prefs: Record<string, unknown>;
  updated_at?: string;
}

export async function getTicketViewPreference(context: string): Promise<TicketViewPreferenceDTO> {
  try {
    return await request<TicketViewPreferenceDTO>(withQuery("/view-preferences", { context }));
  } catch {
    return { context, prefs: {} };
  }
}

export async function putTicketViewPreference(
  context: string,
  prefs: Record<string, unknown>,
): Promise<TicketViewPreferenceDTO> {
  try {
    return await jsonRequest<TicketViewPreferenceDTO>("PUT", "/view-preferences", { context, prefs });
  } catch {
    return { context, prefs };
  }
}

export interface TicketMemberDTO {
  id: string;
  user_id: string;
  name: string;
  email: string;
  avatar_url?: string;
  role: string;
  department_id?: string;
  department_name?: string;
  manager_member_id?: string;
  status: string;
  project_ids: string[];
  last_active_at?: string;
  joined_at: string;
  revision: number;
}

export interface DepartmentDTO {
  id: string;
  name: string;
  parent_id?: string;
  manager_member_id?: string;
  sort_order: number;
  status: string;
  revision: number;
}

export interface ProjectDTO {
  id: string;
  key: string;
  name: string;
  description: string;
  status: string;
  owner_member_id: string;
  owner_name?: string;
  workspace_id: string;
  workspace_slug: string;
  workspace_name: string;
  external_project_id?: string;
  ticket_count?: number;
  revision: number;
}

export interface TicketTaskDTO {
  id: string;
  ticket_id: string;
  ticket_project_id: string;
  workspace_id: string;
  workspace_slug: string;
  workspace_name: string;
  issue_id: string;
  issue_identifier: string;
  project_id?: string;
  title: string;
  description: string;
  status: string;
  status_category?: string;
  status_name: string;
  priority: string;
  assignee_type?: string;
  assignee_id?: string;
  assignee_name: string;
  due_date?: string;
  created_at: string;
  updated_at: string;
  run_status?: string;
  pull_request_number?: number;
  pull_request_state?: string;
  ci_status?: string;
  sync_status: string;
  last_synced_at?: string;
  linked_at: string;
}

export interface TicketTaskDetailDTO extends TicketTaskDTO {
  ticket_number: string;
  ticket_title: string;
  ticket_status: string;
  project_name?: string;
}

export interface DiscussionMessageDTO {
  id: string;
  ticket_id: string;
  author_type: string;
  author_member_id?: string;
  author_agent_id?: string;
  author_avatar_url?: string;
  author_name: string;
  body: string;
  status: string;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface DiscussionAgentDTO {
  id: string;
  name: string;
  description?: string;
}

export interface DiscussionStateDTO {
  items: DiscussionMessageDTO[];
  agents: DiscussionAgentDTO[];
  default_agent_id?: string;
  configured: boolean;
}

export interface CollectionSessionDTO {
  id: string;
  member_id: string;
  agent_id: string;
  workspace_id: string;
  actor_user_id: string;
  chat_session_id: string;
  status: string;
  ticket_id?: string;
  created_at: string;
  updated_at: string;
}

export interface CollectionMessageDTO {
  id: string;
  session_id: string;
  author_type: string;
  author_member_id?: string;
  author_agent_id?: string;
  author_name: string;
  author_avatar_url?: string;
  body: string;
  quick_actions?: Array<{
    label: string;
    prompt: string;
    primary?: boolean;
  }>;
  status: string;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface CollectionAgentDTO {
  id: string;
  name: string;
  description?: string;
  avatar_url?: string;
}

export interface CollectionStateDTO {
  session?: CollectionSessionDTO;
  agent?: CollectionAgentDTO;
  items: CollectionMessageDTO[];
  configured: boolean;
  error_code?: string;
  issue?: string;
}

export interface AgentSettingWorkspaceDTO {
  id: string;
  name: string;
  slug: string;
}

export interface AgentSettingMemberDTO {
  user_id: string;
  name: string;
  email: string;
}

export interface AgentSettingAgentDTO {
  id: string;
  name: string;
  description?: string;
  avatar_url?: string;
}

export interface AgentSettingsDTO {
  workspace_id: string;
  workspace_name?: string;
  allowlist: string[];
  default_agent_id?: string;
  requirement_collector_agent_id?: string;
  actor_user_id: string;
  actor_name?: string;
  actor_email?: string;
  can_manage: boolean;
  workspaces: AgentSettingWorkspaceDTO[];
  members: AgentSettingMemberDTO[];
  agents: AgentSettingAgentDTO[];
}

export interface TicketSubscriberDTO {
  member_id: string;
  name: string;
  email?: string;
  avatar_url?: string;
}

export interface TicketDTO {
  id: string;
  project_id?: string;
  ticket_number: string;
  title: string;
  description: string;
  type: string;
  priority: string;
  status: string;
  source: string;
  business_impact: string;
  expected_outcome: string;
  is_core: boolean;
  acceptance_feedback: string;
  actual_launched_at?: string;
  expected_launched_at?: string;
  assignee_type: string;
  assignee_member_id?: string;
  assignee_agent_id?: string;
  assignee_name: string;
  agent_id?: string;
  agent_name?: string;
  reporter_member_id?: string;
  reporter_name: string;
  reporter_email?: string;
  due_date?: string;
  estimated_points: number;
  related_ticket_id?: string;
  created_by_member_id: string;
  updated_by_member_id: string;
  revision: number;
  created_at: string;
  updated_at: string;
  archived_at?: string;
  project_ids: string[];
  available_transitions: string[];
  tasks?: TicketTaskDTO[];
  subscribers?: TicketSubscriberDTO[];
  is_subscribed?: boolean;
}

export interface TicketMessageReactionDTO {
  emoji: string;
  count: number;
  reacted: boolean;
}

export interface TicketMessageDTO {
  id: string;
  ticket_id: string;
  parent_id?: string;
  author_type: string;
  author_member_id?: string;
  author_agent_id?: string;
  author_name: string;
  author_avatar_url?: string;
  body: string;
  pinned: boolean;
  resolved: boolean;
  status?: string;
  error?: string;
  reactions?: TicketMessageReactionDTO[];
  created_at: string;
  updated_at: string;
}

export interface TicketActivityDTO {
  id: string;
  ticket_id: string;
  actor_type: string;
  actor_member_id?: string;
  actor_name: string;
  action: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface PlanDTO {
  id: string;
  project_id: string;
  name: string;
  plan_type: string;
  start_date: string;
  end_date: string;
  objective: string;
  status: string;
  owner_member_id: string;
  revision: number;
}

export interface VersionDTO {
  id: string;
  project_id: string;
  version_number: string;
  name: string;
  description: string;
  start_date: string;
  target_date: string;
  released_at?: string;
  status: string;
  owner_member_id: string;
  release_notes: string;
  revision: number;
}

export interface ReleaseDTO {
  id: string;
  project_id: string;
  version_id: string;
  release_number: string;
  environment: string;
  status: string;
  release_notes: string;
  approved_by_member_id?: string;
  deployed_by_member_id?: string;
  deployed_at?: string;
  deployment_url: string;
  result_summary: string;
  created_at: string;
  updated_at: string;
}

export interface TicketDashboardDTO {
  total_tickets: number;
  by_status: Record<string, number>;
  by_priority: Record<string, number>;
  overdue: number;
  active_plans: number;
  active_versions: number;
}

export interface TicketPermissionMatrixDTO {
  project_id: string;
  roles: string[];
  permissions: string[];
  matrix: Record<string, Record<string, boolean>>;
}

export interface TicketMeDTO {
  member: TicketMemberDTO;
  data_scope: string;
  permissions: Record<string, boolean>;
}

export interface CreateTicketPayload {
  project_id?: string;
  title: string;
  description?: string;
  type?: string;
  priority?: string;
  source?: string;
  business_impact?: string;
  expected_outcome?: string;
  is_core?: boolean;
  assignee_type?: string;
  assignee_member_id?: string;
  assignee_agent_id?: string;
  agent_id?: string;
  due_date?: string;
  expected_launched_at?: string;
  estimated_points?: number;
  related_ticket_id?: string;
}

export interface AddTaskFromNewIssuePayload {
  project_id: string;
  title: string;
  description?: string;
  priority?: string;
  assignee_type?: string;
  assignee_id?: string;
  due_date?: string;
}

function listItems<T>(path: string, query: Record<string, string | number | undefined | null> = {}): Promise<T[]> {
  return request<{ items: T[] }>(withQuery(path, query)).then((r) => r.items ?? []);
}

export interface TicketSummaryDTO {
  total: number;
  no_project: number;
  projects?: Record<string, number>;
  survey_count?: number;
  assigned_count?: number;
  submitted_count?: number;
}

export interface TicketSurveyDTO {
  id: string;
  token: string;
  title: string;
  ticket_id: string;
  ticket_number: string;
  ticket_title: string;
  created_at: string;
  completed: boolean;
  completed_at?: string;
  expires_at?: string;
}

export type TicketSurveyStatus = "collecting" | "collected" | "archived";

export interface TicketSurveyRecordDTO {
  id: string;
  ticket_id: string;
  ticket_number: string;
  ticket_title: string;
  project_id?: string;
  project_name?: string;
  owner_name: string;
  submitter_name?: string;
  status?: TicketSurveyStatus;
  created_at: string;
  completed: boolean;
  completed_at?: string;
  q04_resolution: string;
  q05_value: string;
  q06_value_detail: string;
  q07_experience: number;
  q08_optimization: string;
  q09_suggestion: string;
}

export interface TicketAttachmentUploadDTO {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  url: string;
  download_url?: string;
  markdown_url?: string;
  created_at?: string;
}

/**
 * Updates a linked Multica issue's status from the ticket task board. The
 * ticket task snapshot is refreshed by the backend issue:updated listener.
 */
export async function updateTicketTaskStatus(
  issueId: string,
  workspaceId: string,
  status: string,
): Promise<void> {
  await api.request(`/api/issues/${encodeURIComponent(issueId)}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-Workspace-ID": workspaceId,
      "X-Workspace-Slug": "",
    },
    body: JSON.stringify({ status }),
  });
}

export const ticketApi = {
  me: () => request<TicketMeDTO>("/me"),

  getTicketSummary: () => request<TicketSummaryDTO>("/tickets/summary"),

  listSurveys: () => listItems<TicketSurveyDTO>("/surveys"),
  listSurveyRecords: () => listItems<TicketSurveyRecordDTO>("/survey-records"),
  archiveSurveyRecord: (id: string) =>
    jsonRequest<{ status: string }>(
      "POST",
      `/survey-records/${encodeURIComponent(id)}/archive`,
      {},
    ),

  uploadAttachment: (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    return request<TicketAttachmentUploadDTO>("/attachments", {
      method: "POST",
      body: formData,
    });
  },

  listDepartments: () => listItems<DepartmentDTO>("/departments"),
  createDepartment: (body: Partial<DepartmentDTO>) => jsonRequest<DepartmentDTO>("POST", "/departments", body),
  updateDepartment: (id: string, body: Partial<DepartmentDTO>) => jsonRequest<DepartmentDTO>("PATCH", `/departments/${encodeURIComponent(id)}`, body),
  deleteDepartment: (id: string) => request<void>(`/departments/${encodeURIComponent(id)}`, { method: "DELETE" }),

  listMembers: () => listItems<TicketMemberDTO>("/members"),
  createMember: (body: { email?: string; user_id?: string; role: string; department_id?: string; manager_member_id?: string; project_ids?: string[] }) =>
    jsonRequest<TicketMemberDTO>("POST", "/members", body),
  updateMember: (id: string, body: Record<string, unknown>) =>
    jsonRequest<TicketMemberDTO>("PATCH", `/members/${encodeURIComponent(id)}`, body),
  deleteMember: (id: string) => request<void>(`/members/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getPermissions: (projectId?: string) => request<TicketPermissionMatrixDTO>(withQuery("/permissions/matrix", { project_id: projectId })),
  setPermissions: (body: { project_id?: string; role?: string; permission?: string; enabled?: boolean; updates?: Array<Record<string, unknown>> }) =>
    jsonRequest<{ matrix: Record<string, Record<string, boolean>> }>("PUT", "/permissions/matrix", body),
  resetPermissions: (projectId?: string) =>
    jsonRequest<{ matrix: Record<string, Record<string, boolean>> }>("POST", withQuery("/permissions/reset", { project_id: projectId }), {}),

  listProjects: () => listItems<ProjectDTO>("/projects"),

  listTickets: (query: { status?: string; priority?: string; source?: string; project_id?: string; q?: string; scope?: string; archived?: "only" | "all"; sort?: string; dir?: string; limit?: number; offset?: number } = {}) =>
    request<{ items: TicketDTO[]; total: number; next_cursor: string }>(withQuery("/tickets", query)),
  createTicket: (body: CreateTicketPayload, idempotencyKey?: string) =>
    jsonRequest<TicketDTO>("POST", "/tickets", body, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined),
  getTicket: (ref: string) => request<TicketDTO>(`/tickets/${encodeURIComponent(ref)}`),
  updateTicket: (ref: string, body: Record<string, unknown>) =>
    jsonRequest<TicketDTO>("PATCH", `/tickets/${encodeURIComponent(ref)}`, body),
  transitionTicket: (ref: string, body: { to: string; acceptance_feedback?: string; actual_launched_at?: string; reason?: string }) =>
    jsonRequest<TicketDTO>("POST", `/tickets/${encodeURIComponent(ref)}/transitions`, body),
  setTicketArchived: (ref: string, archived: boolean) =>
    jsonRequest<TicketDTO>(
      "POST",
      `/tickets/${encodeURIComponent(ref)}/${archived ? "archive" : "unarchive"}`,
      {},
    ),
  getTicketSurveyRecord: (ref: string) =>
    request<{ item: TicketSurveyRecordDTO | null }>(
      `/tickets/${encodeURIComponent(ref)}/survey-record`,
    ),
  getTimeline: (ref: string, kind?: "all" | "comments" | "activity") =>
    request<{ messages: TicketMessageDTO[]; activities: TicketActivityDTO[] }>(withQuery(`/tickets/${encodeURIComponent(ref)}/timeline`, { kind })),
  getDiscussion: (ref: string) =>
    request<DiscussionStateDTO>(`/tickets/${encodeURIComponent(ref)}/discussion`),
  getTicketCollectionSession: (ref: string) =>
    request<CollectionStateDTO>(
      `/tickets/${encodeURIComponent(ref)}/collection-session`,
    ),
  postDiscussionMessage: (ref: string, body: { body: string; agent_id?: string }) =>
    jsonRequest<DiscussionStateDTO>(
      "POST",
      `/tickets/${encodeURIComponent(ref)}/discussion/messages`,
      body,
    ),
  getOrCreateCollectionSession: () =>
    jsonRequest<CollectionStateDTO>("POST", "/collection/sessions"),
  getCollectionSession: (id: string) =>
    request<CollectionStateDTO>(`/collection/sessions/${encodeURIComponent(id)}`),
  postCollectionMessage: (id: string, body: { body: string }) =>
    jsonRequest<CollectionStateDTO>(
      "POST",
      `/collection/sessions/${encodeURIComponent(id)}/messages`,
      body,
    ),
  resetCollectionSession: (id: string) =>
    jsonRequest<CollectionStateDTO>(
      "POST",
      `/collection/sessions/${encodeURIComponent(id)}/reset`,
      {},
    ),
  commitCollectionSession: (id: string, body: CreateTicketPayload) =>
    jsonRequest<TicketDTO>(
      "POST",
      `/collection/sessions/${encodeURIComponent(id)}/commit`,
      body,
    ),
  getAgentSettings: () => request<AgentSettingsDTO>("/settings/agent"),
  updateAgentSettings: (body: {
    workspace_id: string;
    allowlist: string[];
    default_agent_id?: string;
    requirement_collector_agent_id?: string;
    actor_user_id: string;
  }) => jsonRequest<AgentSettingsDTO>("PUT", "/settings/agent", body),
  getAgentSettingOptions: (workspaceId: string) =>
    request<{ members: AgentSettingMemberDTO[]; agents: AgentSettingAgentDTO[] }>(
      withQuery("/settings/agent/options", { workspace_id: workspaceId }),
    ),
  setSubscription: (ref: string, subscribed: boolean, memberId?: string) =>
    jsonRequest<{ subscribers: TicketSubscriberDTO[]; is_subscribed: boolean }>(
      "PUT",
      `/tickets/${encodeURIComponent(ref)}/subscription`,
      memberId ? { subscribed, member_id: memberId } : { subscribed },
    ),
  createMessage: (ref: string, body: { body: string; parent_id?: string }) =>
    jsonRequest<TicketMessageDTO>("POST", `/tickets/${encodeURIComponent(ref)}/messages`, body),
  updateMessage: (
    id: string,
    body: { body?: string; pinned?: boolean; resolved?: boolean },
  ) => jsonRequest<TicketMessageDTO>("PATCH", `/messages/${encodeURIComponent(id)}`, body),
  setMessageReaction: (id: string, emoji: string, reacted: boolean) =>
    jsonRequest<{ reactions: TicketMessageReactionDTO[] }>(
      "PUT",
      `/messages/${encodeURIComponent(id)}/reactions`,
      { emoji, reacted },
    ),
  deleteMessage: (id: string) => request<void>(`/messages/${encodeURIComponent(id)}`, { method: "DELETE" }),

  listTasks: (ref: string) => listItems<TicketTaskDTO>(`/tickets/${encodeURIComponent(ref)}/tasks`),
  getTask: (ref: string) => request<TicketTaskDetailDTO>(`/tasks/${encodeURIComponent(ref)}`),
  addTasksFromIssues: (ref: string, body: { project_id: string; issue_ids: string[] }) =>
    jsonRequest<{ items: TicketTaskDTO[] }>("POST", `/tickets/${encodeURIComponent(ref)}/tasks/from-issues`, body),
  addTaskFromNewIssue: (ref: string, body: AddTaskFromNewIssuePayload, idempotencyKey?: string) =>
    jsonRequest<TicketTaskDTO>("POST", `/tickets/${encodeURIComponent(ref)}/tasks/from-new-issue`, body, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined),
  deleteTask: (id: string) => jsonRequest<TicketTaskDTO>("DELETE", `/tasks/${encodeURIComponent(id)}`),

  listPlans: (query: { project_id?: string; status?: string } = {}) => listItems<PlanDTO>("/plans", query),
  createPlan: (body: Record<string, unknown>) => jsonRequest<PlanDTO>("POST", "/plans", body),
  getPlan: (id: string) => request<{ plan: PlanDTO; items: Array<Record<string, unknown>> }>(`/plans/${encodeURIComponent(id)}`),
  updatePlan: (id: string, body: Record<string, unknown>) => jsonRequest<PlanDTO>("PATCH", `/plans/${encodeURIComponent(id)}`, body),
  transitionPlan: (id: string, to: string) => jsonRequest<PlanDTO>("POST", `/plans/${encodeURIComponent(id)}/transitions`, { to }),
  upsertPlanItem: (id: string, body: Record<string, unknown>) => jsonRequest<Record<string, unknown>>("POST", `/plans/${encodeURIComponent(id)}/items`, body),
  deletePlanItem: (planId: string, ticketId: string) => request<void>(`/plans/${encodeURIComponent(planId)}/items/${encodeURIComponent(ticketId)}`, { method: "DELETE" }),

  listVersions: (query: { project_id?: string; status?: string } = {}) => listItems<VersionDTO>("/versions", query),
  createVersion: (body: Record<string, unknown>) => jsonRequest<VersionDTO>("POST", "/versions", body),
  getVersion: (id: string) => request<{ version: VersionDTO; ticket_ids: string[] }>(`/versions/${encodeURIComponent(id)}`),
  updateVersion: (id: string, body: Record<string, unknown>) => jsonRequest<VersionDTO>("PATCH", `/versions/${encodeURIComponent(id)}`, body),
  transitionVersion: (id: string, to: string) => jsonRequest<VersionDTO>("POST", `/versions/${encodeURIComponent(id)}/transitions`, { to }),
  replaceVersionTickets: (id: string, ticketIds: string[]) => jsonRequest<{ ticket_ids: string[] }>("PUT", `/versions/${encodeURIComponent(id)}/tickets`, { ticket_ids: ticketIds }),
  listReleases: (versionId: string) => listItems<ReleaseDTO>(`/versions/${encodeURIComponent(versionId)}/releases`),
  createRelease: (versionId: string, body: { release_number: string; environment: string; release_notes?: string; deployment_url?: string }) =>
    jsonRequest<ReleaseDTO>("POST", `/versions/${encodeURIComponent(versionId)}/releases`, body),
  transitionRelease: (id: string, to: string) => jsonRequest<ReleaseDTO>("POST", `/releases/${encodeURIComponent(id)}/transitions`, { to }),

  getDashboard: () => request<TicketDashboardDTO>("/dashboard"),
};

export type TicketStreamEvent =
  | { event: "ticket:updated"; data: { ticket_id: string; changed: string[]; emitted_at?: string } }
  | { event: "ticket_task:updated"; data: { ticket_id: string; task_id: string; issue_id: string; changed: string[]; activity_created: boolean; task: TicketTaskDTO } }
  | { event: "ticket_task:issue_deleted"; data: { ticket_id: string; task_id: string; issue_id: string; workspace_id: string } }
  | { event: "ticket_discussion:updated"; data: { ticket_id: string; message_id?: string; emitted_at?: string } }
  | { event: "ticket_discussion:delta"; data: { ticket_id: string; message_id: string; body: string; emitted_at?: string } }
  | { event: "ticket_collection:updated"; data: { session_id: string; message_id?: string; emitted_at?: string } }
  | { event: "ticket_collection:delta"; data: { session_id: string; message_id: string; body: string; emitted_at?: string } }
  | { event: "ticket_message:updated"; data: { ticket_id: string; message_id?: string; emitted_at?: string } }
  | { event: "ticket_message:delta"; data: { ticket_id: string; message_id: string; body: string; emitted_at?: string } };

/** Subscribe to the ticket SSE stream. Cookie session auth is used by EventSource. */
export function subscribeTicketEvents(
  handlers: {
    onEvent?: (event: TicketStreamEvent) => void;
    onConnected?: () => void;
    onError?: () => void;
  },
): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return () => {};
  // Match the API client's base URL. In dev the web app talks to the backend
  // origin directly; routing a long-lived SSE stream through the Next dev
  // proxy buffers events and leaves viewers stuck until a manual refresh.
  const baseUrl = api.getBaseUrl().replace(/\/+$/, "");
  const source = new EventSource(`${baseUrl}/api/tickets/v1/events`, { withCredentials: true });
  const onTicketUpdated = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket:updated", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames; the next refresh will catch up.
    }
  };
  const onUpdated = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket_task:updated", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames; the next poll/reconciliation will catch up.
    }
  };
  const onDeleted = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket_task:issue_deleted", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames.
    }
  };
  const onDiscussionUpdated = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket_discussion:updated", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames.
    }
  };
  const onDiscussionDelta = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket_discussion:delta", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames.
    }
  };
  const onCollectionUpdated = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket_collection:updated", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames.
    }
  };
  const onCollectionDelta = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket_collection:delta", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames.
    }
  };
  const onMessageUpdated = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket_message:updated", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames.
    }
  };
  const onMessageDelta = (e: MessageEvent) => {
    try {
      handlers.onEvent?.({ event: "ticket_message:delta", data: JSON.parse(e.data) });
    } catch {
      // Ignore malformed frames.
    }
  };
  source.addEventListener("connected", () => handlers.onConnected?.());
  source.addEventListener("ticket:updated", onTicketUpdated as EventListener);
  source.addEventListener("ticket_task:updated", onUpdated as EventListener);
  source.addEventListener("ticket_task:issue_deleted", onDeleted as EventListener);
  source.addEventListener("ticket_discussion:updated", onDiscussionUpdated as EventListener);
  source.addEventListener("ticket_discussion:delta", onDiscussionDelta as EventListener);
  source.addEventListener("ticket_collection:updated", onCollectionUpdated as EventListener);
  source.addEventListener("ticket_collection:delta", onCollectionDelta as EventListener);
  source.addEventListener("ticket_message:updated", onMessageUpdated as EventListener);
  source.addEventListener("ticket_message:delta", onMessageDelta as EventListener);
  source.onerror = () => handlers.onError?.();
  return () => source.close();
}
