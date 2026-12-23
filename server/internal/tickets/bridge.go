package tickets

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
)

// Core issue.origin_type_check only accepts its fixed channel/origin list.
// Ticket-created issues use agent_create (which has no extra prerequisite for
// a member creator) plus a namespaced UUID origin_id; idempotency is keyed by
// (workspace_id, origin_type, origin_id), so this stays collision-free without
// altering core migrations.
const ticketIssueOriginType = "agent_create"

type CreateExternalIssueInput struct {
	WorkspaceID  string
	ProjectID    string
	Title        string
	Description  string
	Status       string
	Priority     string
	AssigneeType string
	AssigneeID   string
	OriginID     string
	ActorID      string
	DueDate      string
}

type issueBridge struct {
	svc   *service.IssueService
	store *Store
}

func (b *issueBridge) CreateIssue(ctx context.Context, in CreateExternalIssueInput) (IssueSnapshot, error) {
	if b.svc == nil {
		return IssueSnapshot{}, errors.New("issue bridge is not configured")
	}
	wsUUID, err := util.ParseUUID(in.WorkspaceID)
	if err != nil {
		return IssueSnapshot{}, err
	}
	creatorUUID, err := util.ParseUUID(in.ActorID)
	if err != nil {
		return IssueSnapshot{}, err
	}
	originUUID, err := util.ParseUUID(in.OriginID)
	if err != nil {
		return IssueSnapshot{}, err
	}
	params := service.IssueCreateParams{
		WorkspaceID: wsUUID,
		Title:       in.Title,
		Description: pgtype.Text{String: in.Description, Valid: in.Description != ""},
		Status:      in.Status,
		Priority:    in.Priority,
		CreatorType: "member",
		CreatorID:   creatorUUID,
		OriginType:  pgtype.Text{String: ticketIssueOriginType, Valid: true},
		OriginID:    originUUID,
	}
	if in.ProjectID != "" {
		projectUUID, err := util.ParseUUID(in.ProjectID)
		if err != nil {
			return IssueSnapshot{}, err
		}
		params.ProjectID = projectUUID
	}
	if in.AssigneeType != "" && in.AssigneeID != "" {
		params.AssigneeType = pgtype.Text{String: in.AssigneeType, Valid: true}
		assigneeUUID, err := util.ParseUUID(in.AssigneeID)
		if err != nil {
			return IssueSnapshot{}, err
		}
		params.AssigneeID = assigneeUUID
	}
	if in.DueDate != "" {
		due, err := util.ParseCalendarDate(in.DueDate)
		if err != nil {
			return IssueSnapshot{}, err
		}
		params.DueDate = due
	}
	res, err := b.svc.Create(ctx, params, service.IssueCreateOpts{
		ActorID:  in.ActorID,
		Platform: "web",
	})
	if err != nil {
		return IssueSnapshot{}, err
	}
	issueID := util.UUIDToString(res.Issue.ID)
	snap, err := b.store.LookupIssueSnapshot(ctx, in.WorkspaceID, issueID)
	if err != nil {
		return IssueSnapshot{}, fmt.Errorf("reload created issue snapshot: %w", err)
	}
	return snap, nil
}

func (b *issueBridge) GetIssueByOrigin(ctx context.Context, workspaceID, originType, originID string) (IssueSnapshot, error) {
	var issueID string
	err := b.store.q.QueryRow(ctx, `SELECT id::text FROM public.issue
		WHERE workspace_id = $1::uuid AND origin_type = $2 AND origin_id = $3::uuid
		ORDER BY created_at ASC LIMIT 1`, workspaceID, originType, originID).Scan(&issueID)
	if err != nil {
		return IssueSnapshot{}, err
	}
	return b.store.LookupIssueSnapshot(ctx, workspaceID, issueID)
}

func (b *issueBridge) RefreshIssue(ctx context.Context, workspaceID, issueID string) (IssueSnapshot, error) {
	return b.store.LookupIssueSnapshot(ctx, workspaceID, issueID)
}

func mapTicketPriorityToIssuePriority(p string) string {
	switch strings.ToLower(strings.TrimSpace(p)) {
	case "p0", "urgent":
		return "urgent"
	case "p1", "high":
		return "high"
	case "p2", "medium":
		return "medium"
	case "p3", "low":
		return "low"
	case "none", "":
		return "none"
	default:
		return "none"
	}
}

func parseIssueSnapshotID(issueID string) pgtype.UUID { u, _ := util.ParseUUID(issueID); return u }
