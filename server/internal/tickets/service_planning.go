package tickets

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
)

var planTransitions = map[string]map[string]bool{
	"draft":     {"approved": true, "cancelled": true},
	"approved":  {"active": true, "cancelled": true},
	"active":    {"completed": true, "cancelled": true},
	"completed": {},
	"cancelled": {},
}

var versionTransitions = map[string]map[string]bool{
	"planning":  {"active": true, "cancelled": true},
	"active":    {"ready": true, "cancelled": true},
	"ready":     {"released": true, "cancelled": true},
	"released":  {},
	"cancelled": {},
}

var releaseTransitions = map[string]map[string]bool{
	"draft":       {"pending": true},
	"pending":     {"deploying": true, "failed": true},
	"deploying":   {"succeeded": true, "failed": true},
	"failed":      {"rolled_back": true},
	"succeeded":   {"rolled_back": true},
	"rolled_back": {},
}

type PlanInput struct {
	ProjectID     string `json:"project_id"`
	Name          string `json:"name"`
	PlanType      string `json:"plan_type"`
	StartDate     string `json:"start_date"`
	EndDate       string `json:"end_date"`
	Objective     string `json:"objective"`
	Status        string `json:"status"`
	OwnerMemberID string `json:"owner_member_id"`
}

type PlanPatch struct {
	Name          *string `json:"name"`
	PlanType      *string `json:"plan_type"`
	StartDate     *string `json:"start_date"`
	EndDate       *string `json:"end_date"`
	Objective     *string `json:"objective"`
	OwnerMemberID *string `json:"owner_member_id"`
}

type PlanItemInput struct {
	TicketID      string `json:"ticket_id"`
	Commitment    bool   `json:"commitment"`
	PriorityOrder int    `json:"priority_order"`
	Note          string `json:"note"`
}

func (s *Service) ListPlans(ctx context.Context, p Principal, projectID, status string) ([]Plan, error) {
	return s.store.ListPlans(ctx, projectID, status)
}

func (s *Service) validatePlanWrite(ctx context.Context, p Principal, st *Store, w PlanWrite) error {
	w.Name = strings.TrimSpace(w.Name)
	if w.Name == "" {
		return badRequest("name_required", "plan name is required")
	}
	if w.PlanType != "monthly" && w.PlanType != "quarterly" {
		return badRequest("invalid_plan_type", "plan_type must be monthly or quarterly")
	}
	if err := validateDate(w.StartDate); err != nil || w.StartDate == "" {
		return badRequest("invalid_dates", "start_date must be YYYY-MM-DD")
	}
	if err := validateDate(w.EndDate); err != nil || w.EndDate == "" {
		return badRequest("invalid_dates", "end_date must be YYYY-MM-DD")
	}
	if w.StartDate > w.EndDate {
		return badRequest("invalid_dates", "start_date must be <= end_date")
	}
	if _, err := s.projectForMember(ctx, st, p, w.ProjectID); err != nil {
		return err
	}
	owner, err := st.GetMemberByID(ctx, w.OwnerMemberID)
	if errors.Is(err, pgx.ErrNoRows) {
		return badRequest("invalid_owner", "owner member not found")
	}
	if err != nil {
		return err
	}
	if owner.Status != "active" {
		return badRequest("invalid_owner", "owner member is suspended")
	}
	return nil
}

func (s *Service) CreatePlan(ctx context.Context, p Principal, in PlanInput) (Plan, error) {
	if err := s.require(ctx, p, PermManagePlan, ""); err != nil {
		return Plan{}, err
	}
	if in.OwnerMemberID == "" {
		in.OwnerMemberID = p.Member.ID
	}
	status := strings.TrimSpace(in.Status)
	if status == "" {
		status = "draft"
	}
	if status != "draft" && status != "approved" && status != "active" {
		return Plan{}, badRequest("invalid_plan_status", "initial plan status must be draft, approved or active")
	}
	w := PlanWrite{ProjectID: in.ProjectID, Name: in.Name, PlanType: in.PlanType, StartDate: in.StartDate, EndDate: in.EndDate, Objective: in.Objective, Status: status, OwnerMemberID: in.OwnerMemberID, CreatedByMemberID: p.Member.ID}
	var out Plan
	err := s.withTx(ctx, func(st *Store) error {
		if err := s.validatePlanWrite(ctx, p, st, w); err != nil {
			return err
		}
		plan, err := st.CreatePlan(ctx, w)
		if err != nil {
			return err
		}
		out = plan
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "plan_created", TargetType: "plan", TargetID: plan.ID})
	})
	return out, err
}

func (s *Service) GetPlan(ctx context.Context, p Principal, id string) (Plan, []PlanItem, error) {
	if !looksLikeUUID(id) {
		return Plan{}, nil, badRequest("invalid_plan_id", "invalid plan id")
	}
	plan, err := s.store.GetPlan(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Plan{}, nil, notFound("plan_not_found", "plan not found")
	}
	if err != nil {
		return Plan{}, nil, err
	}
	items, err := s.store.ListPlanItems(ctx, id)
	return plan, items, err
}

func (s *Service) UpdatePlan(ctx context.Context, p Principal, id string, in PlanPatch) (Plan, error) {
	if err := s.require(ctx, p, PermManagePlan, ""); err != nil {
		return Plan{}, err
	}
	if !looksLikeUUID(id) {
		return Plan{}, badRequest("invalid_plan_id", "invalid plan id")
	}
	plan, err := s.store.GetPlan(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Plan{}, notFound("plan_not_found", "plan not found")
	}
	if err != nil {
		return Plan{}, err
	}
	if plan.Status == "completed" || plan.Status == "cancelled" {
		return Plan{}, conflict("plan_locked", "completed or cancelled plan cannot be edited")
	}
	w := PlanWrite{ProjectID: plan.ProjectID, Name: plan.Name, PlanType: plan.PlanType, StartDate: plan.StartDate, EndDate: plan.EndDate, Objective: plan.Objective, OwnerMemberID: plan.OwnerMemberID}
	if in.Name != nil {
		w.Name = *in.Name
	}
	if in.PlanType != nil {
		w.PlanType = *in.PlanType
	}
	if in.StartDate != nil {
		w.StartDate = *in.StartDate
	}
	if in.EndDate != nil {
		w.EndDate = *in.EndDate
	}
	if in.Objective != nil {
		w.Objective = *in.Objective
	}
	if in.OwnerMemberID != nil {
		w.OwnerMemberID = *in.OwnerMemberID
	}
	var out Plan
	err = s.withTx(ctx, func(st *Store) error {
		if err := s.validatePlanWrite(ctx, p, st, w); err != nil {
			return err
		}
		updated, err := st.UpdatePlan(ctx, id, w)
		if err != nil {
			return err
		}
		out = updated
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "plan_updated", TargetType: "plan", TargetID: id})
	})
	return out, err
}

func (s *Service) TransitionPlan(ctx context.Context, p Principal, id, to string) (Plan, error) {
	if err := s.require(ctx, p, PermManagePlan, ""); err != nil {
		return Plan{}, err
	}
	if !looksLikeUUID(id) {
		return Plan{}, badRequest("invalid_plan_id", "invalid plan id")
	}
	plan, err := s.store.GetPlan(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Plan{}, notFound("plan_not_found", "plan not found")
	}
	if err != nil {
		return Plan{}, err
	}
	if !planTransitions[plan.Status][to] {
		return Plan{}, apiErr(422, "invalid_transition", "invalid plan status transition")
	}
	var out Plan
	err = s.withTx(ctx, func(st *Store) error {
		updated, err := st.TransitionPlan(ctx, id, to)
		if err != nil {
			return err
		}
		out = updated
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "plan_status_changed", TargetType: "plan", TargetID: id, Payload: map[string]any{"from": plan.Status, "to": to}})
	})
	return out, err
}

func (s *Service) UpsertPlanItem(ctx context.Context, p Principal, planID string, in PlanItemInput) (PlanItem, error) {
	if err := s.require(ctx, p, PermManagePlan, ""); err != nil {
		return PlanItem{}, err
	}
	if !looksLikeUUID(planID) || !looksLikeUUID(in.TicketID) {
		return PlanItem{}, badRequest("invalid_request", "invalid plan or ticket id")
	}
	plan, err := s.store.GetPlan(ctx, planID)
	if errors.Is(err, pgx.ErrNoRows) {
		return PlanItem{}, notFound("plan_not_found", "plan not found")
	}
	if err != nil {
		return PlanItem{}, err
	}
	if plan.Status == "completed" || plan.Status == "cancelled" {
		return PlanItem{}, conflict("plan_locked", "completed or cancelled plan cannot be edited")
	}
	ok, err := s.store.TicketExists(ctx, in.TicketID)
	if err != nil {
		return PlanItem{}, err
	}
	if !ok {
		return PlanItem{}, badRequest("ticket_not_found", "ticket not found")
	}
	beforeItems, err := s.store.ListPlanItems(ctx, planID)
	if err != nil {
		return PlanItem{}, err
	}
	alreadyInPlan := false
	for _, item := range beforeItems {
		if item.TicketID == in.TicketID {
			alreadyInPlan = true
			break
		}
	}
	if err := s.store.UpsertPlanItem(ctx, planID, in.TicketID, in.Commitment, in.PriorityOrder, in.Note, p.Member.ID); err != nil {
		return PlanItem{}, err
	}
	if !alreadyInPlan {
		if err := s.store.InsertTicketActivity(ctx, in.TicketID, "member", p.UserID, p.Member.ID, p.Member.Name, "planned", map[string]any{
			"plan_id":   plan.ID,
			"plan_name": plan.Name,
			"reason":    plan.Name,
		}); err != nil {
			return PlanItem{}, err
		}
	}
	items, err := s.store.ListPlanItems(ctx, planID)
	if err != nil {
		return PlanItem{}, err
	}
	for _, item := range items {
		if item.TicketID == in.TicketID {
			return item, nil
		}
	}
	return PlanItem{}, notFound("plan_item_not_found", "plan item not found")
}

func (s *Service) DeletePlanItem(ctx context.Context, p Principal, planID, ticketID string) error {
	if err := s.require(ctx, p, PermManagePlan, ""); err != nil {
		return err
	}
	plan, planErr := s.store.GetPlan(ctx, planID)
	if err := s.store.DeletePlanItem(ctx, planID, ticketID); err != nil {
		return err
	}
	if planErr == nil {
		_ = s.store.InsertTicketActivity(ctx, ticketID, "member", p.UserID, p.Member.ID, p.Member.Name, "field_changed", map[string]any{
			"fields":    []string{"plans"},
			"plan_id":   plan.ID,
			"plan_name": plan.Name,
			"reason":    plan.Name,
		})
	}
	return nil
}

type VersionInput struct {
	ProjectID     string `json:"project_id"`
	VersionNumber string `json:"version_number"`
	Name          string `json:"name"`
	Description   string `json:"description"`
	StartDate     string `json:"start_date"`
	TargetDate    string `json:"target_date"`
	OwnerMemberID string `json:"owner_member_id"`
	ReleaseNotes  string `json:"release_notes"`
}

type VersionPatch struct {
	VersionNumber *string `json:"version_number"`
	Name          *string `json:"name"`
	Description   *string `json:"description"`
	StartDate     *string `json:"start_date"`
	TargetDate    *string `json:"target_date"`
	OwnerMemberID *string `json:"owner_member_id"`
	ReleaseNotes  *string `json:"release_notes"`
}

func (s *Service) ListVersions(ctx context.Context, p Principal, projectID, status string) ([]Version, error) {
	return s.store.ListVersions(ctx, projectID, status)
}

func (s *Service) validateVersionWrite(ctx context.Context, p Principal, st *Store, w VersionWrite) error {
	if strings.TrimSpace(w.VersionNumber) == "" {
		return badRequest("version_number_required", "version_number is required")
	}
	if err := validateDate(w.StartDate); err != nil || w.StartDate == "" {
		return badRequest("invalid_dates", "start_date must be YYYY-MM-DD")
	}
	if err := validateDate(w.TargetDate); err != nil || w.TargetDate == "" {
		return badRequest("invalid_dates", "target_date must be YYYY-MM-DD")
	}
	if w.StartDate > w.TargetDate {
		return badRequest("invalid_dates", "start_date must be <= target_date")
	}
	if _, err := s.projectForMember(ctx, st, p, w.ProjectID); err != nil {
		return err
	}
	owner, err := st.GetMemberByID(ctx, w.OwnerMemberID)
	if errors.Is(err, pgx.ErrNoRows) {
		return badRequest("invalid_owner", "owner member not found")
	}
	if err != nil {
		return err
	}
	if owner.Status != "active" {
		return badRequest("invalid_owner", "owner member is suspended")
	}
	return nil
}

func (s *Service) CreateVersion(ctx context.Context, p Principal, in VersionInput) (Version, error) {
	if err := s.require(ctx, p, PermManageVersion, ""); err != nil {
		return Version{}, err
	}
	if in.OwnerMemberID == "" {
		in.OwnerMemberID = p.Member.ID
	}
	w := VersionWrite{ProjectID: in.ProjectID, VersionNumber: in.VersionNumber, Name: in.Name, Description: in.Description, StartDate: in.StartDate, TargetDate: in.TargetDate, Status: "planning", OwnerMemberID: in.OwnerMemberID, ReleaseNotes: in.ReleaseNotes, CreatedByMemberID: p.Member.ID}
	var out Version
	err := s.withTx(ctx, func(st *Store) error {
		if err := s.validateVersionWrite(ctx, p, st, w); err != nil {
			return err
		}
		v, err := st.CreateVersion(ctx, w)
		if err != nil {
			if isUniqueViolation(err) {
				return conflict("version_exists", "version number already exists in this project")
			}
			return err
		}
		out = v
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "version_created", TargetType: "version", TargetID: v.ID})
	})
	return out, err
}

func (s *Service) GetVersion(ctx context.Context, p Principal, id string) (Version, []string, error) {
	if !looksLikeUUID(id) {
		return Version{}, nil, badRequest("invalid_version_id", "invalid version id")
	}
	v, err := s.store.GetVersion(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Version{}, nil, notFound("version_not_found", "version not found")
	}
	if err != nil {
		return Version{}, nil, err
	}
	ids, err := s.store.ListVersionTicketIDs(ctx, id)
	return v, ids, err
}

func (s *Service) UpdateVersion(ctx context.Context, p Principal, id string, in VersionPatch) (Version, error) {
	if err := s.require(ctx, p, PermManageVersion, ""); err != nil {
		return Version{}, err
	}
	if !looksLikeUUID(id) {
		return Version{}, badRequest("invalid_version_id", "invalid version id")
	}
	v, err := s.store.GetVersion(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Version{}, notFound("version_not_found", "version not found")
	}
	if err != nil {
		return Version{}, err
	}
	if v.Status == "released" || v.Status == "cancelled" {
		return Version{}, conflict("version_locked", "released or cancelled version cannot be edited")
	}
	w := VersionWrite{ProjectID: v.ProjectID, VersionNumber: v.VersionNumber, Name: v.Name, Description: v.Description, StartDate: v.StartDate, TargetDate: v.TargetDate, OwnerMemberID: v.OwnerMemberID, ReleaseNotes: v.ReleaseNotes}
	if in.VersionNumber != nil {
		w.VersionNumber = *in.VersionNumber
	}
	if in.Name != nil {
		w.Name = *in.Name
	}
	if in.Description != nil {
		w.Description = *in.Description
	}
	if in.StartDate != nil {
		w.StartDate = *in.StartDate
	}
	if in.TargetDate != nil {
		w.TargetDate = *in.TargetDate
	}
	if in.OwnerMemberID != nil {
		w.OwnerMemberID = *in.OwnerMemberID
	}
	if in.ReleaseNotes != nil {
		w.ReleaseNotes = *in.ReleaseNotes
	}
	var out Version
	err = s.withTx(ctx, func(st *Store) error {
		if err := s.validateVersionWrite(ctx, p, st, w); err != nil {
			return err
		}
		updated, err := st.UpdateVersion(ctx, id, w)
		if err != nil {
			if isUniqueViolation(err) {
				return conflict("version_exists", "version number already exists in this project")
			}
			return err
		}
		out = updated
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "version_updated", TargetType: "version", TargetID: id})
	})
	return out, err
}

func (s *Service) TransitionVersion(ctx context.Context, p Principal, id, to string) (Version, error) {
	if err := s.require(ctx, p, PermManageVersion, ""); err != nil {
		return Version{}, err
	}
	if !looksLikeUUID(id) {
		return Version{}, badRequest("invalid_version_id", "invalid version id")
	}
	v, err := s.store.GetVersion(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Version{}, notFound("version_not_found", "version not found")
	}
	if err != nil {
		return Version{}, err
	}
	if !versionTransitions[v.Status][to] {
		return Version{}, apiErr(422, "invalid_transition", "invalid version status transition")
	}
	var out Version
	err = s.withTx(ctx, func(st *Store) error {
		updated, err := st.TransitionVersion(ctx, id, to)
		if err != nil {
			return err
		}
		out = updated
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "version_status_changed", TargetType: "version", TargetID: id, Payload: map[string]any{"from": v.Status, "to": to}})
	})
	return out, err
}

func (s *Service) ReplaceVersionTickets(ctx context.Context, p Principal, id string, ticketIDs []string) ([]string, error) {
	if err := s.require(ctx, p, PermManageVersion, ""); err != nil {
		return nil, err
	}
	if !looksLikeUUID(id) {
		return nil, badRequest("invalid_version_id", "invalid version id")
	}
	v, err := s.store.GetVersion(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, notFound("version_not_found", "version not found")
	}
	if err != nil {
		return nil, err
	}
	if v.Status == "released" || v.Status == "cancelled" {
		return nil, conflict("version_locked", "released or cancelled version cannot be edited")
	}
	for _, tid := range ticketIDs {
		if !looksLikeUUID(tid) {
			return nil, badRequest("invalid_ticket_id", "invalid ticket id")
		}
		ok, err := s.store.TicketInProject(ctx, tid, v.ProjectID)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, badRequest("ticket_not_in_version_project", "ticket has no task in the version project")
		}
	}
	err = s.withTx(ctx, func(st *Store) error {
		if err := st.ReplaceVersionTickets(ctx, id, ticketIDs, p.Member.ID); err != nil {
			if isUniqueViolation(err) {
				return conflict("ticket_already_in_version", "ticket already belongs to another version")
			}
			return err
		}
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "version_tickets_replaced", TargetType: "version", TargetID: id})
	})
	if err != nil {
		return nil, err
	}
	return s.store.ListVersionTicketIDs(ctx, id)
}

type ReleaseInput struct {
	VersionID     string `json:"version_id"`
	ReleaseNumber string `json:"release_number"`
	Environment   string `json:"environment"`
	ReleaseNotes  string `json:"release_notes"`
	DeploymentURL string `json:"deployment_url"`
}

func (s *Service) ListReleases(ctx context.Context, p Principal, versionID string) ([]Release, error) {
	if !looksLikeUUID(versionID) {
		return nil, badRequest("invalid_version_id", "invalid version id")
	}
	return s.store.ListReleases(ctx, versionID)
}

func (s *Service) CreateRelease(ctx context.Context, p Principal, in ReleaseInput) (Release, error) {
	if err := s.require(ctx, p, PermManageVersion, ""); err != nil {
		return Release{}, err
	}
	if !looksLikeUUID(in.VersionID) {
		return Release{}, badRequest("invalid_version_id", "invalid version id")
	}
	if strings.TrimSpace(in.ReleaseNumber) == "" {
		return Release{}, badRequest("release_number_required", "release_number is required")
	}
	if in.Environment != "staging" && in.Environment != "production" {
		return Release{}, badRequest("invalid_environment", "environment must be staging or production")
	}
	v, err := s.store.GetVersion(ctx, in.VersionID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Release{}, notFound("version_not_found", "version not found")
	}
	if err != nil {
		return Release{}, err
	}
	if v.Status == "cancelled" {
		return Release{}, conflict("version_locked", "cancelled version cannot have releases")
	}
	w := ReleaseWrite{ProjectID: v.ProjectID, VersionID: v.ID, ReleaseNumber: in.ReleaseNumber, Environment: in.Environment, Status: "pending", ReleaseNotes: in.ReleaseNotes, DeploymentURL: in.DeploymentURL, CreatedByMemberID: p.Member.ID}
	var out Release
	err = s.withTx(ctx, func(st *Store) error {
		r, err := st.CreateRelease(ctx, w)
		if err != nil {
			if isUniqueViolation(err) {
				return conflict("release_exists", "release number already exists for this version and environment")
			}
			return err
		}
		out = r
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "release_created", TargetType: "release", TargetID: r.ID})
	})
	return out, err
}

func (s *Service) TransitionRelease(ctx context.Context, p Principal, id, to string) (Release, error) {
	if err := s.require(ctx, p, PermManageVersion, ""); err != nil {
		return Release{}, err
	}
	if !looksLikeUUID(id) {
		return Release{}, badRequest("invalid_release_id", "invalid release id")
	}
	r, err := s.store.GetRelease(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Release{}, notFound("release_not_found", "release not found")
	}
	if err != nil {
		return Release{}, err
	}
	if !releaseTransitions[r.Status][to] {
		return Release{}, apiErr(422, "invalid_transition", "invalid release status transition")
	}
	var out Release
	err = s.withTx(ctx, func(st *Store) error {
		updated, err := st.TransitionRelease(ctx, id, to, p.Member.ID)
		if err != nil {
			return err
		}
		out = updated
		return st.InsertAdminAudit(ctx, p, AuditEntry{Action: "release_status_changed", TargetType: "release", TargetID: id, Payload: map[string]any{"from": r.Status, "to": to}})
	})
	return out, err
}

func (s *Service) Dashboard(ctx context.Context, p Principal) (DashboardSummary, error) {
	return s.store.DashboardSummary(ctx, p.Member)
}
