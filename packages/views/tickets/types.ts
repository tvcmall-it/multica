export type TicketStatus =
  | "pending"
  | "accepted"
  | "scheduled"
  | "in_progress"
  | "launched"
  | "deferred";

export type TicketPriority = "p0" | "p1" | "p2" | "p3";

export type TicketType =
  | "feature"
  | "bug"
  | "improvement"
  | "tech_debt"
  | "research"
  | "task";

export type TicketSource = "business" | "product" | "developer" | "customer" | "system";

export type IssueStatus =
  | "todo"
  | "in_progress"
  | "in_review"
  | "done"
  | "cancelled";

export type IssueRole = "development" | "testing" | "review" | "fix" | "other";

export type IssueSyncStatus = "synced" | "pending" | "failed";

export type RunStatus = "queued" | "running" | "succeeded" | "failed";

export type PullRequestState = "open" | "merged" | "closed";

export type CiStatus = "pending" | "success" | "failure";

export type VersionStatus =
  | "planning"
  | "active"
  | "ready"
  | "released"
  | "cancelled";

export type PlanStatus = "draft" | "approved" | "active" | "completed" | "cancelled";

export type PlanType = "monthly" | "quarterly";

export type ReleaseStatus =
  | "draft"
  | "pending"
  | "deploying"
  | "succeeded"
  | "failed"
  | "rolled_back";

export type ReleaseEnvironment = "staging" | "production";

export interface Project {
  id: string;
  key: string;
  name: string;
  description: string;
  status: "active" | "paused" | "archived";
  owner: string;
  /** Multica workspace that owns this project's Issues. */
  workspaceSlug: string;
  workspaceName: string;
}

export interface TicketRun {
  status: RunStatus;
  startedAt?: string;
  completedAt?: string;
  summary?: string;
}

export interface TicketPullRequest {
  number: number;
  title: string;
  state: PullRequestState;
  ci: CiStatus;
}

export interface LinkedIssue {
  id: string;
  issueId: string;
  identifier: string;
  title: string;
  description?: string;
  /** External Multica workspace metadata — only the issue's source, not a scope binding. */
  workspaceId?: string;
  workspaceSlug: string;
  workspaceName: string;
  projectId: string;
  projectName: string;
  versionId?: string;
  versionName?: string;
  status: IssueStatus;
  priority?: TicketPriority;
  assignee: string;
  assigneeType?: "member" | "agent" | "squad";
  assigneeId?: string;
  role: IssueRole;
  isPrimary: boolean;
  syncStatus: IssueSyncStatus;
  lastSyncedAt: string;
  run?: TicketRun;
  pullRequest?: TicketPullRequest;
}

export interface TicketAttachment {
  name: string;
  size: string;
}

export interface Requirement {
  id: string;
  ticketId: string;
  priority?: TicketPriority;
  status?: IssueStatus;
  /** Each requirement belongs to one project; its linked issues must belong to the same project. */
  projectId: string;
  title: string;
  description: string;
  assignee: string;
  dueDate?: string;
  linkedIssues: LinkedIssue[];
  createdAt: string;
  updatedAt: string;
}

export interface TicketActivity {
  id: string;
  actor: string;
  action:
    | "created_ticket"
    | "submitted"
    | "triaged"
    | "accepted"
    | "rejected"
    | "mark_duplicate"
    | "planned"
    | "scheduled"
    | "issue_created"
    | "issue_linked"
    | "issue_done"
    | "status_changed"
    | "version_released"
    | "accepted_by_reporter"
    | "requirement_created"
    | "requirement_removed"
    | "online_fix_created"
    | "survey_sent"
    | "survey_submitted"
    | "comment"
    | "field_changed";
  detail?: string;
  meta?: Record<string, unknown>;
  at: string;
}

export interface TicketMessageReaction {
  emoji: string;
  count: number;
  reacted?: boolean;
}

export interface TicketMessage {
  id: string;
  author: "customer" | "support" | "agent";
  authorAgentId?: string;
  authorName: string;
  authorAvatarUrl?: string;
  body: string;
  at: string;
  parentId?: string;
  pinned?: boolean;
  resolved?: boolean;
  status?: "complete" | "pending" | "failed";
  error?: string;
  editedAt?: string;
  deletedAt?: string;
  reactions?: TicketMessageReaction[];
}

export interface TicketSubscriber {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
}

export interface TicketAgentSettingWorkspace {
  id: string;
  name: string;
  slug: string;
}

export interface TicketAgentSettingMember {
  userId: string;
  name: string;
  email: string;
}

export interface TicketAgentSettingAgent {
  id: string;
  name: string;
  description?: string;
  avatarUrl?: string;
}

export interface TicketDiscussionMessage {
  id: string;
  ticketId: string;
  authorType: "member" | "agent" | "system";
  authorMemberId?: string;
  authorAgentId?: string;
  authorAvatarUrl?: string;
  authorName: string;
  body: string;
  status: "complete" | "pending" | "failed";
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TicketDiscussionAgent {
  id: string;
  name: string;
  description?: string;
}

export interface TicketDiscussionState {
  items: TicketDiscussionMessage[];
  agents: TicketDiscussionAgent[];
  defaultAgentId?: string;
  configured: boolean;
}

export interface TicketCollectionSession {
  id: string;
  memberId: string;
  agentId: string;
  workspaceId: string;
  actorUserId: string;
  chatSessionId: string;
  status: "active" | "committed" | "cancelled";
  ticketId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TicketCollectionAgent {
  id: string;
  name: string;
  description?: string;
  avatarUrl?: string;
}

export interface TicketCollectionMessage {
  id: string;
  sessionId: string;
  authorType: "member" | "agent";
  authorMemberId?: string;
  authorAgentId?: string;
  authorName: string;
  authorAvatarUrl?: string;
  body: string;
  quickActions?: Array<{
    label: string;
    prompt: string;
    primary?: boolean;
  }>;
  status: "complete" | "pending" | "failed";
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TicketCollectionState {
  session?: TicketCollectionSession;
  agent?: TicketCollectionAgent;
  items: TicketCollectionMessage[];
  configured: boolean;
  errorCode?: string;
  issue?: string;
}

export interface TicketAgentSettings {
  workspaceId: string;
  workspaceName?: string;
  allowlist: string[];
  defaultAgentId?: string;
  requirementCollectorAgentId?: string;
  actorUserId: string;
  actorName?: string;
  actorEmail?: string;
  canManage: boolean;
  workspaces: TicketAgentSettingWorkspace[];
  members: TicketAgentSettingMember[];
  agents: TicketAgentSettingAgent[];
}

export interface Ticket {
  id: string;
  projectId?: string;
  ticketNumber: string;
  title: string;
  description: string;
  type: TicketType;
  priority: TicketPriority;
  status: TicketStatus;
  source: TicketSource;
  businessImpact: string;
  expectedOutcome: string;
  isCore: boolean;
  acceptanceFeedback: string;
  actualLaunchedAt?: string;
  expectedLaunchedAt?: string;
  assignee: string;
  assigneeType?: "member" | "agent" | "squad" | "none";
  assigneeAgentId?: string;
  assigneeMemberId?: string;
  agentId?: string;
  agentName?: string;
  reporterId?: string;
  reporterName: string;
  reporterEmail?: string;
  dueDate: string;
  estimatedPoints: number;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  planIds: string[];
  versionId?: string;
  /** Ticket this ticket was created from, e.g. an online fix ticket's source ticket. */
  relatedTicketId?: string;
  activities: TicketActivity[];
  messages: TicketMessage[];
  attachments: TicketAttachment[];
  subscribers?: TicketSubscriber[];
  subscribed?: boolean;
}

export interface PlanItem {
  planId: string;
  ticketId: string;
  priorityOrder: number;
  commitment: boolean;
  note?: string;
  addedAt: string;
}

export interface KeyResult {
  id: string;
  title: string;
  target: number;
  current: number;
  unit: string;
}

export interface ProductPlan {
  id: string;
  projectId: string;
  name: string;
  planType: PlanType;
  startDate: string;
  endDate: string;
  objective: string;
  keyResults: KeyResult[];
  status: PlanStatus;
  owner: string;
  items: PlanItem[];
}

export interface ProjectVersion {
  id: string;
  projectId: string;
  versionNumber: string;
  name: string;
  description: string;
  startDate: string;
  targetDate: string;
  releasedAt?: string;
  status: VersionStatus;
  owner: string;
  ticketIds: string[];
  releaseNotes: string;
}

export interface Release {
  id: string;
  projectId: string;
  versionId: string;
  releaseNumber: string;
  environment: ReleaseEnvironment;
  status: ReleaseStatus;
  releaseNotes: string;
  approvedBy?: string;
  deployedBy?: string;
  deployedAt?: string;
  deploymentUrl?: string;
  resultSummary?: string;
  createdAt: string;
}
