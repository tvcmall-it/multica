package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/service"
)

type Service struct {
	pool     *pgxpool.Pool
	store    *Store
	now      func() time.Time
	issueSvc *service.IssueService
	hub      *sseHub
}

func NewService(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool, store: NewStore(pool), now: time.Now}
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
		if _, err := st.GetProject(ctx, id); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return badRequest("project_not_found", "project not found")
			}
			return err
		}
	}
	return nil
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
			if _, err := st.GetProject(ctx, in.ProjectID); err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return notFound("project_not_found", "project not found")
				}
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

// Projects.
type ProjectInput struct {
	Key               string `json:"key"`
	Name              string `json:"name"`
	Description       string `json:"description"`
	Status            string `json:"status"`
	OwnerMemberID     string `json:"owner_member_id"`
	WorkspaceSlug     string `json:"workspace_slug"`
	ExternalProjectID string `json:"external_project_id"`
}

type ProjectPatch struct {
	Key               *string `json:"key"`
	Name              *string `json:"name"`
	Description       *string `json:"description"`
	Status            *string `json:"status"`
	OwnerMemberID     *string `json:"owner_member_id"`
	WorkspaceSlug     *string `json:"workspace_slug"`
	ExternalProjectID *string `json:"external_project_id"`
}

func (s *Service) ListProjects(ctx context.Context, p Principal) ([]Project, error) {
	return s.store.ListProjects(ctx, p.Member)
}

func (s *Service) resolveProjectWorkspace(ctx context.Context, st *Store, slug, externalProjectID string) (WorkspaceRef, error) {
	slug = strings.TrimSpace(slug)
	if slug == "" {
		return WorkspaceRef{}, badRequest("workspace_slug_required", "workspace_slug is required")
	}
	ws, err := st.LookupWorkspaceBySlug(ctx, slug)
	if errors.Is(err, pgx.ErrNoRows) {
		return WorkspaceRef{}, badRequest("workspace_not_found", "Multica workspace not found")
	}
	if err != nil {
		return WorkspaceRef{}, err
	}
	if externalProjectID != "" {
		if !looksLikeUUID(externalProjectID) {
			return WorkspaceRef{}, badRequest("invalid_external_project_id", "invalid external project id")
		}
		if err := st.LookupCoreProject(ctx, ws.ID, externalProjectID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return WorkspaceRef{}, badRequest("external_project_not_found", "Multica project not found in workspace")
			}
			return WorkspaceRef{}, err
		}
	}
	return ws, nil
}

func (s *Service) CreateProject(ctx context.Context, p Principal, in ProjectInput) (Project, error) {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return Project{}, err
	}
	in.Key = strings.ToUpper(strings.TrimSpace(in.Key))
	in.Name = strings.TrimSpace(in.Name)
	if !keyRe.MatchString(in.Key) {
		return Project{}, badRequest("invalid_project_key", "project key must be uppercase letters or digits")
	}
	if in.Name == "" {
		return Project{}, badRequest("name_required", "project name is required")
	}
	if in.Status == "" {
		in.Status = "active"
	}
	if in.Status != "active" && in.Status != "paused" && in.Status != "archived" {
		return Project{}, badRequest("invalid_status", "invalid project status")
	}
	if in.OwnerMemberID == "" {
		in.OwnerMemberID = p.Member.ID
	}
	var out Project
	err := s.withTx(ctx, func(st *Store) error {
		ws, err := s.resolveProjectWorkspace(ctx, st, in.WorkspaceSlug, in.ExternalProjectID)
		if err != nil {
			return err
		}
		owner, err := st.GetMemberByID(ctx, in.OwnerMemberID)
		if errors.Is(err, pgx.ErrNoRows) {
			return badRequest("invalid_owner", "owner member not found")
		}
		if err != nil {
			return err
		}
		if owner.Status != "active" {
			return badRequest("invalid_owner", "owner member is suspended")
		}
		proj, err := st.CreateProject(ctx, in.Key, in.Name, in.Description, in.Status, in.OwnerMemberID, ws.ID, ws.Slug, ws.Name, in.ExternalProjectID)
		if err != nil {
			if isUniqueViolation(err) {
				return conflict("project_key_exists", "project key already exists")
			}
			return err
		}
		out = proj
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "project_created", TargetType: "project", TargetID: proj.ID, Payload: map[string]any{"key": proj.Key}})
	})
	return out, err
}

func (s *Service) UpdateProject(ctx context.Context, p Principal, id string, in ProjectPatch) (Project, error) {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return Project{}, err
	}
	if !looksLikeUUID(id) {
		return Project{}, badRequest("invalid_project_id", "invalid project id")
	}
	var out Project
	err := s.withTx(ctx, func(st *Store) error {
		existing, err := st.GetProject(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return notFound("project_not_found", "project not found")
		}
		if err != nil {
			return err
		}
		key, name, desc, status, owner, slug, ext := existing.Key, existing.Name, existing.Description, existing.Status, existing.OwnerMemberID, existing.WorkspaceSlug, existing.ExternalProjectID
		if in.Key != nil {
			key = strings.ToUpper(strings.TrimSpace(*in.Key))
		}
		if in.Name != nil {
			name = strings.TrimSpace(*in.Name)
		}
		if in.Description != nil {
			desc = *in.Description
		}
		if in.Status != nil {
			status = *in.Status
		}
		if in.OwnerMemberID != nil {
			owner = *in.OwnerMemberID
		}
		if in.WorkspaceSlug != nil {
			slug = strings.TrimSpace(*in.WorkspaceSlug)
		}
		if in.ExternalProjectID != nil {
			ext = *in.ExternalProjectID
		}
		if !keyRe.MatchString(key) || name == "" {
			return badRequest("invalid_project", "invalid project key or name")
		}
		if status != "active" && status != "paused" && status != "archived" {
			return badRequest("invalid_status", "invalid project status")
		}
		ws, err := s.resolveProjectWorkspace(ctx, st, slug, ext)
		if err != nil {
			return err
		}
		ownerMember, err := st.GetMemberByID(ctx, owner)
		if errors.Is(err, pgx.ErrNoRows) {
			return badRequest("invalid_owner", "owner member not found")
		}
		if err != nil {
			return err
		}
		if ownerMember.Status != "active" {
			return badRequest("invalid_owner", "owner member is suspended")
		}
		proj, err := st.UpdateProject(ctx, id, key, name, desc, status, owner, ws.ID, ws.Slug, ws.Name, ext)
		if err != nil {
			if isUniqueViolation(err) {
				return conflict("project_key_exists", "project key already exists")
			}
			return err
		}
		out = proj
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "project_updated", TargetType: "project", TargetID: id, Payload: map[string]any{"before": existing, "after": proj}})
	})
	return out, err
}

// Ticket operations.
type CreateTicketInput struct {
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
	AssigneeExternalWorkspace string `json:"assignee_external_workspace_slug"`
	AssigneeExternalID        string `json:"assignee_external_id"`
	DueDate                   string `json:"due_date"`
	EstimatedPoints           int    `json:"estimated_points"`
	RelatedTicketID           string `json:"related_ticket_id"`
}

type UpdateTicketInput struct {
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
	AssigneeType              *string `json:"assignee_type"`
	AssigneeMemberID          *string `json:"assignee_member_id"`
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

func (s *Service) CreateTicket(ctx context.Context, p Principal, in CreateTicketInput) (Ticket, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return Ticket{}, err
	}
	in.Title = strings.TrimSpace(in.Title)
	if in.Title == "" {
		return Ticket{}, badRequest("title_required", "ticket title is required")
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
	if in.EstimatedPoints < 0 {
		return Ticket{}, badRequest("invalid_points", "estimated_points must be >= 0")
	}
	if err := validateDate(in.DueDate); err != nil {
		return Ticket{}, badRequest("invalid_due_date", err.Error())
	}
	if in.AssigneeType == "" {
		in.AssigneeType = "none"
	}
	if !contains(assigneeTypes, in.AssigneeType) {
		return Ticket{}, badRequest("invalid_assignee_type", "invalid assignee type")
	}
	if in.AssigneeType == "none" {
		in.AssigneeMemberID = ""
	} else if in.AssigneeType == "member" {
		if in.AssigneeMemberID == "" || !looksLikeUUID(in.AssigneeMemberID) {
			return Ticket{}, badRequest("invalid_assignee", "member assignee is required")
		}
	}
	var out Ticket
	err := s.withTx(ctx, func(st *Store) error {
		assigneeName, err := s.resolveAssigneeName(ctx, st, in.AssigneeType, in.AssigneeMemberID, in.AssigneeExternalWorkspace, in.AssigneeExternalID)
		if err != nil {
			return err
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
			Title: in.Title, Description: in.Description, Type: in.Type, Priority: in.Priority, Source: in.Source,
			BusinessImpact: in.BusinessImpact, ExpectedOutcome: in.ExpectedOutcome, IsCore: in.IsCore,
			AssigneeType: in.AssigneeType, AssigneeMemberID: in.AssigneeMemberID,
			AssigneeExternalWorkspaceSlug: in.AssigneeExternalWorkspace, AssigneeExternalID: in.AssigneeExternalID,
			AssigneeName: assigneeName, ReporterMemberID: p.Member.ID, ReporterName: p.Member.Name,
			ReporterEmail: p.Member.Email, DueDate: in.DueDate, EstimatedPoints: in.EstimatedPoints,
			RelatedTicketID: in.RelatedTicketID, UpdatedByMemberID: p.Member.ID,
		}
		t, err := st.CreateTicket(ctx, number, w, p.Member.ID)
		if err != nil {
			return err
		}
		if err := st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "created_ticket", map[string]any{"ticket_number": t.TicketNumber, "title": t.Title}); err != nil {
			return err
		}
		if t.RelatedTicketID != "" {
			if err := st.InsertTicketActivity(ctx, t.RelatedTicketID, "member", p.UserID, p.Member.ID, p.Member.Name, "online_fix_created", map[string]any{"ticket_id": t.ID, "ticket_number": t.TicketNumber}); err != nil {
				return err
			}
		}
		out = t
		return nil
	})
	return out, err
}

func (s *Service) resolveAssigneeName(ctx context.Context, st *Store, assigneeType, memberID, extWorkspace, extID string) (string, error) {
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
	case "agent", "squad":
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
	return t, nil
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

func (s *Service) UpdateTicket(ctx context.Context, p Principal, ref string, in UpdateTicketInput) (Ticket, error) {
	if err := s.require(ctx, p, PermSubmitTicket, ""); err != nil {
		return Ticket{}, err
	}
	w, existing, changed, err := s.prepareTicketUpdate(ctx, p, ref, in)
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
		if err := st.InsertTicketActivity(ctx, t.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "field_changed", map[string]any{"fields": changed, "revision": t.Revision}); err != nil {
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
	return out, nil
}

func (s *Service) prepareTicketUpdate(ctx context.Context, p Principal, ref string, in UpdateTicketInput) (TicketWrite, Ticket, []string, error) {
	t, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return TicketWrite{}, Ticket{}, nil, err
	}
	if err := s.mustViewTicket(ctx, p, t); err != nil {
		return TicketWrite{}, Ticket{}, nil, err
	}
	if in.Revision != nil && *in.Revision != t.Revision {
		return TicketWrite{}, Ticket{}, nil, conflict("revision_conflict", "ticket was modified by another request")
	}
	w := TicketWrite{
		Title: t.Title, Description: t.Description, Type: t.Type, Priority: t.Priority, Source: t.Source,
		BusinessImpact: t.BusinessImpact, ExpectedOutcome: t.ExpectedOutcome, IsCore: t.IsCore,
		AcceptanceFeedback: t.AcceptanceFeedback, ActualLaunchedAt: t.ActualLaunchedAt,
		AssigneeType: t.AssigneeType, AssigneeMemberID: t.AssigneeMemberID,
		AssigneeExternalWorkspaceSlug: t.AssigneeExternalWorkspaceSlug, AssigneeExternalID: t.AssigneeExternalID,
		AssigneeName: t.AssigneeName, ReporterMemberID: t.ReporterMemberID, ReporterName: t.ReporterName,
		ReporterEmail: t.ReporterEmail, DueDate: t.DueDate, EstimatedPoints: t.EstimatedPoints,
		RelatedTicketID: t.RelatedTicketID, UpdatedByMemberID: p.Member.ID,
	}
	changed := []string{}
	set := func(name string, dst *string, src *string) {
		if src != nil && *src != *dst {
			*dst = *src
			changed = append(changed, name)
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
	if in.IsCore != nil && *in.IsCore != w.IsCore {
		w.IsCore = *in.IsCore
		changed = append(changed, "is_core")
	}
	set("due_date", &w.DueDate, in.DueDate)
	if in.EstimatedPoints != nil && *in.EstimatedPoints != w.EstimatedPoints {
		w.EstimatedPoints = *in.EstimatedPoints
		changed = append(changed, "estimated_points")
	}
	if in.RelatedTicketID != nil && *in.RelatedTicketID != w.RelatedTicketID {
		if *in.RelatedTicketID == t.ID {
			return TicketWrite{}, Ticket{}, nil, badRequest("invalid_related_ticket", "ticket cannot relate to itself")
		}
		if *in.RelatedTicketID != "" {
			rel, err := s.store.GetTicketByID(ctx, *in.RelatedTicketID)
			if errors.Is(err, pgx.ErrNoRows) || (err == nil && rel.Status != TicketStatusLaunched) {
				return TicketWrite{}, Ticket{}, nil, badRequest("related_ticket_not_launched", "related ticket must exist and be launched")
			}
			if err != nil {
				return TicketWrite{}, Ticket{}, nil, err
			}
		}
		w.RelatedTicketID = *in.RelatedTicketID
		changed = append(changed, "related_ticket_id")
	}
	if in.AssigneeType != nil {
		w.AssigneeType = *in.AssigneeType
		changed = append(changed, "assignee_type")
	}
	if in.AssigneeMemberID != nil {
		w.AssigneeMemberID = *in.AssigneeMemberID
		changed = append(changed, "assignee_member_id")
	}
	if in.AssigneeExternalWorkspace != nil {
		w.AssigneeExternalWorkspaceSlug = *in.AssigneeExternalWorkspace
		changed = append(changed, "assignee_external_workspace_slug")
	}
	if in.AssigneeExternalID != nil {
		w.AssigneeExternalID = *in.AssigneeExternalID
		changed = append(changed, "assignee_external_id")
	}
	if !contains(assigneeTypes, w.AssigneeType) || !contains(typeValues, w.Type) || !contains(priorityValues, w.Priority) || !contains(sourceValues, w.Source) {
		return TicketWrite{}, Ticket{}, nil, badRequest("invalid_ticket_enum", "invalid ticket enum value")
	}
	if strings.TrimSpace(w.Title) == "" || w.EstimatedPoints < 0 {
		return TicketWrite{}, Ticket{}, nil, badRequest("invalid_ticket", "invalid ticket fields")
	}
	if err := validateDate(w.DueDate); err != nil {
		return TicketWrite{}, Ticket{}, nil, badRequest("invalid_due_date", err.Error())
	}
	if err := validateDate(w.ActualLaunchedAt); err != nil {
		return TicketWrite{}, Ticket{}, nil, badRequest("invalid_launch_date", err.Error())
	}
	if w.AssigneeType == "member" {
		name, err := s.resolveAssigneeName(ctx, s.store, w.AssigneeType, w.AssigneeMemberID, w.AssigneeExternalWorkspaceSlug, w.AssigneeExternalID)
		if err != nil {
			return TicketWrite{}, Ticket{}, nil, err
		}
		w.AssigneeName = name
	}
	if t.Status == TicketStatusLaunched && w.ActualLaunchedAt == "" {
		return TicketWrite{}, Ticket{}, nil, apiErr(http.StatusUnprocessableEntity, "launch_date_required", "launched ticket requires actual_launched_at")
	}
	if t.Status == TicketStatusDeferred && strings.TrimSpace(w.AcceptanceFeedback) == "" {
		return TicketWrite{}, Ticket{}, nil, apiErr(http.StatusUnprocessableEntity, "feedback_required", "deferred ticket requires acceptance_feedback")
	}
	return w, t, changed, nil
}

func (s *Service) TransitionTicket(ctx context.Context, p Principal, ref string, in TransitionInput) (Ticket, error) {
	if err := s.require(ctx, p, PermReviewTicket, ""); err != nil {
		return Ticket{}, err
	}
	in.To = strings.TrimSpace(in.To)
	var out Ticket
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
		rule, ok := ticketTransitions[t.Status][in.To]
		if !ok {
			return apiErr(http.StatusUnprocessableEntity, "invalid_transition", fmt.Sprintf("cannot transition from %s to %s", t.Status, in.To))
		}
		feedback := t.AcceptanceFeedback
		if strings.TrimSpace(in.AcceptanceFeedback) != "" {
			feedback = strings.TrimSpace(in.AcceptanceFeedback)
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
	var messages []Message
	var activities []Activity
	if kind != "activity" {
		messages, err = s.store.ListMessages(ctx, t.ID, 100)
		if err != nil {
			return nil, nil, err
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
		out = m
		return nil
	})
	return out, err
}

func (s *Service) UpdateMessage(ctx context.Context, p Principal, id string, in MessageInput) (Message, error) {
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
	if existing.AuthorMemberID != p.Member.ID && p.Member.Role != RoleOwner && p.Member.Role != RoleAdmin {
		return Message{}, forbidden("message_forbidden", "only the author or an admin can edit this message")
	}
	body := strings.TrimSpace(in.Body)
	if body == "" {
		return Message{}, badRequest("body_required", "message body is required")
	}
	return s.store.UpdateMessage(ctx, id, body)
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
	project, err := s.store.GetProject(ctx, in.ProjectID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, notFound("project_not_found", "project not found")
	}
	if err != nil {
		return nil, err
	}
	hasAccess, err := s.store.UserHasWorkspaceAccess(ctx, p.UserID, project.WorkspaceID)
	if err != nil {
		return nil, err
	}
	if !hasAccess {
		return nil, forbidden("external_workspace_forbidden", "no access to the project's external workspace")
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
			if project.ExternalProjectID != "" && snap.ProjectID != project.ExternalProjectID {
				return badRequest("issue_project_mismatch", "issue does not belong to the bound Multica project")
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
