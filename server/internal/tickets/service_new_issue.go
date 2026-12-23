package tickets

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const fromNewIssueEndpoint = "POST /tickets/tasks/from-new-issue"

type NewIssueTaskInput struct {
	ProjectID    string `json:"project_id"`
	Title        string `json:"title"`
	Description  string `json:"description"`
	Priority     string `json:"priority"`
	AssigneeType string `json:"assignee_type"`
	AssigneeID   string `json:"assignee_id"`
	DueDate      string `json:"due_date"`
}

func (s *Service) AddTaskFromNewIssue(ctx context.Context, p Principal, ref string, in NewIssueTaskInput, idemKey string) (Task, error) {
	if strings.TrimSpace(in.Title) == "" {
		return Task{}, badRequest("title_required", "issue title is required")
	}
	if !looksLikeUUID(in.ProjectID) {
		return Task{}, badRequest("invalid_project_id", "invalid project id")
	}
	if in.AssigneeType != "" && in.AssigneeType != "member" && in.AssigneeType != "agent" && in.AssigneeType != "squad" {
		return Task{}, badRequest("invalid_assignee_type", "invalid assignee type")
	}
	if in.AssigneeType != "" && (in.AssigneeID == "" || !looksLikeUUID(in.AssigneeID)) {
		return Task{}, badRequest("invalid_assignee", "assignee_id is required when assignee_type is set")
	}
	if err := validateDate(in.DueDate); err != nil {
		return Task{}, badRequest("invalid_due_date", err.Error())
	}
	if s.issueSvc == nil {
		return Task{}, apiErr(503, "issue_bridge_unavailable", "issue creation bridge is not configured")
	}
	if err := s.require(ctx, p, PermSplitRequirement, in.ProjectID); err != nil {
		return Task{}, err
	}
	if err := s.require(ctx, p, PermLinkIssue, in.ProjectID); err != nil {
		return Task{}, err
	}
	ticket, err := s.resolveTicket(ctx, ref)
	if err != nil {
		return Task{}, err
	}
	if err := s.mustViewTicket(ctx, p, ticket); err != nil {
		return Task{}, err
	}
	project, err := s.store.GetProject(ctx, in.ProjectID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Task{}, notFound("project_not_found", "project not found")
	}
	if err != nil {
		return Task{}, err
	}
	ok, err := s.store.UserHasWorkspaceAccess(ctx, p.UserID, project.WorkspaceID)
	if err != nil {
		return Task{}, err
	}
	if !ok {
		return Task{}, forbidden("external_workspace_forbidden", "no access to the project's external workspace")
	}
	key := strings.TrimSpace(idemKey)
	if len(key) > 128 {
		return Task{}, badRequest("invalid_idempotency_key", "Idempotency-Key must be at most 128 characters")
	}
	if key == "" {
		key = uuid.NewString()
	}
	requestBody, err := json.Marshal(in)
	if err != nil {
		return Task{}, err
	}
	sum := sha256.Sum256(requestBody)
	requestHash := hex.EncodeToString(sum[:])

	if rec, err := s.store.GetIdempotency(ctx, p.UserID, key); err == nil {
		if rec.RequestHash != requestHash || (rec.Endpoint != "" && rec.Endpoint != fromNewIssueEndpoint) {
			return Task{}, conflict("idempotency_conflict", "Idempotency-Key was used with a different request")
		}
		if rec.ResourceID != "" {
			task, err := s.store.GetTask(ctx, rec.ResourceID)
			if err == nil {
				return task, nil
			}
		}
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return Task{}, err
	}

	originID := uuid.NewSHA1(uuid.NameSpaceOID, []byte(p.UserID+"|"+fromNewIssueEndpoint+"|"+key)).String()
	bridge := &issueBridge{svc: s.issueSvc, store: s.store}
	var snap IssueSnapshot
	snap, err = bridge.GetIssueByOrigin(ctx, project.WorkspaceID, ticketIssueOriginType, originID)
	if errors.Is(err, pgx.ErrNoRows) {
		status := "todo"
		snap, err = bridge.CreateIssue(ctx, CreateExternalIssueInput{
			WorkspaceID:  project.WorkspaceID,
			ProjectID:    project.ExternalProjectID,
			Title:        strings.TrimSpace(in.Title),
			Description:  in.Description,
			Status:       status,
			Priority:     mapTicketPriorityToIssuePriority(in.Priority),
			AssigneeType: in.AssigneeType,
			AssigneeID:   in.AssigneeID,
			OriginID:     originID,
			ActorID:      p.UserID,
			DueDate:      in.DueDate,
		})
		if err != nil {
			return Task{}, apiErr(422, "issue_create_failed", fmt.Sprintf("failed to create external issue: %v", err))
		}
	} else if err != nil {
		return Task{}, err
	}

	var out Task
	err = s.withTx(ctx, func(st *Store) error {
		existing, err := st.GetTaskByIssue(ctx, project.WorkspaceID, snap.ID)
		if err == nil {
			if existing.TicketID != ticket.ID {
				return conflict("task_already_linked", "issue is already linked to another ticket")
			}
			if err := st.SaveIdempotency(ctx, p.UserID, key, fromNewIssueEndpoint, requestHash, "ticket_task", existing.ID, 201, existing); err != nil {
				return err
			}
			out = existing
			return nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		task, err := st.CreateTask(ctx, ticket.ID, project.ID, p.Member.ID, snap)
		if err != nil {
			if isUniqueViolation(err) {
				return conflict("task_already_linked", "issue is already linked to a ticket task")
			}
			return err
		}
		if err := st.InsertTicketActivity(ctx, ticket.ID, "member", p.UserID, p.Member.ID, p.Member.Name, "task_created", map[string]any{
			"task_id": task.ID, "issue_id": task.IssueID, "issue_identifier": task.IssueIdentifier,
			"project_id": project.ID, "title": task.Title,
		}); err != nil {
			return err
		}
		if err := st.SaveIdempotency(ctx, p.UserID, key, fromNewIssueEndpoint, requestHash, "ticket_task", task.ID, 201, task); err != nil {
			return err
		}
		out = task
		return nil
	})
	return out, err
}
