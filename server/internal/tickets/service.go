package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

type Service struct {
	pool     *pgxpool.Pool
	store    *Store
	queries  *db.Queries
	now      func() time.Time
	issueSvc *service.IssueService
	taskSvc  *service.TaskService
	hub      *sseHub

	// In-memory streaming state for live ticket agent replies, keyed by the
	// chat task id. Ticket server instances receive in-process daemon task
	// message events, accumulate assistant text, and forward deltas over SSE.
	streamMu     sync.Mutex
	agentStreams map[string]*agentStreamState
	collectionMu sync.Mutex
	survey       *surveyFollowupService
}

func NewService(pool *pgxpool.Pool) *Service {
	svc := &Service{
		pool:         pool,
		store:        NewStore(pool),
		queries:      db.New(pool),
		now:          time.Now,
		agentStreams: map[string]*agentStreamState{},
		survey:       newSurveyFollowupService(pool, time.Now),
	}
	svc.survey.onTicketUpdated = svc.publishTicketUpdated
	return svc
}

func (s *Service) withTx(ctx context.Context, fn func(st *Store) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(s.store.With(tx)); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit transaction: %w", err)
	}
	return nil
}

// Authenticate resolves the active ticket member for an authenticated user.
func (s *Service) Authenticate(ctx context.Context, userID string) (Principal, error) {
	if strings.TrimSpace(userID) == "" {
		return Principal{}, apiErr(http.StatusUnauthorized, "unauthenticated", "authentication required")
	}
	member, err := s.store.GetMemberByUserID(ctx, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Principal{}, forbidden("ticket_member_required", "not a ticket member")
	}
	if err != nil {
		return Principal{}, fmt.Errorf("load ticket member: %w", err)
	}
	if member.Status != "active" {
		return Principal{}, forbidden("ticket_member_suspended", "ticket member is suspended")
	}
	return Principal{UserID: userID, Member: member}, nil
}

func (s *Service) matrixAllows(ctx context.Context, p Principal, perm, projectID string) (bool, error) {
	if p.Member.Role == RoleOwner {
		return true, nil
	}
	matrix, err := s.store.PermissionMatrix(ctx, projectID)
	if err != nil {
		return false, fmt.Errorf("load permission matrix: %w", err)
	}
	return matrix[p.Member.Role][perm], nil
}

func (s *Service) require(ctx context.Context, p Principal, perm, projectID string) error {
	ok, err := s.matrixAllows(ctx, p, perm, projectID)
	if err != nil {
		return err
	}
	if !ok {
		return forbidden("permission_denied", fmt.Sprintf("missing permission %s", perm))
	}
	return nil
}

func (s *Service) canViewTicket(ctx context.Context, p Principal, t Ticket) (bool, error) {
	switch RoleDataScope[p.Member.Role] {
	case "all_projects":
		return true, nil
	case "assigned_projects":
		assigned := map[string]bool{}
		for _, id := range p.Member.ProjectIDs {
			assigned[id] = true
		}
		for _, id := range t.ProjectIDs {
			if assigned[id] {
				return true, nil
			}
		}
		return false, nil
	case "own_tickets":
		return t.ReporterMemberID == p.Member.ID, nil
	case "team_tickets":
		if t.ReporterMemberID == p.Member.ID {
			return true, nil
		}
		if t.ReporterMemberID == "" {
			return false, nil
		}
		return s.store.MemberReportsToBusinessManager(ctx, t.ReporterMemberID, p.Member.ID)
	default:
		return false, nil
	}
}

func (s *Service) mustViewTicket(ctx context.Context, p Principal, t Ticket) error {
	ok, err := s.canViewTicket(ctx, p, t)
	if err != nil {
		return err
	}
	if !ok {
		return notFound("ticket_not_found", "ticket not found")
	}
	return nil
}

func (s *Service) resolveTicket(ctx context.Context, ref string) (Ticket, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return Ticket{}, notFound("ticket_not_found", "ticket not found")
	}
	if strings.HasPrefix(strings.ToUpper(ref), "TKT-") {
		t, err := s.store.GetTicketByNumber(ctx, ref)
		if errors.Is(err, pgx.ErrNoRows) {
			return Ticket{}, notFound("ticket_not_found", "ticket not found")
		}
		return t, err
	}
	if !looksLikeUUID(ref) {
		return Ticket{}, badRequest("invalid_ticket_ref", "invalid ticket reference")
	}
	t, err := s.store.GetTicketByID(ctx, ref)
	if errors.Is(err, pgx.ErrNoRows) {
		return Ticket{}, notFound("ticket_not_found", "ticket not found")
	}
	return t, err
}

func looksLikeUUID(s string) bool {
	if len(s) != 36 || s[8] != '-' || s[13] != '-' || s[18] != '-' || s[23] != '-' {
		return false
	}
	for i, c := range s {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			continue
		}
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}

// Departments.
type DepartmentInput struct {
	Name            string `json:"name"`
	ParentID        string `json:"parent_id"`
	ManagerMemberID string `json:"manager_member_id"`
	SortOrder       int    `json:"sort_order"`
	Status          string `json:"status"`
}

func (s *Service) ListDepartments(ctx context.Context, p Principal) ([]Department, error) {
	return s.store.ListDepartments(ctx)
}

func (s *Service) validateDepartmentRefs(ctx context.Context, st *Store, id, parentID, managerID string) error {
	if parentID != "" {
		if id != "" && parentID == id {
			return badRequest("invalid_parent_department", "department cannot be its own parent")
		}
		parent, err := st.GetDepartment(ctx, parentID)
		if errors.Is(err, pgx.ErrNoRows) {
			return badRequest("invalid_parent_department", "parent department not found")
		}
		if err != nil {
			return err
		}
		if parent.Status != "active" {
			return badRequest("invalid_parent_department", "parent department is archived")
		}
		if id != "" {
			has, err := st.DepartmentParentChainHas(ctx, parentID, id)
			if err != nil {
				return err
			}
			if has {
				return badRequest("department_cycle", "department tree cannot contain a cycle")
			}
		}
	}
	if managerID != "" {
		if id != "" && managerID == id {
			return badRequest("invalid_manager", "department cannot manage itself")
		}
		m, err := st.GetMemberByID(ctx, managerID)
		if errors.Is(err, pgx.ErrNoRows) {
			return badRequest("invalid_manager", "manager member not found")
		}
		if err != nil {
			return err
		}
		if m.Status != "active" {
			return badRequest("invalid_manager", "manager member is suspended")
		}
	}
	return nil
}

func (s *Service) CreateDepartment(ctx context.Context, p Principal, in DepartmentInput) (Department, error) {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return Department{}, err
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		return Department{}, badRequest("name_required", "department name is required")
	}
	var out Department
	err := s.withTx(ctx, func(st *Store) error {
		if err := s.validateDepartmentRefs(ctx, st, "", in.ParentID, in.ManagerMemberID); err != nil {
			return err
		}
		d, err := st.CreateDepartment(ctx, in.Name, in.ParentID, in.ManagerMemberID, in.SortOrder)
		if err != nil {
			return err
		}
		out = d
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "department_created", TargetType: "member", TargetID: d.ID, Payload: map[string]any{"name": d.Name}})
	})
	return out, err
}

func (s *Service) UpdateDepartment(ctx context.Context, p Principal, id string, in DepartmentInput) (Department, error) {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return Department{}, err
	}
	if !looksLikeUUID(id) {
		return Department{}, badRequest("invalid_department_id", "invalid department id")
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		return Department{}, badRequest("name_required", "department name is required")
	}
	if in.Status == "" {
		in.Status = "active"
	}
	if in.Status != "active" && in.Status != "archived" {
		return Department{}, badRequest("invalid_status", "invalid department status")
	}
	var out Department
	err := s.withTx(ctx, func(st *Store) error {
		existing, err := st.GetDepartment(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return notFound("department_not_found", "department not found")
		}
		if err != nil {
			return err
		}
		if in.Status == "archived" {
			hasChildren, err := st.DepartmentHasChildren(ctx, id)
			if err != nil {
				return err
			}
			hasMembers, err := st.DepartmentHasMembers(ctx, id)
			if err != nil {
				return err
			}
			if hasChildren || hasMembers {
				return conflict("department_in_use", "department still has child departments or members")
			}
		}
		if err := s.validateDepartmentRefs(ctx, st, id, in.ParentID, in.ManagerMemberID); err != nil {
			return err
		}
		d, err := st.UpdateDepartment(ctx, id, in.Name, in.ParentID, in.ManagerMemberID, in.SortOrder, in.Status)
		if err != nil {
			return err
		}
		out = d
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "department_updated", TargetType: "member", TargetID: id, Payload: map[string]any{"before": existing, "after": d}})
	})
	return out, err
}

func (s *Service) ArchiveDepartment(ctx context.Context, p Principal, id string) error {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return err
	}
	if !looksLikeUUID(id) {
		return badRequest("invalid_department_id", "invalid department id")
	}
	return s.withTx(ctx, func(st *Store) error {
		existing, err := st.GetDepartment(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return notFound("department_not_found", "department not found")
		}
		if err != nil {
			return err
		}
		hasChildren, err := st.DepartmentHasChildren(ctx, id)
		if err != nil {
			return err
		}
		hasMembers, err := st.DepartmentHasMembers(ctx, id)
		if err != nil {
			return err
		}
		if hasChildren || hasMembers {
			return conflict("department_in_use", "department still has child departments or members")
		}
		if _, err := st.UpdateDepartment(ctx, id, existing.Name, existing.ParentID, existing.ManagerMemberID, existing.SortOrder, "archived"); err != nil {
			return err
		}
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "department_archived", TargetType: "member", TargetID: id})
	})
}

// Members.
type MemberInput struct {
	UserID          string   `json:"user_id"`
	Email           string   `json:"email"`
	Role            string   `json:"role"`
	DepartmentID    string   `json:"department_id"`
	ManagerMemberID string   `json:"manager_member_id"`
	Status          string   `json:"status"`
	ProjectIDs      []string `json:"project_ids"`
}

type MemberPatch struct {
	Role            *string   `json:"role"`
	DepartmentID    *string   `json:"department_id"`
	ManagerMemberID *string   `json:"manager_member_id"`
	Status          *string   `json:"status"`
	ProjectIDs      *[]string `json:"project_ids"`
}

func (s *Service) ListMembers(ctx context.Context, p Principal) ([]Member, error) {
	return s.store.ListMembers(ctx)
}

func (s *Service) validateMemberRefs(ctx context.Context, st *Store, memberID, deptID, managerID string) error {
	if deptID != "" {
		d, err := st.GetDepartment(ctx, deptID)
		if errors.Is(err, pgx.ErrNoRows) {
			return badRequest("invalid_department", "department not found")
		}
		if err != nil {
			return err
		}
		if d.Status != "active" {
			return badRequest("invalid_department", "department is archived")
		}
	}
	if managerID != "" {
		if managerID == memberID {
			return badRequest("invalid_manager", "member cannot manage themselves")
		}
		m, err := st.GetMemberByID(ctx, managerID)
		if errors.Is(err, pgx.ErrNoRows) {
			return badRequest("invalid_manager", "manager member not found")
		}
		if err != nil {
			return err
		}
		if m.Status != "active" {
			return badRequest("invalid_manager", "manager member is suspended")
		}
	}
	return nil
}

func (s *Service) validateProjectIDs(ctx context.Context, st *Store, ids []string) error {
	for _, id := range ids {
		if !looksLikeUUID(id) {
			return badRequest("invalid_project_id", "invalid project id")
		}
		if _, err := st.GetMulticaProject(ctx, id); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return badRequest("project_not_found", "Multica project not found")
			}
			return err
		}
	}
	return nil
}

func (s *Service) memberCanSeeProject(p Principal, projectID string) bool {
	if p.Member.Role == RoleOwner || p.Member.Role == RoleAdmin {
		return true
	}
	for _, id := range p.Member.ProjectIDs {
		if id == projectID {
			return true
		}
	}
	return false
}

func (s *Service) projectForMember(ctx context.Context, st *Store, p Principal, projectID string) (Project, error) {
	if !looksLikeUUID(projectID) {
		return Project{}, badRequest("invalid_project_id", "invalid project id")
	}
	project, err := st.GetMulticaProject(ctx, projectID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, badRequest("project_not_found", "Multica project not found")
	}
	if err != nil {
		return Project{}, err
	}
	if !s.memberCanSeeProject(p, project.ID) {
		return Project{}, badRequest("project_not_found", "Multica project is not assigned to this member")
	}
	return project, nil
}

func (s *Service) CreateMember(ctx context.Context, p Principal, in MemberInput) (Member, error) {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return Member{}, err
	}
	in.Role = strings.TrimSpace(in.Role)
	if in.Role == "" {
		in.Role = RoleDeveloper
	}
	if !validRole(in.Role) {
		return Member{}, badRequest("invalid_role", "invalid ticket role")
	}
	var out Member
	err := s.withTx(ctx, func(st *Store) error {
		var user CoreUser
		var err error
		if strings.TrimSpace(in.UserID) != "" {
			if !looksLikeUUID(in.UserID) {
				return badRequest("invalid_user_id", "invalid user id")
			}
			user, err = st.lookupCoreUserByID(ctx, in.UserID)
		} else if strings.TrimSpace(in.Email) != "" {
			user, err = st.lookupCoreUserByEmail(ctx, in.Email)
		} else {
			return badRequest("user_required", "email or user_id is required")
		}
		if errors.Is(err, pgx.ErrNoRows) {
			return badRequest("user_not_found", "Multica user not found")
		}
		if err != nil {
			return err
		}
		if _, err := st.GetMemberByUserID(ctx, user.ID); err == nil {
			return conflict("member_exists", "user is already a ticket member")
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if err := s.validateMemberRefs(ctx, st, "", in.DepartmentID, in.ManagerMemberID); err != nil {
			return err
		}
		if err := s.validateProjectIDs(ctx, st, in.ProjectIDs); err != nil {
			return err
		}
		m, err := st.CreateMember(ctx, user.ID, in.Role, in.DepartmentID, in.ManagerMemberID)
		if err != nil {
			if isUniqueViolation(err) {
				return conflict("member_exists", "user is already a ticket member")
			}
			return err
		}
		if err := st.ReplaceMemberProjects(ctx, m.ID, p.Member.ID, in.ProjectIDs); err != nil {
			return err
		}
		m, err = st.GetMemberByID(ctx, m.ID)
		if err != nil {
			return err
		}
		out = m
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "member_created", TargetType: "member", TargetID: m.ID, Payload: map[string]any{"user_id": m.UserID, "role": m.Role}})
	})
	return out, err
}

func (s *Service) UpdateMember(ctx context.Context, p Principal, id string, in MemberPatch) (Member, error) {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return Member{}, err
	}
	if !looksLikeUUID(id) {
		return Member{}, badRequest("invalid_member_id", "invalid member id")
	}
	var out Member
	err := s.withTx(ctx, func(st *Store) error {
		existing, err := st.GetMemberByID(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return notFound("member_not_found", "member not found")
		}
		if err != nil {
			return err
		}
		role, dept, manager, status := existing.Role, existing.DepartmentID, existing.ManagerMemberID, existing.Status
		if in.Role != nil {
			if !validRole(*in.Role) {
				return badRequest("invalid_role", "invalid ticket role")
			}
			role = *in.Role
		}
		if in.DepartmentID != nil {
			dept = *in.DepartmentID
		}
		if in.ManagerMemberID != nil {
			manager = *in.ManagerMemberID
		}
		if in.Status != nil {
			if *in.Status != "active" && *in.Status != "suspended" {
				return badRequest("invalid_status", "invalid member status")
			}
			status = *in.Status
		}
		if existing.Role == RoleOwner && existing.Status == "active" && (role != RoleOwner || status != "active") {
			n, err := st.CountActiveOwners(ctx)
			if err != nil {
				return err
			}
			if n <= 1 {
				return conflict("last_owner_required", "cannot remove or demote the last active owner")
			}
		}
		if err := s.validateMemberRefs(ctx, st, id, dept, manager); err != nil {
			return err
		}
		if in.ProjectIDs != nil {
			if err := s.validateProjectIDs(ctx, st, *in.ProjectIDs); err != nil {
				return err
			}
		}
		m, err := st.UpdateMember(ctx, id, role, dept, manager, status)
		if err != nil {
			return err
		}
		if in.ProjectIDs != nil {
			if err := st.ReplaceMemberProjects(ctx, id, p.Member.ID, *in.ProjectIDs); err != nil {
				return err
			}
			m, err = st.GetMemberByID(ctx, id)
			if err != nil {
				return err
			}
		}
		out = m
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "member_updated", TargetType: "member", TargetID: id, Payload: map[string]any{"before": existing, "after": m}})
	})
	return out, err
}

func (s *Service) DeleteMember(ctx context.Context, p Principal, id string) error {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return err
	}
	if !looksLikeUUID(id) {
		return badRequest("invalid_member_id", "invalid member id")
	}
	return s.withTx(ctx, func(st *Store) error {
		existing, err := st.GetMemberByID(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return notFound("member_not_found", "member not found")
		}
		if err != nil {
			return err
		}
		if existing.Role == RoleOwner && existing.Status == "active" {
			n, err := st.CountActiveOwners(ctx)
			if err != nil {
				return err
			}
			if n <= 1 {
				return conflict("last_owner_required", "cannot delete the last active owner")
			}
		}
		if _, err := st.q.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, id); err != nil {
			return err
		}
		if err := st.DeleteMember(ctx, id); err != nil {
			return err
		}
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "member_deleted", TargetType: "member", TargetID: id, Payload: map[string]any{"email": existing.Email, "role": existing.Role}})
	})
}

// Permissions.
type PermissionUpdate struct {
	Role       string `json:"role"`
	Permission string `json:"permission"`
	Enabled    bool   `json:"enabled"`
	ProjectID  string `json:"project_id"`
}

func (s *Service) GetPermissionMatrix(ctx context.Context, p Principal, projectID string) (PermissionMatrix, error) {
	if projectID != "" && !looksLikeUUID(projectID) {
		return nil, badRequest("invalid_project_id", "invalid project id")
	}
	return s.store.PermissionMatrix(ctx, projectID)
}

func (s *Service) SetPermission(ctx context.Context, p Principal, in PermissionUpdate) (PermissionMatrix, error) {
	if err := s.require(ctx, p, PermManagePermissions, ""); err != nil {
		return nil, err
	}
	if !validRole(in.Role) || !validPermission(in.Permission) {
		return nil, badRequest("invalid_permission", "invalid role or permission")
	}
	if in.Role == RoleOwner {
		return nil, badRequest("owner_permissions_immutable", "owner permissions cannot be changed")
	}
	if in.ProjectID != "" && !looksLikeUUID(in.ProjectID) {
		return nil, badRequest("invalid_project_id", "invalid project id")
	}
	err := s.withTx(ctx, func(st *Store) error {
		if in.ProjectID != "" {
			if _, err := s.projectForMember(ctx, st, p, in.ProjectID); err != nil {
				return err
			}
			global, err := st.GetGlobalPermission(ctx, in.Role, in.Permission)
			if err != nil {
				return err
			}
			if in.Enabled == global {
				if err := st.DeleteProjectPermissionOverride(ctx, in.ProjectID, in.Role, in.Permission); err != nil {
					return err
				}
			} else if err := st.SetProjectPermissionOverride(ctx, in.ProjectID, in.Role, in.Permission, in.Enabled); err != nil {
				return err
			}
		} else if err := st.SetGlobalPermission(ctx, in.Role, in.Permission, in.Enabled); err != nil {
			return err
		}
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "permission_updated", TargetType: "permission", TargetID: in.ProjectID, Payload: in})
	})
	if err != nil {
		return nil, err
	}
	return s.store.PermissionMatrix(ctx, in.ProjectID)
}

func (s *Service) ResetPermissions(ctx context.Context, p Principal, projectID string) (PermissionMatrix, error) {
	if err := s.require(ctx, p, PermManagePermissions, ""); err != nil {
		return nil, err
	}
	if projectID != "" && !looksLikeUUID(projectID) {
		return nil, badRequest("invalid_project_id", "invalid project id")
	}
	if err := s.withTx(ctx, func(st *Store) error {
		if projectID != "" {
			if err := st.ResetProjectPermissions(ctx, projectID); err != nil {
				return err
			}
		} else if err := st.ResetGlobalPermissions(ctx); err != nil {
			return err
		}
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "permissions_reset", TargetType: "permission", TargetID: projectID})
	}); err != nil {
		return nil, err
	}
	return s.store.PermissionMatrix(ctx, projectID)
}

// Projects are read live from the Multica core project tables across all
// workspaces visible to the current ticket member. There is no ticket_project
// table anymore; project IDs used by plans, versions, tasks and permissions
// are Multica project UUIDs.

func (s *Service) ListProjects(ctx context.Context, p Principal) ([]Project, error) {
	if RoleDataScope[p.Member.Role] == "all_projects" ||
		p.Member.Role == RoleBusiness ||
		p.Member.Role == RoleBusinessLead {
		return s.store.ListMulticaProjects(ctx, false)
	}
	return s.store.ListMemberMulticaProjects(ctx, p.Member.ID)
}

// ListSystemOwners is intentionally read-only. It resolves product managers
// from ticket membership and returns the projects bound to each member.
func (s *Service) ListSystemOwners(ctx context.Context, p Principal, systemID, systemName string) ([]SystemOwner, error) {
	if err := s.require(ctx, p, PermViewAllTickets, ""); err != nil {
		return nil, err
	}
	return s.store.ListSystemOwners(ctx, systemID, systemName)
}

// Ticket operations.
type CreateTicketInput struct {
	ProjectID                 string `json:"project_id"`
	Title                     string `json:"title"`
	Description               string `json:"description"`
	Type                      string `json:"type"`
	Priority                  string `json:"priority"`
	Source                    string `json:"source"`
	BusinessImpact            string `json:"business_impact"`
	ExpectedOutcome           string `json:"expected_outcome"`
	IsCore                    bool   `json:"is_core"`
	AssigneeType              string `json:"assignee_type"`
	AssigneeMemberID          string `json:"assignee_member_id"`
	AssigneeAgentID           string `json:"assignee_agent_id"`
	AgentID                   string `json:"agent_id"`
	AssigneeExternalWorkspace string `json:"assignee_external_workspace_slug"`
	AssigneeExternalID        string `json:"assignee_external_id"`
	DueDate                   string `json:"due_date"`
	EstimatedPoints           int    `json:"estimated_points"`
	RelatedTicketID           string `json:"related_ticket_id"`
	ExpectedLaunchedAt        string `json:"expected_launched_at"`
}

type UpdateTicketInput struct {
	ProjectID                 *string `json:"project_id"`
	Title                     *string `json:"title"`
	Description               *string `json:"description"`
	Type                      *string `json:"type"`
	Priority                  *string `json:"priority"`
	Source                    *string `json:"source"`
	BusinessImpact            *string `json:"business_impact"`
	ExpectedOutcome           *string `json:"expected_outcome"`
	IsCore                    *bool   `json:"is_core"`
	AcceptanceFeedback        *string `json:"acceptance_feedback"`
	ActualLaunchedAt          *string `json:"actual_launched_at"`
	ExpectedLaunchedAt        *string `json:"expected_launched_at"`
	AssigneeType              *string `json:"assignee_type"`
	AssigneeMemberID          *string `json:"assignee_member_id"`
	AssigneeAgentID           *string `json:"assignee_agent_id"`
	AgentID                   *string `json:"agent_id"`
	AssigneeExternalWorkspace *string `json:"assignee_external_workspace_slug"`
	AssigneeExternalID        *string `json:"assignee_external_id"`
	DueDate                   *string `json:"due_date"`
	EstimatedPoints           *int    `json:"estimated_points"`
	RelatedTicketID           *string `json:"related_ticket_id"`
	Revision                  *int64  `json:"revision"`
}

type TransitionInput struct {
	To                 string `json:"to"`
	AcceptanceFeedback string `json:"acceptance_feedback"`
	ActualLaunchedAt   string `json:"actual_launched_at"`
	Reason             string `json:"reason"`
}

func (s *Service) ListTickets(ctx context.Context, p Principal, f TicketFilters) ([]Ticket, int64, error) {
	return s.store.ListTickets(ctx, p.Member, f)
}

func (s *Service) GetTicketSummary(ctx context.Context, p Principal) (TicketSummary, error) {
	return s.store.GetTicketSummary(ctx, p.Member)
}

func (s *Service) CreateTicket(ctx context.Context, p Principal, in CreateTicketInput) (Ticket, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return Ticket{}, err
	}
	in.Title = strings.TrimSpace(in.Title)
	if in.Title == "" {
		return Ticket{}, badRequest("title_required", "ticket title is required")
	}
	in.ProjectID = strings.TrimSpace(in.ProjectID)
	if in.ProjectID != "" {
		if err := s.validateProjectIDs(ctx, s.store, []string{in.ProjectID}); err != nil {
			return Ticket{}, err
		}
		if strings.TrimSpace(in.AssigneeType) == "" &&
			strings.TrimSpace(in.AssigneeMemberID) == "" &&
			strings.TrimSpace(in.AssigneeAgentID) == "" &&
			strings.TrimSpace(in.AgentID) == "" {
			owners, ownerErr := s.store.ListSystemOwners(ctx, in.ProjectID, "")
			if ownerErr != nil {
				return Ticket{}, ownerErr
			}
			if len(owners) > 0 {
				in.AssigneeType = "member"
				in.AssigneeMemberID = owners[0].ID
			}
		}
	}
	if len(in.Title) > 500 {
		return Ticket{}, badRequest("title_too_long", "ticket title is too long")
	}
	if in.Type == "" {
		in.Type = "feature"
	}
	if in.Priority == "" {
		in.Priority = "p2"
	}
	if in.Source == "" {
		in.Source = "product"
	}
	if !contains(typeValues, in.Type) || !contains(priorityValues, in.Priority) || !contains(sourceValues, in.Source) {
		return Ticket{}, badRequest("invalid_ticket_enum", "invalid ticket type, priority or source")
	}
	if !ticketTypeAllowedForSource(in.Source, in.Type) {
		return Ticket{}, badRequest("invalid_type_for_source", "ticket type is not allowed for this source")
	}
	if in.EstimatedPoints < 0 {
		return Ticket{}, badRequest("invalid_points", "estimated_points must be >= 0")
	}
	if err := validateDate(in.DueDate); err != nil {
		return Ticket{}, badRequest("invalid_due_date", err.Error())
	}
	if err := validateDate(in.ExpectedLaunchedAt); err != nil {
		return Ticket{}, badRequest("invalid_expected_launch_date", err.Error())
	}
	in.AgentID = strings.TrimSpace(in.AgentID)
	// Legacy callers sent the agent through the assignee fields. Treat it as
	// the independent ticket agent so both a human assignee and an agent can
	// coexist on the same ticket.
	if strings.TrimSpace(in.AssigneeType) == "agent" {
		if in.AgentID == "" {
			in.AgentID = strings.TrimSpace(in.AssigneeAgentID)
		}
		in.AssigneeType = "none"
		in.AssigneeMemberID = ""
		in.AssigneeAgentID = ""
		in.AssigneeExternalWorkspace = ""
		in.AssigneeExternalID = ""
	}
	if in.AssigneeType == "" {
		in.AssigneeType = "none"
	}
	if !contains(assigneeTypes, in.AssigneeType) || in.AssigneeType == "agent" {
		return Ticket{}, badRequest("invalid_assignee_type", "invalid assignee type")
	}
	switch in.AssigneeType {
	case "none":
		in.AssigneeMemberID = ""
		in.AssigneeAgentID = ""
		in.AssigneeExternalWorkspace = ""
		in.AssigneeExternalID = ""
	case "member":
		in.AssigneeAgentID = ""
		if in.AssigneeMemberID == "" || !looksLikeUUID(in.AssigneeMemberID) {
			return Ticket{}, badRequest("invalid_assignee", "member assignee is required")
		}
	}
	if in.AgentID != "" && !looksLikeUUID(in.AgentID) {
		return Ticket{}, badRequest("invalid_agent", "invalid agent id")
	}
	var out Ticket
	err := s.withTx(ctx, func(st *Store) error {
		assigneeName, err := s.resolveAssigneeName(ctx, st, in.AssigneeType, in.AssigneeMemberID, in.AssigneeAgentID, in.AssigneeExternalWorkspace, in.AssigneeExternalID)
		if err != nil {
			return err
		}
		agentName := ""
		if in.AgentID != "" {
			agentName, err = s.resolveAssigneeName(ctx, st, "agent", "", in.AgentID, "", "")
			if err != nil {
				return err
			}
		}
		if in.RelatedTicketID != "" {
			if !looksLikeUUID(in.RelatedTicketID) {
				return badRequest("invalid_related_ticket", "invalid related ticket id")
			}
			rel, err := st.GetTicketByID(ctx, in.RelatedTicketID)
			if errors.Is(err, pgx.ErrNoRows) {
				return badRequest("related_ticket_not_found", "related ticket not found")
			}
			if err != nil {
				return err
			}
			if rel.Status != TicketStatusLaunched {
				return badRequest("related_ticket_not_launched", "related ticket must be launched")
			}
		}
		number, err := st.NextTicketNumber(ctx)
		if err != nil {
			return err
		}
		w := TicketWrite{
			ProjectID: in.ProjectID,
			Title:     in.Title, Description: in.Description, Type: in.Type, Priority: in.Priority, Source: in.Source,
			BusinessImpact: in.BusinessImpact, ExpectedOutcome: in.ExpectedOutcome, IsCore: in.IsCore,
			AssigneeType: in.AssigneeType, AssigneeMemberID: in.AssigneeMemberID, AssigneeAgentID: in.AssigneeAgentID,
			AssigneeExternalWorkspaceSlug: in.AssigneeExternalWorkspace, AssigneeExternalID: in.AssigneeExternalID,
			AssigneeName: assigneeName, AgentID: in.AgentID, AgentName: agentName,
			ReporterMemberID: p.Member.ID, ReporterName: p.Member.Name,
			ReporterEmail: p.Member.Email, DueDate: in.DueDate, ExpectedLaunchedAt: in.ExpectedLaunchedAt, EstimatedPoints: in.EstimatedPoints,
			RelatedTicketID: in.RelatedTicketID, UpdatedByMemberID: p.Member.ID,
		}
		t, err := st.CreateTicket(ctx, number, w, p.Member.ID)
		if err != nil {
			return err
		}
		if err := st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "created_ticket", map[string]any{"ticket_number": t.TicketNumber, "title": t.Title}); err != nil {
			return err
		}
		if err := st.AddSubscriber(ctx, t.ID, p.Member.ID); err != nil {
			return err
		}
		t.Subscribers = []TicketSubscriber{{
			MemberID:  p.Member.ID,
			Name:      p.Member.Name,
			Email:     p.Member.Email,
			AvatarURL: p.Member.AvatarURL,
		}}
		t.IsSubscribed = true
		if t.RelatedTicketID != "" {
			if err := st.InsertTicketActivity(ctx, t.RelatedTicketID, "member", p.UserID, p.Member.ID, p.Member.Name, "online_fix_created", map[string]any{"ticket_id": t.ID, "ticket_number": t.TicketNumber}); err != nil {
				return err
			}
		}
		out = t
		return nil
	})
	if err == nil {
		s.triggerAssignedAgent(p, out, true)
	}
	return out, err
}

// triggerAssignedAgent starts the ticket discussion when a ticket is assigned
// to an agent. It is best-effort and asynchronous so ticket creation/update
// never fails because the agent runtime or chat queue is unavailable.
func (s *Service) triggerAssignedAgent(p Principal, t Ticket, changed bool) {
	if !changed || s.taskSvc == nil || t.AgentID == "" {
		return
	}
	ticketID := t.ID
	agentID := t.AgentID
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if _, err := s.PostDiscussionMessage(ctx, p, ticketID, DiscussionPostInput{
			Body:    "请查看这张工单并开始处理。",
			AgentID: agentID,
		}); err != nil {
			slog.Warn("ticket assigned-agent discussion trigger failed",
				"ticket_id", ticketID, "agent_id", agentID, "error", err)
		}
	}()
}

func (s *Service) resolveAssigneeName(ctx context.Context, st *Store, assigneeType, memberID, agentID, extWorkspace, extID string) (string, error) {
	switch assigneeType {
	case "member":
		m, err := st.GetMemberByID(ctx, memberID)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", badRequest("invalid_assignee", "assignee member not found")
		}
		if err != nil {
			return "", err
		}
		if m.Status != "active" {
			return "", badRequest("invalid_assignee", "assignee member is suspended")
		}
		return m.Name, nil
	case "agent":
		settings, err := s.loadAgentSettingsRecord(ctx)
		if err != nil {
			return "", err
		}
		if strings.TrimSpace(settings.WorkspaceID) == "" {
			return "", badRequest("agent_not_configured", "ticket agent workspace is not configured")
		}
		if len(settings.Allowlist) > 0 && !contains(settings.Allowlist, agentID) {
			return "", badRequest("invalid_assignee", "agent is not allowed for tickets")
		}
		agent, err := s.queries.GetAgent(ctx, util.MustParseUUID(agentID))
		if errors.Is(err, pgx.ErrNoRows) {
			return "", badRequest("invalid_assignee", "assignee agent not found")
		}
		if err != nil {
			return "", err
		}
		if uuidOrEmpty(agent.WorkspaceID) != settings.WorkspaceID {
			return "", badRequest("invalid_assignee", "assignee agent does not belong to the configured workspace")
		}
		if agent.ArchivedAt.Valid {
			return "", badRequest("invalid_assignee", "assignee agent is archived")
		}
		return agent.Name, nil
	case "squad":
		if strings.TrimSpace(extWorkspace) == "" {
			return "", badRequest("invalid_assignee", "external workspace is required")
		}
		return "", nil
	default:
		return "", nil
	}
}

func (s *Service) GetTicket(ctx context.Context, p Principal, ref string) (Ticket, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return Ticket{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return Ticket{}, err
	}
	s.reconcileTicketTasks(ctx, t.ID)
	tasks, err := s.store.ListTasks(ctx, t.ID)
	if err != nil {
		return Ticket{}, err
	}
	t.Tasks = tasks
	t.AvailableTransitions = availableTransitions(t.Status, t.ActualLaunchedAt, t.AcceptanceFeedback)
	subscribers, err := s.store.ListSubscribers(ctx, t.ID)
	if err != nil {
		return Ticket{}, err
	}
	t.Subscribers = subscribers
	for _, subscriber := range subscribers {
		if subscriber.MemberID == p.Member.ID {
			t.IsSubscribed = true
			break
		}
	}
	return t, nil
}

// SetSubscription toggles a ticket subscriber. With an empty memberID it
// toggles the caller; managing another member requires ManageMembers.
func (s *Service) SetSubscription(ctx context.Context, p Principal, ref, memberID string, subscribed bool) (SubscriptionState, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return SubscriptionState{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return SubscriptionState{}, err
	}
	targetID := p.Member.ID
	if memberID = strings.TrimSpace(memberID); memberID != "" && memberID != targetID {
		if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
			return SubscriptionState{}, err
		}
		target, err := s.store.GetMemberByID(ctx, memberID)
		if errors.Is(err, pgx.ErrNoRows) {
			return SubscriptionState{}, badRequest("invalid_member_id", "subscriber member not found")
		}
		if err != nil {
			return SubscriptionState{}, err
		}
		if target.Status != "active" {
			return SubscriptionState{}, badRequest("invalid_member_id", "subscriber member is suspended")
		}
		targetID = target.ID
	}
	if subscribed {
		if err := s.store.AddSubscriber(ctx, t.ID, targetID); err != nil {
			return SubscriptionState{}, err
		}
	} else {
		if err := s.store.RemoveSubscriber(ctx, t.ID, targetID); err != nil {
			return SubscriptionState{}, err
		}
	}
	subscribers, err := s.store.ListSubscribers(ctx, t.ID)
	if err != nil {
		return SubscriptionState{}, err
	}
	isSubscribed := false
	for _, subscriber := range subscribers {
		if subscriber.MemberID == p.Member.ID {
			isSubscribed = true
			break
		}
	}
	return SubscriptionState{Subscribers: subscribers, IsSubscribed: isSubscribed}, nil
}

type SubscriptionState struct {
	Subscribers  []TicketSubscriber `json:"subscribers"`
	IsSubscribed bool               `json:"is_subscribed"`
}

func availableTransitions(status, launchedAt, feedback string) []string {
	out := make([]string, 0)
	for to, rule := range ticketTransitions[status] {
		if rule.requireLaunchDate && launchedAt == "" {
			continue
		}
		if rule.requireFeedback && strings.TrimSpace(feedback) == "" {
			// A deferred transition is still possible if the caller supplies feedback.
			out = append(out, to)
			continue
		}
		out = append(out, to)
	}
	return out
}

func (s *Service) ArchiveTicket(ctx context.Context, p Principal, ref string, archived bool) (Ticket, error) {
	if err := s.require(ctx, p, PermReviewTicket, ""); err != nil {
		return Ticket{}, err
	}
	existing, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return Ticket{}, err
	}
	if err := s.mustViewTicket(ctx, p, existing); err != nil {
		return Ticket{}, err
	}
	var out Ticket
	err = s.withTx(ctx, func(st *Store) error {
		if err := st.LockTicket(ctx, existing.ID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return notFound("ticket_not_found", "ticket not found")
			}
			return err
		}
		t, err := st.SetTicketArchived(ctx, existing.ID, archived)
		if err != nil {
			return err
		}
		if err := st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "field_changed", map[string]any{
			"fields": []string{"archived_at"},
			"values": map[string]any{"archived_at": t.ArchivedAt},
		}); err != nil {
			return err
		}
		out = t
		return nil
	})
	if err != nil {
		return Ticket{}, err
	}
	s.publishTicketUpdated(out.ID, []string{"archived"})
	tasks, _ := s.store.ListTasks(ctx, out.ID)
	out.Tasks = tasks
	out.AvailableTransitions = availableTransitions(out.Status, out.ActualLaunchedAt, out.AcceptanceFeedback)
	return out, nil
}

func (s *Service) UpdateTicket(ctx context.Context, p Principal, ref string, in UpdateTicketInput) (Ticket, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return Ticket{}, err
	}
	w, existing, changed, values, err := s.prepareTicketUpdate(ctx, p, ref, in)
	if err != nil {
		return Ticket{}, err
	}
	var out Ticket
	err = s.withTx(ctx, func(st *Store) error {
		if err := st.LockTicket(ctx, existing.ID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return notFound("ticket_not_found", "ticket not found")
			}
			return err
		}
		t, err := st.UpdateTicket(ctx, existing.ID, w, existing.Revision)
		if err != nil {
			return err
		}
		if err := st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "field_changed", map[string]any{"fields": changed, "values": values, "revision": t.Revision}); err != nil {
			return err
		}
		out = t
		return nil
	})
	if err != nil {
		return Ticket{}, err
	}
	tasks, _ := s.store.ListTasks(ctx, out.ID)
	out.Tasks = tasks
	out.AvailableTransitions = availableTransitions(out.Status, out.ActualLaunchedAt, out.AcceptanceFeedback)
	if len(changed) > 0 {
		s.publishTicketUpdated(out.ID, changed)
	}
	s.triggerAssignedAgent(p, out, out.AgentID != "" && existing.AgentID != out.AgentID)
	return out, nil
}

// hasTicketReporterContentChanges reports whether the PATCH touches
// reporter-authored ticket content. Acceptance feedback, actual launch date
// and the core-flag classification are review workflow fields and are checked
// separately.
func hasTicketReporterContentChanges(in UpdateTicketInput) bool {
	return in.Title != nil || in.Description != nil || in.Type != nil ||
		in.Priority != nil || in.Source != nil || in.BusinessImpact != nil ||
		in.ExpectedOutcome != nil || in.ExpectedLaunchedAt != nil ||
		in.DueDate != nil || in.EstimatedPoints != nil ||
		in.RelatedTicketID != nil
}

// hasTicketAssignmentChanges reports whether the PATCH touches project or
// assignee fields, which reviewers may triage while a ticket is pending.
func hasTicketAssignmentChanges(in UpdateTicketInput) bool {
	return in.ProjectID != nil ||
		in.AssigneeType != nil || in.AssigneeMemberID != nil ||
		in.AssigneeAgentID != nil || in.AgentID != nil ||
		in.AssigneeExternalWorkspace != nil || in.AssigneeExternalID != nil
}

func hasTicketReviewChanges(in UpdateTicketInput) bool {
	return in.IsCore != nil || in.AcceptanceFeedback != nil ||
		in.ActualLaunchedAt != nil
}

func isTicketReporter(p Principal, t Ticket) bool {
	if strings.TrimSpace(t.ReporterMemberID) != "" {
		return t.ReporterMemberID == p.Member.ID
	}
	if email := strings.TrimSpace(t.ReporterEmail); email != "" &&
		strings.TrimSpace(p.Member.Email) != "" {
		return strings.EqualFold(email, strings.TrimSpace(p.Member.Email))
	}
	return false
}

func (s *Service) prepareTicketUpdate(ctx context.Context, p Principal, ref string, in UpdateTicketInput) (TicketWrite, Ticket, []string, map[string]any, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return TicketWrite{}, Ticket{}, nil, nil, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return TicketWrite{}, Ticket{}, nil, nil, err
	}
	// Ticket content belongs to the reporter and can only be changed while
	// the ticket is still pending acceptance. Reviewers may still set review
	// workflow fields (core flag, acceptance feedback, actual launch date).
	if hasTicketReporterContentChanges(in) {
		if !isTicketReporter(p, t) {
			return TicketWrite{}, Ticket{}, nil, nil, forbidden("ticket_edit_forbidden", "only the ticket reporter can edit ticket content")
		}
		if t.Status != TicketStatusPending {
			return TicketWrite{}, Ticket{}, nil, nil, conflict("ticket_edit_locked", "ticket content can only be edited while pending")
		}
	}
	// Project and assignee are triage fields: reviewers with review_ticket
	// (owner, admin, product) can set them while the ticket is pending.
	if hasTicketAssignmentChanges(in) {
		if t.Status != TicketStatusPending {
			return TicketWrite{}, Ticket{}, nil, nil, conflict("ticket_edit_locked", "ticket project and assignee can only be changed while pending")
		}
		if !isTicketReporter(p, t) {
			if err := s.require(ctx, p, PermReviewTicket, ""); err != nil {
				return TicketWrite{}, Ticket{}, nil, nil, err
			}
		}
	}
	if hasTicketReviewChanges(in) {
		if err := s.require(ctx, p, PermReviewTicket, ""); err != nil {
			return TicketWrite{}, Ticket{}, nil, nil, err
		}
	}
	if in.Revision != nil && *in.Revision != t.Revision {
		return TicketWrite{}, Ticket{}, nil, nil, conflict("revision_conflict", "ticket was modified by another request")
	}
	w := TicketWrite{
		ProjectID: t.ProjectID,
		Title:     t.Title, Description: t.Description, Type: t.Type, Priority: t.Priority, Source: t.Source,
		BusinessImpact: t.BusinessImpact, ExpectedOutcome: t.ExpectedOutcome, IsCore: t.IsCore,
		AcceptanceFeedback: t.AcceptanceFeedback, ActualLaunchedAt: t.ActualLaunchedAt,
		ExpectedLaunchedAt: t.ExpectedLaunchedAt,
		AssigneeType:       t.AssigneeType, AssigneeMemberID: t.AssigneeMemberID, AssigneeAgentID: "",
		AssigneeExternalWorkspaceSlug: t.AssigneeExternalWorkspaceSlug, AssigneeExternalID: t.AssigneeExternalID,
		AssigneeName: t.AssigneeName, AgentID: t.AgentID, AgentName: t.AgentName,
		ReporterMemberID: t.ReporterMemberID, ReporterName: t.ReporterName,
		ReporterEmail: t.ReporterEmail, DueDate: t.DueDate, EstimatedPoints: t.EstimatedPoints,
		RelatedTicketID: t.RelatedTicketID, UpdatedByMemberID: p.Member.ID,
	}
	changed := []string{}
	values := map[string]any{}
	set := func(name string, dst *string, src *string) {
		if src != nil && *src != *dst {
			*dst = *src
			changed = append(changed, name)
			values[name] = *dst
		}
	}
	if in.ProjectID != nil {
		next := strings.TrimSpace(*in.ProjectID)
		if next != w.ProjectID {
			if next != "" {
				if err := s.validateProjectIDs(ctx, s.store, []string{next}); err != nil {
					return TicketWrite{}, Ticket{}, nil, nil, err
				}
			}
			w.ProjectID = next
			changed = append(changed, "project_id")
			values["project_id"] = w.ProjectID
		}
	}
	set("title", &w.Title, in.Title)
	set("description", &w.Description, in.Description)
	set("type", &w.Type, in.Type)
	set("priority", &w.Priority, in.Priority)
	set("source", &w.Source, in.Source)
	set("business_impact", &w.BusinessImpact, in.BusinessImpact)
	set("expected_outcome", &w.ExpectedOutcome, in.ExpectedOutcome)
	set("acceptance_feedback", &w.AcceptanceFeedback, in.AcceptanceFeedback)
	set("actual_launched_at", &w.ActualLaunchedAt, in.ActualLaunchedAt)
	set("expected_launched_at", &w.ExpectedLaunchedAt, in.ExpectedLaunchedAt)
	if in.IsCore != nil && *in.IsCore != w.IsCore {
		w.IsCore = *in.IsCore
		changed = append(changed, "is_core")
		values["is_core"] = w.IsCore
	}
	set("due_date", &w.DueDate, in.DueDate)
	if in.EstimatedPoints != nil && *in.EstimatedPoints != w.EstimatedPoints {
		w.EstimatedPoints = *in.EstimatedPoints
		changed = append(changed, "estimated_points")
		values["estimated_points"] = w.EstimatedPoints
	}
	if in.RelatedTicketID != nil && *in.RelatedTicketID != w.RelatedTicketID {
		if *in.RelatedTicketID == t.ID {
			return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_related_ticket", "ticket cannot relate to itself")
		}
		if *in.RelatedTicketID != "" {
			rel, err := s.store.GetTicketByID(ctx, *in.RelatedTicketID)
			if errors.Is(err, pgx.ErrNoRows) || (err == nil && rel.Status != TicketStatusLaunched) {
				return TicketWrite{}, Ticket{}, nil, nil, badRequest("related_ticket_not_launched", "related ticket must exist and be launched")
			}
			if err != nil {
				return TicketWrite{}, Ticket{}, nil, nil, err
			}
		}
		w.RelatedTicketID = *in.RelatedTicketID
		changed = append(changed, "related_ticket_id")
		values["related_ticket_id"] = w.RelatedTicketID
	}
	assigneeChanged := false
	agentChanged := false
	if in.AssigneeType != nil && strings.TrimSpace(*in.AssigneeType) == "agent" {
		// Legacy caller assigning an agent through the assignee fields.
		w.AssigneeType = "none"
		w.AssigneeMemberID = ""
		w.AssigneeAgentID = ""
		w.AssigneeExternalWorkspaceSlug = ""
		w.AssigneeExternalID = ""
		w.AssigneeName = ""
		changed = append(changed, "assignee_type")
		values["assignee_type"] = "none"
		assigneeChanged = true
		if in.AssigneeAgentID != nil {
			next := strings.TrimSpace(*in.AssigneeAgentID)
			if next != w.AgentID {
				w.AgentID = next
				agentChanged = true
				changed = append(changed, "agent")
				values["agent"] = w.AgentID
			}
		}
	} else {
		if in.AssigneeType != nil {
			w.AssigneeType = *in.AssigneeType
			changed = append(changed, "assignee_type")
			values["assignee_type"] = w.AssigneeType
			assigneeChanged = true
		}
		if in.AssigneeMemberID != nil {
			w.AssigneeMemberID = *in.AssigneeMemberID
			changed = append(changed, "assignee_member_id")
			values["assignee_member_id"] = w.AssigneeMemberID
			assigneeChanged = true
		}
		if in.AssigneeExternalWorkspace != nil {
			w.AssigneeExternalWorkspaceSlug = *in.AssigneeExternalWorkspace
			changed = append(changed, "assignee_external_workspace_slug")
			values["assignee_external_workspace_slug"] = w.AssigneeExternalWorkspaceSlug
			assigneeChanged = true
		}
		if in.AssigneeExternalID != nil {
			w.AssigneeExternalID = *in.AssigneeExternalID
			changed = append(changed, "assignee_external_id")
			values["assignee_external_id"] = w.AssigneeExternalID
			assigneeChanged = true
		}
	}
	if in.AgentID != nil {
		next := strings.TrimSpace(*in.AgentID)
		if next != w.AgentID {
			w.AgentID = next
			agentChanged = true
			changed = append(changed, "agent")
			values["agent"] = w.AgentID
		}
	}
	w.AssigneeAgentID = ""
	if !contains(assigneeTypes, w.AssigneeType) || w.AssigneeType == "agent" || !contains(typeValues, w.Type) || !contains(priorityValues, w.Priority) || !contains(sourceValues, w.Source) {
		return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_ticket_enum", "invalid ticket enum value")
	}
	switch w.AssigneeType {
	case "none":
		w.AssigneeMemberID = ""
		w.AssigneeExternalWorkspaceSlug = ""
		w.AssigneeExternalID = ""
		w.AssigneeName = ""
	case "member":
		if w.AssigneeMemberID == "" || !looksLikeUUID(w.AssigneeMemberID) {
			return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_assignee", "member assignee is required")
		}
	}
	if w.AgentID != "" && !looksLikeUUID(w.AgentID) {
		return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_agent", "invalid agent id")
	}
	if (in.Type != nil || in.Source != nil) && !ticketTypeAllowedForSource(w.Source, w.Type) {
		return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_type_for_source", "ticket type is not allowed for this source")
	}
	if strings.TrimSpace(w.Title) == "" || w.EstimatedPoints < 0 {
		return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_ticket", "invalid ticket fields")
	}
	if err := validateDate(w.DueDate); err != nil {
		return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_due_date", err.Error())
	}
	if err := validateDate(w.ExpectedLaunchedAt); err != nil {
		return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_expected_launch_date", err.Error())
	}
	if err := validateDate(w.ActualLaunchedAt); err != nil {
		return TicketWrite{}, Ticket{}, nil, nil, badRequest("invalid_launch_date", err.Error())
	}
	if w.AssigneeType == "member" || w.AssigneeType == "squad" {
		name, err := s.resolveAssigneeName(ctx, s.store, w.AssigneeType, w.AssigneeMemberID, "", w.AssigneeExternalWorkspaceSlug, w.AssigneeExternalID)
		if err != nil {
			return TicketWrite{}, Ticket{}, nil, nil, err
		}
		w.AssigneeName = name
	}
	if w.AgentID != "" {
		name, err := s.resolveAssigneeName(ctx, s.store, "agent", "", w.AgentID, "", "")
		if err != nil {
			return TicketWrite{}, Ticket{}, nil, nil, err
		}
		w.AgentName = name
	} else {
		w.AgentName = ""
	}
	if assigneeChanged {
		values["assignee"] = w.AssigneeName
	}
	if agentChanged {
		values["agent"] = w.AgentName
	}
	if t.Status == TicketStatusLaunched && w.ActualLaunchedAt == "" {
		return TicketWrite{}, Ticket{}, nil, nil, apiErr(http.StatusUnprocessableEntity, "launch_date_required", "launched ticket requires actual_launched_at")
	}
	if t.Status == TicketStatusDeferred && strings.TrimSpace(w.AcceptanceFeedback) == "" {
		return TicketWrite{}, Ticket{}, nil, nil, apiErr(http.StatusUnprocessableEntity, "feedback_required", "deferred ticket requires acceptance_feedback")
	}
	return w, t, changed, values, nil
}

func (s *Service) TransitionTicket(ctx context.Context, p Principal, ref string, in TransitionInput) (Ticket, error) {
	if err := s.require(ctx, p, PermReviewTicket, ""); err != nil {
		return Ticket{}, err
	}
	in.To = strings.TrimSpace(in.To)
	var out Ticket
	var transitionFrom string
	err := s.withTx(ctx, func(st *Store) error {
		t, err := s.resolveTicket(ctx, ref)
		if err != nil {
			return err
		}
		if err := s.mustViewTicket(ctx, p, t); err != nil {
			return err
		}
		if err := st.LockTicket(ctx, t.ID); err != nil {
			return err
		}
		t, err = st.GetTicketByID(ctx, t.ID)
		if err != nil {
			return err
		}
		transitionFrom = t.Status
		rule, ok := ticketTransitions[t.Status][in.To]
		if !ok {
			return apiErr(http.StatusUnprocessableEntity, "invalid_transition", fmt.Sprintf("cannot transition from %s to %s", t.Status, in.To))
		}
		feedback := t.AcceptanceFeedback
		reason := strings.TrimSpace(in.Reason)
		if strings.TrimSpace(in.AcceptanceFeedback) != "" {
			feedback = strings.TrimSpace(in.AcceptanceFeedback)
		} else if feedback == "" && reason != "" && in.To == TicketStatusDeferred {
			// Agents often send the explanation for a deferred
			// transition as `reason`; keep it as the acceptance feedback too
			// so it is visible and survives later reads.
			feedback = reason
		}
		if rule.requireFeedback && feedback == "" {
			return apiErr(http.StatusUnprocessableEntity, "feedback_required", "deferred transition requires acceptance_feedback")
		}
		launchedAt := t.ActualLaunchedAt
		if strings.TrimSpace(in.ActualLaunchedAt) != "" {
			if err := validateDate(in.ActualLaunchedAt); err != nil {
				return badRequest("invalid_launch_date", err.Error())
			}
			launchedAt = in.ActualLaunchedAt
		}
		if rule.requireLaunchDate && launchedAt == "" {
			return apiErr(http.StatusUnprocessableEntity, "launch_date_required", "launch transition requires actual_launched_at")
		}
		updated, err := st.TransitionTicketRow(ctx, t.ID, in.To, feedback, launchedAt, p.Member.ID)
		if err != nil {
			return err
		}
		payload := map[string]any{"from": t.Status, "to": in.To}
		if in.Reason != "" {
			payload["reason"] = in.Reason
		}
		if err := st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "status_changed", payload); err != nil {
			return err
		}
		out = updated
		return nil
	})
	if err != nil {
		return Ticket{}, err
	}
	if transitionFrom != out.Status {
		s.publishTicketUpdated(out.ID, []string{"status"})
	}
	if s.survey != nil && transitionFrom != out.Status {
		if err := s.survey.observeTransition(ctx, out.ID, transitionFrom, out.Status, out.ReporterMemberID, out.ReporterEmail, out.UpdatedAt); err != nil {
			slog.Warn("survey transition handling failed", "ticket_id", out.ID, "error", err)
		}
	}
	tasks, _ := s.store.ListTasks(ctx, out.ID)
	out.Tasks = tasks
	out.AvailableTransitions = availableTransitions(out.Status, out.ActualLaunchedAt, out.AcceptanceFeedback)
	return out, nil
}

func (s *Service) Timeline(ctx context.Context, p Principal, ref, kind string) ([]Message, []Activity, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return nil, nil, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return nil, nil, err
	}
	if _, err := s.reconcileTicketAgentRuns(ctx, t.ID); err != nil {
		slog.Warn("ticket timeline agent reconcile failed", "ticket_id", t.ID, "error", err)
	}
	var messages []Message
	var activities []Activity
	if kind != "activity" {
		messages, err = s.store.ListMessages(ctx, t.ID, 100)
		if err != nil {
			return nil, nil, err
		}
		reactionRows, err := s.store.ListMessageReactionsByTicket(ctx, t.ID, p.Member.ID)
		if err != nil {
			return nil, nil, err
		}
		for i := range messages {
			if reactions, ok := reactionRows[messages[i].ID]; ok {
				messages[i].Reactions = reactions
			} else {
				messages[i].Reactions = []MessageReaction{}
			}
		}
	}
	if kind != "comments" {
		activities, err = s.store.ListActivities(ctx, t.ID, 100)
		if err != nil {
			return nil, nil, err
		}
	}
	return messages, activities, nil
}

type MessageInput struct {
	ParentID string `json:"parent_id"`
	Body     string `json:"body"`
}

type UpdateMessageInput struct {
	Body     *string `json:"body"`
	Pinned   *bool   `json:"pinned"`
	Resolved *bool   `json:"resolved"`
}

func (s *Service) CreateMessage(ctx context.Context, p Principal, ref string, in MessageInput) (Message, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return Message{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return Message{}, err
	}
	body := strings.TrimSpace(in.Body)
	if body == "" {
		return Message{}, badRequest("body_required", "message body is required")
	}
	if in.ParentID != "" {
		if !looksLikeUUID(in.ParentID) {
			return Message{}, badRequest("invalid_parent_id", "invalid parent message id")
		}
		parent, err := s.store.GetMessage(ctx, in.ParentID)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && parent.TicketID != t.ID) {
			return Message{}, badRequest("invalid_parent_id", "parent message not found on this ticket")
		}
		if err != nil {
			return Message{}, err
		}
		if parent.ParentID != "" {
			return Message{}, badRequest("invalid_parent_id", "replies can only be one level deep")
		}
	}
	var out Message
	err = s.withTx(ctx, func(st *Store) error {
		m, err := st.CreateMessage(ctx, t.ID, in.ParentID, p.Member.ID, p.Member.Name, p.Member.Email, body)
		if err != nil {
			return err
		}
		if err := st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "comment_added", map[string]any{"message_id": m.ID}); err != nil {
			return err
		}
		if err := st.AddSubscriber(ctx, t.ID, p.Member.ID); err != nil {
			return err
		}
		out = m
		return nil
	})
	if err == nil {
		s.publishCommentUpdated(t.ID, out.ID)
		s.triggerCommentAgentMentions(ctx, t, out)
	}
	return out, err
}

func (s *Service) UpdateMessage(ctx context.Context, p Principal, id string, in UpdateMessageInput) (Message, error) {
	if !looksLikeUUID(id) {
		return Message{}, badRequest("invalid_message_id", "invalid message id")
	}
	existing, err := s.store.GetMessage(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Message{}, notFound("message_not_found", "message not found")
	}
	if err != nil {
		return Message{}, err
	}
	t, err := s.store.GetTicketByID(ctx, existing.TicketID)
	if err != nil {
		return Message{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return Message{}, err
	}
	var body *string
	if in.Body != nil {
		if existing.AuthorType == "agent" {
			return Message{}, forbidden("message_forbidden", "agent replies cannot be edited")
		}
		if existing.AuthorMemberID != p.Member.ID && p.Member.Role != RoleOwner && p.Member.Role != RoleAdmin {
			return Message{}, forbidden("message_forbidden", "only the author or an admin can edit this message")
		}
		trimmed := strings.TrimSpace(*in.Body)
		if trimmed == "" {
			return Message{}, badRequest("body_required", "message body is required")
		}
		body = &trimmed
	}
	if body == nil && in.Pinned == nil && in.Resolved == nil {
		return Message{}, badRequest("message_update_empty", "no message fields to update")
	}
	return s.store.UpdateMessage(ctx, id, MessageUpdate{Body: body, Pinned: in.Pinned, Resolved: in.Resolved})
}

// SetMessageReaction adds or removes the caller's reaction to a message and
// returns the full aggregated reaction list for that message.
func (s *Service) SetMessageReaction(ctx context.Context, p Principal, id, emoji string, reacted bool) ([]MessageReaction, error) {
	if !looksLikeUUID(id) {
		return nil, badRequest("invalid_message_id", "invalid message id")
	}
	emoji = strings.TrimSpace(emoji)
	if emoji == "" || utf8.RuneCountInString(emoji) > 32 {
		return nil, badRequest("invalid_emoji", "emoji must be 1-32 characters")
	}
	existing, err := s.store.GetMessage(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && existing.DeletedAt != "") {
		return nil, notFound("message_not_found", "message not found")
	}
	if err != nil {
		return nil, err
	}
	t, err := s.store.GetTicketByID(ctx, existing.TicketID)
	if err != nil {
		return nil, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return nil, err
	}
	if reacted {
		if err := s.store.AddMessageReaction(ctx, id, p.Member.ID, emoji); err != nil {
			return nil, err
		}
	} else {
		if err := s.store.RemoveMessageReaction(ctx, id, p.Member.ID, emoji); err != nil {
			return nil, err
		}
	}
	return s.store.ListMessageReactions(ctx, id, p.Member.ID)
}

func (s *Service) DeleteMessage(ctx context.Context, p Principal, id string) error {
	if !looksLikeUUID(id) {
		return badRequest("invalid_message_id", "invalid message id")
	}
	existing, err := s.store.GetMessage(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return notFound("message_not_found", "message not found")
	}
	if err != nil {
		return err
	}
	t, err := s.store.GetTicketByID(ctx, existing.TicketID)
	if err != nil {
		return err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return err
	}
	if existing.AuthorMemberID != p.Member.ID && p.Member.Role != RoleOwner && p.Member.Role != RoleAdmin {
		return forbidden("message_forbidden", "only the author or an admin can delete this message")
	}
	return s.store.DeleteMessage(ctx, id)
}

// Tasks and Issue Bridge.
func (s *Service) ListTasks(ctx context.Context, p Principal, ref string) ([]Task, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return nil, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return nil, err
	}
	return s.store.ListTasks(ctx, t.ID)
}

// GetTaskDetail returns one task snapshot by task id, issue id, or issue
// identifier. Visibility follows the linked ticket's view permission so a
// ticket member can open task details without joining the source Multica
// workspace.
func (s *Service) GetTaskDetail(ctx context.Context, p Principal, ref string) (TaskDetail, error) {
	task, err := s.store.GetTaskByRef(ctx, ref)
	if errors.Is(err, pgx.ErrNoRows) {
		return TaskDetail{}, notFound("task_not_found", "task not found")
	}
	if err != nil {
		return TaskDetail{}, err
	}
	t, err := s.store.GetTicketByID(ctx, task.TicketID)
	if errors.Is(err, pgx.ErrNoRows) {
		return TaskDetail{}, notFound("task_not_found", "task not found")
	}
	if err != nil {
		return TaskDetail{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return TaskDetail{}, err
	}
	s.reconcileTicketTasks(ctx, task.TicketID)
	if refreshed, refreshErr := s.store.GetTaskByRef(ctx, task.ID); refreshErr == nil {
		task = refreshed
	}
	projectName := ""
	if task.TicketProjectID != "" {
		if project, projectErr := s.store.GetMulticaProject(ctx, task.TicketProjectID); projectErr == nil {
			projectName = project.Name
		}
	}
	return TaskDetail{
		Task:         task,
		TicketNumber: t.TicketNumber,
		TicketTitle:  t.Title,
		TicketStatus: t.Status,
		ProjectName:  projectName,
	}, nil
}

type AddTasksInput struct {
	ProjectID string   `json:"project_id"`
	IssueIDs  []string `json:"issue_ids"`
}

func (s *Service) AddTasksFromIssues(ctx context.Context, p Principal, ref string, in AddTasksInput) ([]Task, error) {
	if !looksLikeUUID(in.ProjectID) {
		return nil, badRequest("invalid_project_id", "invalid project id")
	}
	if len(in.IssueIDs) == 0 {
		return nil, badRequest("issue_ids_required", "at least one issue id is required")
	}
	allowed := false
	for _, perm := range []string{PermSplitRequirement, PermLinkIssue} {
		ok, err := s.matrixAllows(ctx, p, perm, in.ProjectID)
		if err != nil {
			return nil, err
		}
		if ok {
			allowed = true
			break
		}
	}
	if !allowed {
		return nil, forbidden("permission_denied", "missing permission split_requirement or link_issue")
	}
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return nil, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return nil, err
	}
	project, err := s.projectForMember(ctx, s.store, p, in.ProjectID)
	if err != nil {
		return nil, err
	}
	created := make([]Task, 0, len(in.IssueIDs))
	err = s.withTx(ctx, func(st *Store) error {
		for _, issueID := range in.IssueIDs {
			if !looksLikeUUID(issueID) {
				return badRequest("invalid_issue_id", "invalid issue id")
			}
			snap, err := st.LookupIssueSnapshot(ctx, project.WorkspaceID, issueID)
			if errors.Is(err, pgx.ErrNoRows) {
				return notFound("issue_not_found", "Multica issue not found in project workspace")
			}
			if err != nil {
				return err
			}
			if snap.WorkspaceID != project.WorkspaceID {
				return badRequest("issue_workspace_mismatch", "issue does not belong to the project workspace")
			}
			if snap.ProjectID != project.ID {
				return badRequest("issue_project_mismatch", "issue does not belong to the selected Multica project")
			}
			task, err := st.CreateTask(ctx, t.ID, project.ID, p.Member.ID, snap)
			if err != nil {
				if isUniqueViolation(err) {
					return conflict("task_already_linked", "issue is already linked to a ticket task")
				}
				return err
			}
			if err := st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "task_linked", map[string]any{"task_id": task.ID, "issue_id": task.IssueID, "issue_identifier": task.IssueIdentifier, "project_id": project.ID}); err != nil {
				return err
			}
			created = append(created, task)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	for _, task := range created {
		s.publishTaskCreated(task)
	}
	return created, nil
}

func (s *Service) DeleteTask(ctx context.Context, p Principal, taskID string) (Task, error) {
	if err := s.require(ctx, p, PermSplitRequirement, ""); err != nil {
		return Task{}, err
	}
	if !looksLikeUUID(taskID) {
		return Task{}, badRequest("invalid_task_id", "invalid task id")
	}
	task, err := s.store.GetTask(ctx, taskID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Task{}, notFound("task_not_found", "task not found")
	}
	if err != nil {
		return Task{}, err
	}
	t, err := s.store.GetTicketByID(ctx, task.TicketID)
	if err != nil {
		return Task{}, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return Task{}, err
	}
	var removed Task
	err = s.withTx(ctx, func(st *Store) error {
		task, err := st.DeleteTask(ctx, taskID)
		if err != nil {
			return err
		}
		removed = task
		return st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "task_removed", map[string]any{"task_id": task.ID, "issue_id": task.IssueID, "issue_identifier": task.IssueIdentifier})
	})
	return removed, err
}

// Helper for JSON bodies in tests/handlers.
func decodeStrict(raw []byte, dest any) error {
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	return dec.Decode(dest)
}

var _ = decodeStrict
