package tickets

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// Roles and permissions are owned by the ticket module. They are deliberately
// not derived from Multica workspace member roles.
const (
	RoleOwner        = "owner"
	RoleAdmin        = "admin"
	RoleProduct      = "product"
	RoleDeveloper    = "developer"
	RoleBusinessLead = "business_lead"
	RoleBusiness     = "business"
	RoleViewer       = "viewer"

	PermViewAllTickets    = "view_all_tickets"
	PermSubmitTicket      = "submit_ticket"
	PermReviewTicket      = "review_ticket"
	PermSplitRequirement  = "split_requirement"
	PermLinkIssue         = "link_issue"
	PermManagePlan        = "manage_plan"
	PermManageVersion     = "manage_version"
	PermManageMembers     = "manage_members"
	PermManagePermissions = "manage_permissions"
	PermViewAudit         = "view_audit"
)

var PermissionRoles = []string{RoleOwner, RoleAdmin, RoleProduct, RoleDeveloper, RoleBusinessLead, RoleBusiness, RoleViewer}

var PermissionIDs = []string{
	PermViewAllTickets, PermSubmitTicket, PermReviewTicket, PermSplitRequirement, PermLinkIssue,
	PermManagePlan, PermManageVersion, PermManageMembers, PermManagePermissions, PermViewAudit,
}

var RoleDataScope = map[string]string{
	RoleOwner:        "all_projects",
	RoleAdmin:        "all_projects",
	RoleProduct:      "all_projects",
	RoleDeveloper:    "assigned_projects",
	RoleBusinessLead: "team_tickets",
	RoleBusiness:     "own_tickets",
	RoleViewer:       "assigned_projects",
}

type PermissionMatrix map[string]map[string]bool

func DefaultPermissionMatrix() PermissionMatrix {
	all := func() map[string]bool {
		m := make(map[string]bool, len(PermissionIDs))
		for _, p := range PermissionIDs {
			m[p] = true
		}
		return m
	}
	none := func() map[string]bool {
		m := make(map[string]bool, len(PermissionIDs))
		for _, p := range PermissionIDs {
			m[p] = false
		}
		return m
	}
	m := PermissionMatrix{
		RoleOwner:        all(),
		RoleAdmin:        all(),
		RoleProduct:      none(),
		RoleDeveloper:    none(),
		RoleBusinessLead: none(),
		RoleBusiness:     none(),
		RoleViewer:       none(),
	}
	m[RoleAdmin][PermManagePermissions] = false
	for _, p := range []string{PermViewAllTickets, PermSubmitTicket, PermReviewTicket, PermSplitRequirement, PermLinkIssue, PermManagePlan, PermManageVersion} {
		m[RoleProduct][p] = true
	}
	for _, p := range []string{PermViewAllTickets, PermSubmitTicket, PermSplitRequirement, PermLinkIssue} {
		m[RoleDeveloper][p] = true
	}
	for _, p := range []string{PermViewAllTickets, PermSubmitTicket} {
		m[RoleBusinessLead][p] = true
		m[RoleBusiness][p] = true
	}
	m[RoleViewer][PermViewAllTickets] = true
	return m
}

func validRole(role string) bool    { return contains(PermissionRoles, role) }
func validPermission(p string) bool { return contains(PermissionIDs, p) }

func contains(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}

// Ticket lifecycle (state machine is enforced in Service, DB CHECK is second line).
const (
	TicketStatusPending    = "pending"
	TicketStatusAccepted   = "accepted"
	TicketStatusScheduled  = "scheduled"
	TicketStatusInProgress = "in_progress"
	TicketStatusLaunched   = "launched"
	TicketStatusDeferred   = "deferred"
)

type transitionRule struct {
	perm              string
	requireFeedback   bool
	requireLaunchDate bool
}

var ticketTransitions = map[string]map[string]transitionRule{
	TicketStatusPending: {
		TicketStatusAccepted: {perm: PermReviewTicket},
		TicketStatusDeferred: {perm: PermReviewTicket, requireFeedback: true},
	},
	TicketStatusAccepted: {
		TicketStatusScheduled: {perm: PermReviewTicket},
		TicketStatusDeferred:  {perm: PermReviewTicket, requireFeedback: true},
	},
	TicketStatusScheduled: {
		TicketStatusInProgress: {perm: PermReviewTicket},
		TicketStatusDeferred:   {perm: PermReviewTicket, requireFeedback: true},
	},
	TicketStatusInProgress: {
		TicketStatusLaunched: {perm: PermReviewTicket, requireLaunchDate: true},
		TicketStatusDeferred: {perm: PermReviewTicket, requireFeedback: true},
	},
	TicketStatusDeferred: {
		TicketStatusAccepted: {perm: PermReviewTicket},
	},
}

var (
	typeValues     = []string{"feature", "bug", "improvement", "tech_debt", "research", "task"}
	priorityValues = []string{"p0", "p1", "p2", "p3"}
	sourceValues   = []string{"business", "product", "developer", "customer", "system"}
	assigneeTypes  = []string{"member", "agent", "squad", "none"}
	keyRe          = regexp.MustCompile(`^[A-Z0-9]+$`)
)

// ticketTypesBySource mirrors packages/views/tickets/ticket-type-rules.ts.
var ticketTypesBySource = map[string][]string{
	"business":  {"feature", "improvement", "bug"},
	"customer":  {"feature", "improvement", "bug"},
	"product":   {"feature", "improvement", "bug", "research", "task"},
	"developer": {"bug", "tech_debt", "research", "task"},
	"system":    {"bug", "task"},
}

func ticketTypeAllowedForSource(source, ticketType string) bool {
	return contains(ticketTypesBySource[source], ticketType)
}

// APIError is the structured error returned to ticket API clients.
type APIError struct {
	Status  int
	Code    string
	Message string
}

func (e *APIError) Error() string { return e.Message }

func apiErr(status int, code, message string) *APIError {
	return &APIError{Status: status, Code: code, Message: message}
}

func badRequest(code, message string) *APIError {
	return apiErr(http.StatusBadRequest, code, message)
}
func forbidden(code, message string) *APIError {
	return apiErr(http.StatusForbidden, code, message)
}
func notFound(code, message string) *APIError {
	return apiErr(http.StatusNotFound, code, message)
}
func conflict(code, message string) *APIError {
	return apiErr(http.StatusConflict, code, message)
}

// Models are hydrated from Postgres row_to_json/JSON snapshots so nullable
// columns become zero values consistently. API responses are snake_case.

type Member struct {
	ID              string   `json:"id"`
	UserID          string   `json:"user_id"`
	Name            string   `json:"name"`
	Email           string   `json:"email"`
	AvatarURL       string   `json:"avatar_url,omitempty"`
	Role            string   `json:"role"`
	DepartmentID    string   `json:"department_id,omitempty"`
	DepartmentName  string   `json:"department_name,omitempty"`
	ManagerMemberID string   `json:"manager_member_id,omitempty"`
	Status          string   `json:"status"`
	LastActiveAt    string   `json:"last_active_at,omitempty"`
	JoinedAt        string   `json:"joined_at"`
	Revision        int64    `json:"revision"`
	ProjectIDs      []string `json:"project_ids"`
}

type Department struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	ParentID        string `json:"parent_id,omitempty"`
	ManagerMemberID string `json:"manager_member_id,omitempty"`
	SortOrder       int    `json:"sort_order"`
	Status          string `json:"status"`
	Revision        int64  `json:"revision"`
	CreatedAt       string `json:"created_at"`
	UpdatedAt       string `json:"updated_at"`
}

type Project struct {
	ID                string `json:"id"`
	Key               string `json:"key"`
	Name              string `json:"name"`
	Description       string `json:"description"`
	Status            string `json:"status"`
	OwnerMemberID     string `json:"owner_member_id"`
	OwnerName         string `json:"owner_name,omitempty"`
	WorkspaceID       string `json:"workspace_id"`
	WorkspaceSlug     string `json:"workspace_slug"`
	WorkspaceName     string `json:"workspace_name"`
	ExternalProjectID string `json:"external_project_id,omitempty"`
	Revision          int64  `json:"revision"`
	CreatedAt         string `json:"created_at"`
	UpdatedAt         string `json:"updated_at"`
	TicketCount       int64  `json:"ticket_count,omitempty"`
}

// SystemOwner is a ticket product manager together with a project bound to
// that member. The camel-case system fields are part of the MCP contract
// consumed by the requirement collector.
type SystemOwner struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	SystemID   string `json:"systemId"`
	SystemName string `json:"systemName"`
}

// TicketSurvey is a satisfaction survey delivered to a ticket member's
// in-product inbox. It stays inside the ticket module rather than the
// workspace-level inbox.
type TicketSurvey struct {
	ID           string `json:"id"`
	Token        string `json:"token"`
	Title        string `json:"title"`
	TicketID     string `json:"ticket_id"`
	TicketNumber string `json:"ticket_number"`
	TicketTitle  string `json:"ticket_title"`
	CreatedAt    string `json:"created_at"`
	Completed    bool   `json:"completed"`
	CompletedAt  string `json:"completed_at,omitempty"`
	ExpiresAt    string `json:"expires_at"`
}

// TicketSurveyRecord is one row of the survey information list, combining
// the survey's ticket context with the reporter's submitted answers.
type TicketSurveyRecord struct {
	ID            string `json:"id"`
	TicketID      string `json:"ticket_id"`
	TicketNumber  string `json:"ticket_number"`
	TicketTitle   string `json:"ticket_title"`
	ProjectID     string `json:"project_id"`
	ProjectName   string `json:"project_name"`
	OwnerName     string `json:"owner_name"`
	SubmitterName string `json:"submitter_name"`
	Status        string `json:"status"`
	CreatedAt     string `json:"created_at"`
	Completed     bool   `json:"completed"`
	CompletedAt   string `json:"completed_at,omitempty"`
	Resolution    string `json:"q04_resolution"`
	Value         string `json:"q05_value"`
	ValueDetail   string `json:"q06_value_detail"`
	Experience    int    `json:"q07_experience"`
	Optimization  string `json:"q08_optimization"`
	Suggestion    string `json:"q09_suggestion"`
}

type TicketViewPreference struct {
	Context   string         `json:"context"`
	Prefs     map[string]any `json:"prefs"`
	UpdatedAt string         `json:"updated_at,omitempty"`
}

type Ticket struct {
	ID                            string             `json:"id"`
	ProjectID                     string             `json:"project_id,omitempty"`
	TicketNumber                  string             `json:"ticket_number"`
	Title                         string             `json:"title"`
	Description                   string             `json:"description"`
	Type                          string             `json:"type"`
	Priority                      string             `json:"priority"`
	Status                        string             `json:"status"`
	Source                        string             `json:"source"`
	BusinessImpact                string             `json:"business_impact"`
	ExpectedOutcome               string             `json:"expected_outcome"`
	IsCore                        bool               `json:"is_core"`
	AcceptanceFeedback            string             `json:"acceptance_feedback"`
	ActualLaunchedAt              string             `json:"actual_launched_at,omitempty"`
	ExpectedLaunchedAt            string             `json:"expected_launched_at,omitempty"`
	AssigneeType                  string             `json:"assignee_type"`
	AssigneeMemberID              string             `json:"assignee_member_id,omitempty"`
	AssigneeAgentID               string             `json:"assignee_agent_id,omitempty"`
	AssigneeExternalWorkspaceSlug string             `json:"assignee_external_workspace_slug,omitempty"`
	AssigneeExternalID            string             `json:"assignee_external_id,omitempty"`
	AssigneeName                  string             `json:"assignee_name"`
	AgentID                       string             `json:"agent_id,omitempty"`
	AgentName                     string             `json:"agent_name,omitempty"`
	ReporterMemberID              string             `json:"reporter_member_id,omitempty"`
	ReporterName                  string             `json:"reporter_name"`
	ReporterEmail                 string             `json:"reporter_email,omitempty"`
	DueDate                       string             `json:"due_date,omitempty"`
	EstimatedPoints               int                `json:"estimated_points"`
	RelatedTicketID               string             `json:"related_ticket_id,omitempty"`
	CreatedByMemberID             string             `json:"created_by_member_id"`
	UpdatedByMemberID             string             `json:"updated_by_member_id"`
	Revision                      int64              `json:"revision"`
	CreatedAt                     string             `json:"created_at"`
	UpdatedAt                     string             `json:"updated_at"`
	ArchivedAt                    string             `json:"archived_at,omitempty"`
	ProjectIDs                    []string           `json:"project_ids"`
	AvailableTransitions          []string           `json:"available_transitions"`
	Tasks                         []Task             `json:"tasks,omitempty"`
	Subscribers                   []TicketSubscriber `json:"subscribers"`
	IsSubscribed                  bool               `json:"is_subscribed"`
}

type TicketSubscriber struct {
	MemberID  string `json:"member_id"`
	Name      string `json:"name"`
	Email     string `json:"email,omitempty"`
	AvatarURL string `json:"avatar_url,omitempty"`
}

type Task struct {
	ID                string `json:"id"`
	TicketID          string `json:"ticket_id"`
	TicketProjectID   string `json:"ticket_project_id"`
	WorkspaceID       string `json:"workspace_id"`
	WorkspaceSlug     string `json:"workspace_slug"`
	WorkspaceName     string `json:"workspace_name"`
	IssueID           string `json:"issue_id"`
	IssueIdentifier   string `json:"issue_identifier"`
	ProjectID         string `json:"project_id,omitempty"`
	Title             string `json:"title"`
	Description       string `json:"description"`
	Status            string `json:"status"`
	StatusCategory    string `json:"status_category,omitempty"`
	StatusName        string `json:"status_name"`
	Priority          string `json:"priority"`
	AssigneeType      string `json:"assignee_type,omitempty"`
	AssigneeID        string `json:"assignee_id,omitempty"`
	AssigneeName      string `json:"assignee_name"`
	DueDate           string `json:"due_date,omitempty"`
	CreatedAt         string `json:"created_at"`
	UpdatedAt         string `json:"updated_at"`
	RunStatus         string `json:"run_status,omitempty"`
	PullRequestNumber int64  `json:"pull_request_number,omitempty"`
	PullRequestState  string `json:"pull_request_state,omitempty"`
	CIStatus          string `json:"ci_status,omitempty"`
	SyncStatus        string `json:"sync_status"`
	LastSyncedAt      string `json:"last_synced_at,omitempty"`
	LinkedByMemberID  string `json:"linked_by_member_id"`
	LinkedAt          string `json:"linked_at"`
}

// TaskDetail is a ticket-scoped task snapshot used by the task detail page so
// ticket members can read tasks without needing membership in the linked
// Multica workspace.
type TaskDetail struct {
	Task
	TicketNumber string `json:"ticket_number"`
	TicketTitle  string `json:"ticket_title"`
	TicketStatus string `json:"ticket_status"`
	ProjectName  string `json:"project_name,omitempty"`
}

type Message struct {
	ID              string            `json:"id"`
	TicketID        string            `json:"ticket_id"`
	ParentID        string            `json:"parent_id,omitempty"`
	AuthorType      string            `json:"author_type"`
	AuthorMemberID  string            `json:"author_member_id,omitempty"`
	AuthorAgentID   string            `json:"author_agent_id,omitempty"`
	AuthorName      string            `json:"author_name"`
	AuthorEmail     string            `json:"author_email,omitempty"`
	AuthorAvatarURL string            `json:"author_avatar_url,omitempty"`
	Body            string            `json:"body"`
	Pinned          bool              `json:"pinned"`
	Resolved        bool              `json:"resolved"`
	Status          string            `json:"status,omitempty"`
	Error           string            `json:"error,omitempty"`
	Reactions       []MessageReaction `json:"reactions"`
	EditedAt        string            `json:"edited_at,omitempty"`
	DeletedAt       string            `json:"deleted_at,omitempty"`
	CreatedAt       string            `json:"created_at"`
	UpdatedAt       string            `json:"updated_at"`
}

type MessageReaction struct {
	Emoji   string `json:"emoji"`
	Count   int    `json:"count"`
	Reacted bool   `json:"reacted"`
}

type Activity struct {
	ID            string          `json:"id"`
	TicketID      string          `json:"ticket_id"`
	ActorType     string          `json:"actor_type"`
	ActorUserID   string          `json:"actor_user_id,omitempty"`
	ActorMemberID string          `json:"actor_member_id,omitempty"`
	ActorName     string          `json:"actor_name"`
	Action        string          `json:"action"`
	Payload       json.RawMessage `json:"payload"`
	CreatedAt     string          `json:"created_at"`
}

type Plan struct {
	ID                string `json:"id"`
	ProjectID         string `json:"project_id"`
	Name              string `json:"name"`
	PlanType          string `json:"plan_type"`
	StartDate         string `json:"start_date"`
	EndDate           string `json:"end_date"`
	Objective         string `json:"objective"`
	Status            string `json:"status"`
	OwnerMemberID     string `json:"owner_member_id"`
	CreatedByMemberID string `json:"created_by_member_id"`
	Revision          int64  `json:"revision"`
	CreatedAt         string `json:"created_at"`
	UpdatedAt         string `json:"updated_at"`
}

type PlanItem struct {
	PlanID          string `json:"plan_id"`
	TicketID        string `json:"ticket_id"`
	Commitment      bool   `json:"commitment"`
	PriorityOrder   int    `json:"priority_order"`
	Note            string `json:"note"`
	AddedByMemberID string `json:"added_by_member_id,omitempty"`
	AddedAt         string `json:"added_at"`
	UpdatedAt       string `json:"updated_at"`
}

type Version struct {
	ID                string `json:"id"`
	ProjectID         string `json:"project_id"`
	VersionNumber     string `json:"version_number"`
	Name              string `json:"name"`
	Description       string `json:"description"`
	StartDate         string `json:"start_date"`
	TargetDate        string `json:"target_date"`
	ReleasedAt        string `json:"released_at,omitempty"`
	Status            string `json:"status"`
	OwnerMemberID     string `json:"owner_member_id"`
	ReleaseNotes      string `json:"release_notes"`
	CreatedByMemberID string `json:"created_by_member_id"`
	Revision          int64  `json:"revision"`
	CreatedAt         string `json:"created_at"`
	UpdatedAt         string `json:"updated_at"`
}

type Release struct {
	ID                 string `json:"id"`
	ProjectID          string `json:"project_id"`
	VersionID          string `json:"version_id"`
	ReleaseNumber      string `json:"release_number"`
	Environment        string `json:"environment"`
	Status             string `json:"status"`
	ReleaseNotes       string `json:"release_notes"`
	ApprovedByMemberID string `json:"approved_by_member_id,omitempty"`
	DeployedByMemberID string `json:"deployed_by_member_id,omitempty"`
	DeployedAt         string `json:"deployed_at,omitempty"`
	DeploymentURL      string `json:"deployment_url"`
	ResultSummary      string `json:"result_summary"`
	CreatedByMemberID  string `json:"created_by_member_id"`
	Revision           int64  `json:"revision"`
	CreatedAt          string `json:"created_at"`
	UpdatedAt          string `json:"updated_at"`
}

type IssueSnapshot struct {
	ID            string `json:"id"`
	WorkspaceID   string `json:"workspace_id"`
	WorkspaceSlug string `json:"workspace_slug"`
	WorkspaceName string `json:"workspace_name"`
	Identifier    string `json:"identifier"`
	ProjectID     string `json:"project_id"`
	Title         string `json:"title"`
	Description   string `json:"description"`
	Status        string `json:"status"`
	StatusCode    string `json:"status_category"`
	StatusName    string `json:"status_name"`
	Priority      string `json:"priority"`
	AssigneeType  string `json:"assignee_type"`
	AssigneeID    string `json:"assignee_id"`
	AssigneeName  string `json:"assignee_name"`
	DueDate       string `json:"due_date"`
	CreatedAt     string `json:"created_at"`
	UpdatedAt     string `json:"updated_at"`
}

type WorkspaceRef struct {
	ID   string `json:"id"`
	Slug string `json:"slug"`
	Name string `json:"name"`
}

type AuditEntry struct {
	Action     string
	TargetType string
	TargetID   string
	Payload    any
}

type Principal struct {
	UserID string
	Member Member
}

func normalizeEmail(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func nowRFC3339() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func validateDate(s string) error {
	if s == "" {
		return nil
	}
	_, err := time.Parse(time.DateOnly, s)
	if err != nil {
		return fmt.Errorf("expected YYYY-MM-DD")
	}
	return nil
}

func isUniqueViolation(err error) bool {
	var pgErr interface{ SQLState() string }
	if errors.As(err, &pgErr) {
		return pgErr.SQLState() == "23505"
	}
	return strings.Contains(strings.ToLower(err.Error()), "duplicate key")
}

type TicketAttachmentUpload struct {
	ID          string `json:"id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	SizeBytes   int64  `json:"size_bytes"`
	URL         string `json:"url"`
	DownloadURL string `json:"download_url"`
	MarkdownURL string `json:"markdown_url"`
	CreatedAt   string `json:"created_at"`
}

type TicketSummary struct {
	Total          int64            `json:"total"`
	NoProject      int64            `json:"no_project"`
	Projects       map[string]int64 `json:"projects"`
	SurveyCount    int64            `json:"survey_count"`
	AssignedCount  int64            `json:"assigned_count"`
	SubmittedCount int64            `json:"submitted_count"`
}
