package tickets

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/analytics"
	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

var (
	testPool   *pgxpool.Pool
	testSeq    atomic.Int64
	testNowSeq = func() string { return uuid.NewString() }
)

func TestMain(m *testing.M) {
	ctx := context.Background()
	dbURL := os.Getenv("DATABASE_URL")
	configured := dbURL != ""
	if !configured {
		dbURL = "postgres://multica:multica@localhost:5432/multica?sslmode=disable"
	}
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		if configured {
			fmt.Fprintln(os.Stderr, "ticket tests: failed to configure database:", err)
			os.Exit(1)
		}
		fmt.Println("Skipping ticket tests: database unavailable:", err)
		os.Exit(0)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		if configured {
			fmt.Fprintln(os.Stderr, "ticket tests: failed to connect database:", err)
			os.Exit(1)
		}
		fmt.Println("Skipping ticket tests: database unreachable:", err)
		os.Exit(0)
	}
	if err := Migrate(ctx, pool, "up"); err != nil {
		fmt.Fprintln(os.Stderr, "ticket tests: migrate up failed:", err)
		os.Exit(1)
	}
	testPool = pool
	code := m.Run()
	pool.Close()
	os.Exit(code)
}

type testEnv struct {
	t           *testing.T
	svc         *Service
	fx          *testutil.Fixture
	userID      string
	workspaceID string
	member      Member
	owner       Principal
	project     Project
	issueID     string
	cleanup     []func()
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	ctx := context.Background()
	suffix := fmt.Sprintf("%d-%s", testSeq.Add(1), testNowSeq()[:8])
	email := "ticket-test-" + suffix + "@example.com"
	slug := "ticket-test-" + suffix
	f := testutil.New(testPool, "", "")
	userID := f.User(t, "Ticket Test Owner", email, testutil.Cols{"avatar_url": "https://example.com/avatar.png"})
	workspaceID := f.Workspace(t, "Ticket Test Workspace", slug, testutil.Cols{"issue_prefix": "TT"})
	f.WorkspaceID = workspaceID
	f.UserID = userID
	f.Member(t, workspaceID, userID, "owner")

	var memberID string
	if err := testPool.QueryRow(ctx, `INSERT INTO tk.ticket_member (user_id, role, status) VALUES ($1::uuid, 'owner', 'active') RETURNING id::text`, userID).Scan(&memberID); err != nil {
		t.Fatalf("insert ticket owner: %v", err)
	}
	env := &testEnv{t: t, svc: NewService(testPool), fx: f, userID: userID, workspaceID: workspaceID}
	env.cleanup = append(env.cleanup, func() {
		cleanupTicketMember(t, memberID)
	})
	t.Cleanup(func() {
		for i := len(env.cleanup) - 1; i >= 0; i-- {
			env.cleanup[i]()
		}
	})
	member, memberErr := env.svc.store.GetMemberByID(ctx, memberID)
	if memberErr != nil {
		t.Fatalf("load ticket member: %v", memberErr)
	}
	env.member = member
	if env.member.AvatarURL != "https://example.com/avatar.png" {
		t.Fatalf("member avatar_url = %q, want public.user avatar", env.member.AvatarURL)
	}
	env.owner = Principal{UserID: userID, Member: env.member}
	issueID := f.Issue(t, "Ticket Test Issue", testutil.Cols{"status": "todo"})
	env.issueID = issueID
	return env
}

func cleanupTicketMember(t *testing.T, memberID string) {
	ctx := context.Background()
	tickets := []string{}
	rows, _ := testPool.Query(ctx, `SELECT id::text FROM tk.ticket WHERE created_by_member_id = $1::uuid OR reporter_member_id = $1::uuid`, memberID)
	if rows != nil {
		for rows.Next() {
			var id string
			_ = rows.Scan(&id)
			tickets = append(tickets, id)
		}
		rows.Close()
	}
	for _, id := range tickets {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_message_reaction WHERE message_id IN (SELECT id FROM tk.ticket_message WHERE ticket_id=$1::uuid)`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_message WHERE ticket_id=$1::uuid`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_activity WHERE ticket_id=$1::uuid`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_task WHERE ticket_id=$1::uuid`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_version_ticket WHERE ticket_id=$1::uuid`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_plan_item WHERE ticket_id=$1::uuid`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_subscriber WHERE ticket_id=$1::uuid`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_discussion_message WHERE ticket_id=$1::uuid`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_agent_run WHERE ticket_id=$1::uuid`, id)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_agent_session WHERE ticket_id=$1::uuid`, id)
	}
	_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket WHERE created_by_member_id = $1::uuid OR reporter_member_id = $1::uuid`, memberID)
	_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_collection_run WHERE session_id IN (SELECT id FROM tk.ticket_collection_session WHERE member_id = $1::uuid)`, memberID)
	_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_collection_message WHERE session_id IN (SELECT id FROM tk.ticket_collection_session WHERE member_id = $1::uuid)`, memberID)
	_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_collection_session WHERE member_id = $1::uuid`, memberID)
	_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_subscriber WHERE member_id = $1::uuid`, memberID)
	_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, memberID)
	_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE actor_member_id = $1::uuid`, memberID)
	_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, memberID)
}

// keep the test helper free of unused imports for future extension.
var _ = bytes.NewReader

func TestPublishTicketUpdatedBroadcastsToSSEClients(t *testing.T) {
	hub := newSSEHub()
	svc := NewService(nil)
	svc.hub = hub
	client := &sseClient{ch: make(chan sseMessage, 1)}
	hub.add(client)
	svc.publishTicketUpdated("ticket-1", []string{"status"})
	select {
	case msg := <-client.ch:
		if msg.Event != "ticket:updated" || msg.TicketID != "ticket-1" {
			t.Fatalf("unexpected event: %+v", msg)
		}
		var payload map[string]any
		if err := json.Unmarshal(msg.Data, &payload); err != nil {
			t.Fatalf("invalid payload: %v", err)
		}
		if payload["ticket_id"] != "ticket-1" {
			t.Fatalf("unexpected payload: %+v", payload)
		}
	default:
		t.Fatal("expected ticket:updated event")
	}
}

func TestTicketMigrationFilesAreSafe(t *testing.T) {
	if err := VerifyMigrationFiles(); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{"up", "down"} {
		files, err := MigrationFiles(dir)
		if err != nil {
			t.Fatal(err)
		}
		if len(files) == 0 {
			t.Fatalf("no %s migrations", dir)
		}
		for _, f := range files {
			clean := stripSQLComments(f.SQL)
			if strings.Contains(strings.ToUpper(clean), "FOREIGN KEY") || strings.Contains(strings.ToUpper(clean), "REFERENCES") || strings.Contains(strings.ToUpper(clean), "CASCADE") {
				t.Errorf("%s contains forbidden FK/cascade syntax: %s", f.Version, f.SQL)
			}
			if f.Concurrent && strings.Count(clean, ";") != 1 {
				t.Errorf("%s concurrent index migration must contain exactly one statement", f.Version)
			}
		}
	}
}

func TestDepartmentMemberProjectAndPermissionFlow(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()

	dept, err := env.svc.CreateDepartment(ctx, env.owner, DepartmentInput{Name: "Product", SortOrder: 1})
	if err != nil {
		t.Fatalf("create department: %v", err)
	}
	env.cleanup = append(env.cleanup, func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_department WHERE id = $1::uuid`, dept.ID)
	})
	child, err := env.svc.CreateDepartment(ctx, env.owner, DepartmentInput{Name: "Platform", ParentID: dept.ID})
	if err != nil {
		t.Fatalf("create child department: %v", err)
	}
	env.cleanup = append(env.cleanup, func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_department WHERE id = $1::uuid`, child.ID)
	})
	cycle, err := env.svc.CreateDepartment(ctx, env.owner, DepartmentInput{Name: "Cycle", ParentID: child.ID})
	if err != nil {
		t.Fatalf("create second child: %v", err)
	}
	env.cleanup = append(env.cleanup, func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_department WHERE id = $1::uuid`, cycle.ID)
	})
	if _, err := env.svc.UpdateDepartment(ctx, env.owner, dept.ID, DepartmentInput{Name: "Product", ParentID: child.ID}); err == nil {
		t.Fatal("expected cycle rejection")
	}

	projectID := env.fx.Project(t, "Ticket Project")
	projects, err := env.svc.ListProjects(ctx, env.owner)
	if err != nil {
		t.Fatalf("list multica projects: %v", err)
	}
	foundProject := false
	for _, item := range projects {
		if item.ID == projectID && item.WorkspaceID == env.workspaceID && item.Name == "Ticket Project" {
			foundProject = true
		}
	}
	if !foundProject {
		t.Fatalf("aggregated projects do not contain fixture project %s: %+v", projectID, projects)
	}
	// Add a second Multica user and ticket member via the service.
	email2 := "ticket-test-2-" + uuid.NewString()[:8] + "@example.com"
	f2 := testutil.New(testPool, env.workspaceID, env.userID)
	user2 := f2.User(t, "Ticket Test Member Two", email2)
	if _, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: email2, Role: RoleDeveloper, DepartmentID: dept.ID, ProjectIDs: []string{projectID}}); err != nil {
		t.Fatalf("create member: %v", err)
	}
	projectID2 := env.fx.Project(t, "Unassigned Project")
	_ = projectID2
	ownerProjects, err := env.svc.ListProjects(ctx, env.owner)
	if err != nil || len(ownerProjects) < 2 {
		t.Fatalf("owner should see all projects: err=%v count=%d", err, len(ownerProjects))
	}
	// user2 is intentionally NOT a Multica workspace member; ticket permission
	// project bindings alone control what this member sees.
	user2Principal, err := env.svc.Authenticate(ctx, user2)
	if err != nil {
		t.Fatalf("authenticate user2: %v", err)
	}
	memberProjects, err := env.svc.ListProjects(ctx, user2Principal)
	if err != nil {
		t.Fatalf("list member projects: %v", err)
	}
	if len(memberProjects) != 1 || memberProjects[0].ID != projectID {
		t.Fatalf("non-owner should only see configured project %s, got %+v", projectID, memberProjects)
	}
	// Cleanup second member by user id after fixture user cleanup.
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id IN (SELECT id FROM tk.ticket_member WHERE user_id=$1::uuid)`, user2)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE target_id IN (SELECT id::text::uuid FROM tk.ticket_member WHERE user_id=$1::uuid)`, user2)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE user_id=$1::uuid`, user2)
	})
}

func TestTicketLifecycleStateMachineAndRevision(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()

	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "First ticket", Type: "feature", Priority: "p1", Source: "product"})
	if err != nil {
		t.Fatalf("create ticket: %v", err)
	}
	if !strings.HasPrefix(ticket.TicketNumber, "TKT-") || ticket.Status != TicketStatusPending {
		t.Fatalf("unexpected ticket: %+v", ticket)
	}
	if _, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Invalid type", Type: "tech_debt", Priority: "p2", Source: "business"}); err == nil {
		t.Fatal("expected ticket type to be rejected for source")
	}
	// Invalid transition pending -> launched.
	if _, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusLaunched}); err == nil {
		t.Fatal("expected invalid transition error")
	}
	// Deferred requires feedback.
	if _, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusDeferred}); err == nil {
		t.Fatal("expected feedback requirement")
	}
	if _, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusAccepted}); err != nil {
		t.Fatalf("accept: %v", err)
	}
	if _, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusScheduled}); err != nil {
		t.Fatalf("schedule: %v", err)
	}
	if _, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusInProgress}); err != nil {
		t.Fatalf("start: %v", err)
	}
	if _, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusLaunched}); err == nil {
		t.Fatal("expected launch date requirement")
	}
	if _, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusLaunched, ActualLaunchedAt: "2026-12-23"}); err != nil {
		t.Fatalf("launch: %v", err)
	}
}

func TestProductRoleSeesAllTicketsAndProjects(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	projectA := env.fx.Project(t, "Product Visible A")
	projectB := env.fx.Project(t, "Product Visible B")
	ticketA, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Owner ticket A", Type: "feature", Priority: "p2", Source: "business"})
	if err != nil {
		t.Fatal(err)
	}
	ticketB, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Owner ticket B", Type: "feature", Priority: "p2", Source: "business"})
	if err != nil {
		t.Fatal(err)
	}
	email := "ticket-product-all-" + uuid.NewString()[:8] + "@example.com"
	f := testutil.New(testPool, env.workspaceID, env.userID)
	userID := f.User(t, "Product All Viewer", email)
	member, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: email, Role: RoleProduct})
	if err != nil {
		t.Fatalf("create product member: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE target_id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM public."user" WHERE id = $1::uuid`, userID)
	})
	product, err := env.svc.Authenticate(ctx, userID)
	if err != nil {
		t.Fatalf("authenticate product: %v", err)
	}
	items, _, err := env.svc.ListTickets(ctx, product, TicketFilters{Limit: 100})
	if err != nil {
		t.Fatalf("list tickets as product: %v", err)
	}
	seen := map[string]bool{}
	for _, item := range items {
		seen[item.ID] = true
	}
	if !seen[ticketA.ID] || !seen[ticketB.ID] {
		t.Fatalf("product role should see tickets from all projects: %+v", items)
	}
	if _, err := env.svc.GetTicket(ctx, product, ticketA.ID); err != nil {
		t.Fatalf("product get ticket: %v", err)
	}
	projects, err := env.svc.ListProjects(ctx, product)
	if err != nil {
		t.Fatalf("list projects as product: %v", err)
	}
	projectIDs := map[string]bool{}
	for _, item := range projects {
		projectIDs[item.ID] = true
	}
	if !projectIDs[projectA] || !projectIDs[projectB] {
		t.Fatalf("product role should list all projects: %+v", projects)
	}
}

func TestProductManagerResponsibleProjectsResolveSystemOwners(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	suffix := uuid.NewString()[:8]
	projectA := env.fx.Project(t, "Responsible Project A "+suffix)
	projectB := env.fx.Project(t, "Responsible Project B "+suffix)
	email := "ticket-product-owner-" + suffix + "@example.com"
	f := testutil.New(testPool, env.workspaceID, env.userID)
	userID := f.User(t, "Responsible Product Owner", email)
	member, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: email, Role: RoleProduct, ProjectIDs: []string{projectA}})
	if err != nil {
		t.Fatalf("create product member: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE target_id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM public."user" WHERE id = $1::uuid`, userID)
	})
	if _, err := env.svc.Authenticate(ctx, userID); err != nil {
		t.Fatalf("authenticate product member: %v", err)
	}

	matchingOwners := func(systemID, systemName string) []SystemOwner {
		t.Helper()
		owners, err := env.svc.ListSystemOwners(ctx, env.owner, systemID, systemName)
		if err != nil {
			t.Fatalf("list system owners: %v", err)
		}
		var own []SystemOwner
		for _, owner := range owners {
			if owner.ID == member.ID {
				own = append(own, owner)
			}
		}
		return own
	}

	if got := matchingOwners("", "Responsible Project A "+suffix); len(got) != 1 || got[0].SystemID != projectA {
		t.Fatalf("bound project did not resolve product owner: %+v", got)
	}
	if got := matchingOwners("", "Responsible Project B "+suffix); len(got) != 0 {
		t.Fatalf("unbound project resolved product owner: %+v", got)
	}
	if got := matchingOwners(projectA, ""); len(got) != 1 || got[0].SystemID != projectA {
		t.Fatalf("bound project id did not resolve product owner: %+v", got)
	}
	if got := matchingOwners(projectB, ""); len(got) != 0 {
		t.Fatalf("unbound project id resolved product owner: %+v", got)
	}

	if _, err := env.svc.UpdateMember(ctx, env.owner, member.ID, MemberPatch{ProjectIDs: &[]string{projectA, projectB}}); err != nil {
		t.Fatalf("update responsible projects: %v", err)
	}
	got := matchingOwners("", "")
	seen := map[string]bool{}
	for _, owner := range got {
		seen[owner.SystemID] = true
	}
	if len(got) != 2 || !seen[projectA] || !seen[projectB] {
		t.Fatalf("responsible projects not all returned: %+v", got)
	}

	if _, err := env.svc.UpdateMember(ctx, env.owner, member.ID, MemberPatch{ProjectIDs: &[]string{projectB}}); err != nil {
		t.Fatalf("replace responsible projects: %v", err)
	}
	if got := matchingOwners("", "Responsible Project A "+suffix); len(got) != 0 {
		t.Fatalf("removed responsible project still resolves owner: %+v", got)
	}
	if got := matchingOwners("", "Responsible Project B "+suffix); len(got) != 1 || got[0].SystemID != projectB {
		t.Fatalf("remaining responsible project did not resolve owner: %+v", got)
	}
}

func TestProjectOwnerPriorityAndFallback(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	suffix := uuid.NewString()[:8]
	project := env.fx.Project(t, "Owner Priority Project "+suffix)
	otherProject := env.fx.Project(t, "Owner Priority Other "+suffix)
	emailA := "ticket-owner-a-" + suffix + "@example.com"
	emailB := "ticket-owner-b-" + suffix + "@example.com"
	fA := testutil.New(testPool, env.workspaceID, env.userID)
	userA := fA.User(t, "Owner Priority A", emailA)
	fB := testutil.New(testPool, env.workspaceID, env.userID)
	userB := fB.User(t, "Owner Priority B", emailB)
	memberA, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: emailA, Role: RoleProduct, ProjectIDs: []string{otherProject, project}})
	if err != nil {
		t.Fatalf("create first product member: %v", err)
	}
	memberB, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: emailB, Role: RoleProduct, ProjectIDs: []string{project}})
	if err != nil {
		t.Fatalf("create second product member: %v", err)
	}
	t.Cleanup(func() {
		for _, id := range []string{memberA.ID, memberB.ID} {
			_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE target_id = $1::uuid`, id)
			_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, id)
			_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, id)
		}
		_, _ = testPool.Exec(ctx, `DELETE FROM public."user" WHERE id = ANY($1::uuid[])`, []string{userA, userB})
	})

	ownersForProject := func() []SystemOwner {
		t.Helper()
		owners, err := env.svc.ListSystemOwners(ctx, env.owner, project, "")
		if err != nil {
			t.Fatalf("list system owners: %v", err)
		}
		var out []SystemOwner
		for _, owner := range owners {
			if owner.SystemID == project {
				out = append(out, owner)
			}
		}
		return out
	}

	// B ranks this project first (position 0), A ranks it second; B must win
	// even though A joined the ticket system earlier.
	if got := ownersForProject(); len(got) != 1 || got[0].ID != memberB.ID {
		t.Fatalf("first-position owner should win, got %+v", got)
	}
	// Suspending the first-position owner falls back to the next-ranked owner.
	suspended := "suspended"
	if _, err := env.svc.UpdateMember(ctx, env.owner, memberB.ID, MemberPatch{Status: &suspended}); err != nil {
		t.Fatalf("suspend first owner: %v", err)
	}
	if got := ownersForProject(); len(got) != 1 || got[0].ID != memberA.ID {
		t.Fatalf("fallback owner after suspension = %+v, want %s", got, memberA.ID)
	}

	// Manual ticket creation with a selected project uses the same owner.
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		ProjectID: project,
		Title:     "Manual project owner ticket",
		Type:      "feature",
		Priority:  "p2",
		Source:    "business",
	})
	if err != nil {
		t.Fatalf("create ticket with project owner: %v", err)
	}
	if ticket.AssigneeType != "member" || ticket.AssigneeMemberID != memberA.ID {
		t.Fatalf("manual ticket assignee = type %q member %q, want %s", ticket.AssigneeType, ticket.AssigneeMemberID, memberA.ID)
	}
}

func TestCreateTicketWithProject(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	projectID := env.fx.Project(t, "Create Direct Project")
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		ProjectID: projectID,
		Title:     "Direct project ticket",
		Type:      "feature",
		Priority:  "p2",
		Source:    "business",
	})
	if err != nil {
		t.Fatalf("create ticket with project: %v", err)
	}
	if ticket.ProjectID != projectID {
		t.Fatalf("project id = %q, want %q", ticket.ProjectID, projectID)
	}
	loaded, err := env.svc.GetTicket(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatalf("get ticket: %v", err)
	}
	if loaded.ProjectID != projectID || len(loaded.ProjectIDs) == 0 || loaded.ProjectIDs[0] != projectID {
		t.Fatalf("loaded project fields = %+v", loaded)
	}
	items, total, err := env.svc.ListTickets(ctx, env.owner, TicketFilters{ProjectID: projectID, Limit: 10})
	if err != nil || total != 1 || len(items) != 1 || items[0].ID != ticket.ID {
		t.Fatalf("project filter missed direct-project ticket: total=%d items=%+v err=%v", total, items, err)
	}
}

func TestTicketContentEditOnlyByReporterWhilePending(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()

	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Original title", Description: "Original description", Type: "feature", Priority: "p1", Source: "product"})
	if err != nil {
		t.Fatalf("create ticket: %v", err)
	}

	// Reporter can edit content while pending; stale revisions still conflict.
	title := "Updated title"
	staleRevision := ticket.Revision - 1
	if staleRevision == ticket.Revision {
		staleRevision = ticket.Revision + 1
	}
	if _, err := env.svc.UpdateTicket(ctx, env.owner, ticket.ID, UpdateTicketInput{Title: &title, Revision: &staleRevision}); err == nil {
		t.Fatal("update with stale revision should conflict")
	}
	fresh, err := env.svc.GetTicket(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatal(err)
	}
	badType := "tech_debt"
	if _, err := env.svc.UpdateTicket(ctx, env.owner, ticket.ID, UpdateTicketInput{Type: &badType, Revision: &fresh.Revision}); err == nil {
		t.Fatal("expected update to reject ticket type for source")
	}
	updated, err := env.svc.UpdateTicket(ctx, env.owner, ticket.ID, UpdateTicketInput{Title: &title, Revision: &fresh.Revision})
	if err != nil || updated.Title != title {
		t.Fatalf("reporter update while pending: ticket=%+v err=%v", updated, err)
	}

	// Another admin member can view the ticket but cannot edit its content.
	email2 := "ticket-edit-admin-" + uuid.NewString()[:8] + "@example.com"
	f2 := testutil.New(testPool, env.workspaceID, env.userID)
	user2 := f2.User(t, "Other Ticket Admin", email2)
	member2, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: email2, Role: RoleAdmin})
	if err != nil {
		t.Fatalf("create second admin: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE target_id = $1::uuid`, member2.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, member2.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, member2.ID)
	})
	other, err := env.svc.Authenticate(ctx, user2)
	if err != nil {
		t.Fatalf("authenticate second admin: %v", err)
	}
	otherTitle := "Hijacked title"
	_, err = env.svc.UpdateTicket(ctx, other, ticket.ID, UpdateTicketInput{Title: &otherTitle})
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Code != "ticket_edit_forbidden" || apiErr.Status != http.StatusForbidden {
		t.Fatalf("non-reporter content update error = %v, want ticket_edit_forbidden", err)
	}

	// After acceptance, even the reporter cannot change content anymore.
	if _, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusAccepted}); err != nil {
		t.Fatalf("accept ticket: %v", err)
	}
	description := "Changed after acceptance"
	_, err = env.svc.UpdateTicket(ctx, env.owner, ticket.ID, UpdateTicketInput{Description: &description})
	apiErr = nil
	if !errors.As(err, &apiErr) || apiErr.Code != "ticket_edit_locked" || apiErr.Status != http.StatusConflict {
		t.Fatalf("reporter accepted-ticket update error = %v, want ticket_edit_locked", err)
	}

	// Review workflow fields remain available to reviewers with review_ticket.
	isCore := true
	reviewed, err := env.svc.UpdateTicket(ctx, other, ticket.ID, UpdateTicketInput{IsCore: &isCore})
	if err != nil || !reviewed.IsCore {
		t.Fatalf("reviewer core flag update: ticket=%+v err=%v", reviewed, err)
	}
	note := "Accepted by reviewer"
	reviewed, err = env.svc.UpdateTicket(ctx, other, ticket.ID, UpdateTicketInput{AcceptanceFeedback: &note})
	if err != nil || reviewed.AcceptanceFeedback != note {
		t.Fatalf("reviewer acceptance note update: ticket=%+v err=%v", reviewed, err)
	}
}

func TestPendingTicketAssignmentEditableByReviewers(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	projectB := env.fx.Project(t, "Triage Target Project")

	f2 := testutil.New(testPool, env.workspaceID, env.userID)
	productEmail := "ticket-triage-product-" + uuid.NewString()[:8] + "@example.com"
	productUser := f2.User(t, "Ticket Product Reviewer", productEmail)
	productMember, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: productEmail, Role: RoleProduct})
	if err != nil {
		t.Fatalf("create product reviewer: %v", err)
	}
	devEmail := "ticket-triage-dev-" + uuid.NewString()[:8] + "@example.com"
	devUser := f2.User(t, "Ticket Developer", devEmail)
	devMember, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: devEmail, Role: RoleDeveloper, ProjectIDs: []string{projectB}})
	if err != nil {
		t.Fatalf("create developer: %v", err)
	}
	t.Cleanup(func() {
		for _, id := range []string{productMember.ID, devMember.ID} {
			_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE target_id = $1::uuid`, id)
			_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, id)
			_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, id)
		}
	})

	product, err := env.svc.Authenticate(ctx, productUser)
	if err != nil {
		t.Fatalf("authenticate product reviewer: %v", err)
	}
	developer, err := env.svc.Authenticate(ctx, devUser)
	if err != nil {
		t.Fatalf("authenticate developer: %v", err)
	}
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Triage ticket", Type: "feature", Priority: "p1", Source: "product"})
	if err != nil {
		t.Fatalf("create ticket: %v", err)
	}

	memberType := "member"
	updated, err := env.svc.UpdateTicket(ctx, product, ticket.ID, UpdateTicketInput{
		ProjectID:        &projectB,
		AssigneeType:     &memberType,
		AssigneeMemberID: &env.member.ID,
	})
	if err != nil || updated.ProjectID != projectB || updated.AssigneeMemberID != env.member.ID {
		t.Fatalf("product reviewer pending assignment update: ticket=%+v err=%v", updated, err)
	}

	noneType := "none"
	_, err = env.svc.UpdateTicket(ctx, developer, ticket.ID, UpdateTicketInput{AssigneeType: &noneType})
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Code != "permission_denied" || apiErr.Status != http.StatusForbidden {
		t.Fatalf("developer assignment update error = %v, want permission_denied", err)
	}

	if _, err := env.svc.TransitionTicket(ctx, product, ticket.ID, TransitionInput{To: TicketStatusAccepted}); err != nil {
		t.Fatalf("accept ticket: %v", err)
	}
	_, err = env.svc.UpdateTicket(ctx, product, ticket.ID, UpdateTicketInput{AssigneeType: &noneType})
	apiErr = nil
	if !errors.As(err, &apiErr) || apiErr.Code != "ticket_edit_locked" || apiErr.Status != http.StatusConflict {
		t.Fatalf("accepted-ticket assignment update error = %v, want ticket_edit_locked", err)
	}
}

func TestMessagesTimelineAndPermissionMatrix(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Comment ticket", Type: "bug", Priority: "p2", Source: "customer"})
	if err != nil {
		t.Fatal(err)
	}
	msg, err := env.svc.CreateMessage(ctx, env.owner, ticket.ID, MessageInput{Body: "hello"})
	if err != nil {
		t.Fatal(err)
	}
	pinned := true
	pinnedMsg, err := env.svc.UpdateMessage(ctx, env.owner, msg.ID, UpdateMessageInput{Pinned: &pinned})
	if err != nil || !pinnedMsg.Pinned || pinnedMsg.Resolved {
		t.Fatalf("pin message: msg=%+v err=%v", pinnedMsg, err)
	}
	resolved := true
	resolvedMsg, err := env.svc.UpdateMessage(ctx, env.owner, msg.ID, UpdateMessageInput{Resolved: &resolved})
	if err != nil || !resolvedMsg.Pinned || !resolvedMsg.Resolved {
		t.Fatalf("resolve message: msg=%+v err=%v", resolvedMsg, err)
	}
	editedBody := "edited hello"
	editedMsg, err := env.svc.UpdateMessage(ctx, env.owner, msg.ID, UpdateMessageInput{Body: &editedBody})
	if err != nil || editedMsg.Body != editedBody || !editedMsg.Pinned || !editedMsg.Resolved {
		t.Fatalf("edit message: msg=%+v err=%v", editedMsg, err)
	}
	persisted, err := env.svc.store.GetMessage(ctx, msg.ID)
	if err != nil || !persisted.Pinned || !persisted.Resolved || persisted.Body != editedBody {
		t.Fatalf("message flags did not persist: msg=%+v err=%v", persisted, err)
	}
	if err := env.svc.DeleteMessage(ctx, env.owner, msg.ID); err != nil {
		t.Fatal(err)
	}
	messages, activities, err := env.svc.Timeline(ctx, env.owner, ticket.TicketNumber, "all")
	if err != nil {
		t.Fatal(err)
	}
	if len(messages) != 0 || len(activities) < 2 {
		t.Fatalf("unexpected timeline messages=%d activities=%d", len(messages), len(activities))
	}
	if _, err := env.svc.SetPermission(ctx, env.owner, PermissionUpdate{Role: RoleOwner, Permission: PermManageMembers, Enabled: false}); err == nil {
		t.Fatal("owner permissions must be immutable")
	}
	projectID := env.fx.Project(t, "Perm Project")
	matrix, err := env.svc.SetPermission(ctx, env.owner, PermissionUpdate{ProjectID: projectID, Role: RoleViewer, Permission: PermSubmitTicket, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if !matrix[RoleViewer][PermSubmitTicket] {
		t.Fatal("project override not applied")
	}
}

func mustWorkspaceSlug(t *testing.T, workspaceID string) string {
	var slug string
	if err := testPool.QueryRow(context.Background(), `SELECT slug FROM public.workspace WHERE id = $1::uuid`, workspaceID).Scan(&slug); err != nil {
		t.Fatal(err)
	}
	return slug
}

func TestMessageReactionPersistence(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Reaction ticket", Type: "feature", Priority: "p2", Source: "product"})
	if err != nil {
		t.Fatal(err)
	}
	msg, err := env.svc.CreateMessage(ctx, env.owner, ticket.ID, MessageInput{Body: "react to me"})
	if err != nil {
		t.Fatal(err)
	}
	reactions, err := env.svc.SetMessageReaction(ctx, env.owner, msg.ID, "👍", true)
	if err != nil || len(reactions) != 1 || reactions[0].Emoji != "👍" || reactions[0].Count != 1 || !reactions[0].Reacted {
		t.Fatalf("add reaction: reactions=%+v err=%v", reactions, err)
	}
	// Idempotent re-add must not double-count.
	reactions, err = env.svc.SetMessageReaction(ctx, env.owner, msg.ID, "👍", true)
	if err != nil || len(reactions) != 1 || reactions[0].Count != 1 {
		t.Fatalf("idempotent add: reactions=%+v err=%v", reactions, err)
	}
	messages, _, err := env.svc.Timeline(ctx, env.owner, ticket.ID, "comments")
	if err != nil || len(messages) != 1 || len(messages[0].Reactions) != 1 || !messages[0].Reactions[0].Reacted || messages[0].Reactions[0].Count != 1 {
		t.Fatalf("timeline reactions: messages=%+v err=%v", messages, err)
	}
	reactions, err = env.svc.SetMessageReaction(ctx, env.owner, msg.ID, "👍", false)
	if err != nil || len(reactions) != 0 {
		t.Fatalf("remove reaction: reactions=%+v err=%v", reactions, err)
	}
}

func TestHandlerAuthAndTicketAPI(t *testing.T) {
	env := newTestEnv(t)
	router := chi.NewRouter()
	h := NewHandler(Deps{Pool: testPool})
	// The core router supplies X-User-ID after middleware.Auth. This test
	// wraps the ticket routes with the same header contract.
	router.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			r.Header.Set("X-User-ID", env.userID)
			next.ServeHTTP(w, r)
		})
	})
	RegisterRoutes(router, h)
	body, _ := json.Marshal(map[string]any{"title": "API ticket", "type": "task", "priority": "p3", "source": "developer"})
	req := httptest.NewRequest(http.MethodPost, "/api/tickets/v1/tickets", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create via handler: status=%d body=%s", rec.Code, rec.Body.String())
	}
	var created Ticket
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	req = httptest.NewRequest(http.MethodGet, "/api/tickets/v1/me", nil)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("me: status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestTicketSubscriptionStateAndToggle(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Subscribed ticket", Type: "feature", Priority: "p2", Source: "product"})
	if err != nil {
		t.Fatal(err)
	}
	got, err := env.svc.GetTicket(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !got.IsSubscribed || len(got.Subscribers) != 1 || got.Subscribers[0].MemberID != env.member.ID {
		t.Fatalf("creator should be subscribed: %+v", got)
	}
	state, err := env.svc.SetSubscription(ctx, env.owner, ticket.ID, "", false)
	if err != nil {
		t.Fatal(err)
	}
	if state.IsSubscribed || len(state.Subscribers) != 0 {
		t.Fatalf("unsubscribe failed: %+v", state)
	}
	state, err = env.svc.SetSubscription(ctx, env.owner, ticket.ID, "", true)
	if err != nil {
		t.Fatal(err)
	}
	if !state.IsSubscribed || len(state.Subscribers) != 1 || state.Subscribers[0].Name != env.member.Name {
		t.Fatalf("resubscribe failed: %+v", state)
	}
	email2 := fmt.Sprintf("ticket-subscriber-%s@example.com", uuid.NewString()[:8])
	f2 := testutil.New(testPool, env.workspaceID, env.userID)
	user2 := f2.User(t, "Ticket Test Subscriber Two", email2)
	member2, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: email2, Role: RoleProduct})
	if err != nil {
		t.Fatalf("create second member: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_subscriber WHERE member_id = $1::uuid`, member2.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, member2.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM public."user" WHERE id = $1::uuid`, user2)
	})
	state, err = env.svc.SetSubscription(ctx, env.owner, ticket.ID, member2.ID, true)
	if err != nil {
		t.Fatalf("subscribe other member: %v", err)
	}
	if len(state.Subscribers) != 2 || !state.IsSubscribed {
		t.Fatalf("expected two subscribers and owner still subscribed: %+v", state)
	}
	state, err = env.svc.SetSubscription(ctx, env.owner, ticket.ID, member2.ID, false)
	if err != nil {
		t.Fatalf("unsubscribe other member: %v", err)
	}
	if len(state.Subscribers) != 1 || !state.IsSubscribed {
		t.Fatalf("expected only owner subscriber: %+v", state)
	}
}

func isolateTicketAgentSettings(t *testing.T, env *testEnv) {
	t.Helper()
	ctx := context.Background()
	prev, err := env.svc.store.GetTicketSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		for _, key := range []string{SettingAgentWorkspaceID, SettingAgentAllowlist, SettingAgentActorUserID, SettingDefaultAgentID, SettingRequirementCollectorAgentID} {
			if raw, ok := prev[key]; ok {
				var value any
				_ = json.Unmarshal(raw, &value)
				_ = env.svc.store.UpsertTicketSetting(ctx, key, value, "")
			} else {
				_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_setting WHERE key = $1`, key)
			}
		}
	})
	if err := env.svc.store.UpsertTicketSetting(ctx, SettingAgentWorkspaceID, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := env.svc.store.UpsertTicketSetting(ctx, SettingAgentAllowlist, []string{}, ""); err != nil {
		t.Fatal(err)
	}
	if err := env.svc.store.UpsertTicketSetting(ctx, SettingAgentActorUserID, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := env.svc.store.UpsertTicketSetting(ctx, SettingDefaultAgentID, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := env.svc.store.UpsertTicketSetting(ctx, SettingRequirementCollectorAgentID, "", ""); err != nil {
		t.Fatal(err)
	}
}

func TestAgentSettingsConfigPersistence(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	isolateTicketAgentSettings(t, env)

	initial, err := env.svc.GetAgentSettings(ctx, env.owner)
	if err != nil {
		t.Fatal(err)
	}
	if initial.WorkspaceID != "" || len(initial.Allowlist) != 0 || !initial.CanManage {
		t.Fatalf("unexpected initial agent settings: %+v", initial)
	}
	saved, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID: env.workspaceID,
		ActorUserID: env.userID,
		Allowlist:   []string{},
	})
	if err != nil {
		t.Fatalf("save agent settings: %v", err)
	}
	if saved.WorkspaceID != env.workspaceID || saved.ActorUserID != env.userID || saved.WorkspaceName == "" || len(saved.Allowlist) != 0 {
		t.Fatalf("unexpected saved settings: %+v", saved)
	}
	if len(saved.Members) == 0 {
		t.Fatalf("expected workspace members in settings response: %+v", saved)
	}
	agentID := env.fx.Agent(t, "需求澄清专家", "")
	t.Cleanup(func() { _, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, agentID) })
	withAgent, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID:                 env.workspaceID,
		ActorUserID:                 env.userID,
		Allowlist:                   []string{agentID},
		DefaultAgentID:              agentID,
		RequirementCollectorAgentID: agentID,
	})
	if err != nil || len(withAgent.Allowlist) != 1 || withAgent.Allowlist[0] != agentID || withAgent.DefaultAgentID != agentID || withAgent.RequirementCollectorAgentID != agentID {
		t.Fatalf("save allowlist, default and collector agent: %+v err=%v", withAgent, err)
	}
	if len(withAgent.Agents) == 0 || withAgent.Agents[0].Name != "需求澄清专家" {
		t.Fatalf("expected workspace agents in settings response: %+v", withAgent)
	}
	otherAgentID := env.fx.Agent(t, "业务咖", "")
	t.Cleanup(func() { _, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, otherAgentID) })
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID:    env.workspaceID,
		ActorUserID:    env.userID,
		Allowlist:      []string{agentID},
		DefaultAgentID: otherAgentID,
	}); err == nil {
		t.Fatal("expected default agent outside allowlist to be rejected")
	}
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID:                 env.workspaceID,
		ActorUserID:                 env.userID,
		Allowlist:                   []string{agentID},
		RequirementCollectorAgentID: otherAgentID,
	}); err == nil {
		t.Fatal("expected requirement collector agent outside allowlist to be rejected")
	}
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID: env.workspaceID,
		ActorUserID: env.userID,
		Allowlist:   []string{agentID},
	}); err != nil {
		t.Fatalf("clear default agent while keeping allowlist: %v", err)
	}
	clearedDefault, err := env.svc.GetAgentSettings(ctx, env.owner)
	if err != nil || clearedDefault.DefaultAgentID != "" || clearedDefault.RequirementCollectorAgentID != "" || len(clearedDefault.Allowlist) != 1 {
		t.Fatalf("default and collector agents did not clear: %+v err=%v", clearedDefault, err)
	}
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID: env.workspaceID,
		ActorUserID: env.userID,
		Allowlist:   []string{},
	}); err != nil {
		t.Fatalf("clear allowlist: %v", err)
	}
	reloaded, err := env.svc.GetAgentSettings(ctx, env.owner)
	if err != nil || reloaded.WorkspaceID != env.workspaceID || reloaded.ActorUserID != env.userID || reloaded.DefaultAgentID != "" || reloaded.RequirementCollectorAgentID != "" {
		t.Fatalf("settings did not persist: %+v err=%v", reloaded, err)
	}
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID: env.workspaceID,
		Allowlist:   []string{uuid.NewString()},
	}); err == nil {
		t.Fatal("expected unknown allowlist agent to be rejected")
	}
	cleared, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{})
	if err != nil || cleared.WorkspaceID != "" || cleared.ActorUserID != "" || len(cleared.Allowlist) != 0 || cleared.DefaultAgentID != "" || cleared.RequirementCollectorAgentID != "" {
		t.Fatalf("clear settings: %+v err=%v", cleared, err)
	}
}

func TestTicketDiscussionThread(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	isolateTicketAgentSettings(t, env)
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Discuss ticket", Type: "feature", Priority: "p2", Source: "business"})
	if err != nil {
		t.Fatal(err)
	}
	state, err := env.svc.PostDiscussionMessage(ctx, env.owner, ticket.ID, DiscussionPostInput{Body: "first note"})
	if err != nil || len(state.Items) != 1 || state.Items[0].Body != "first note" || state.Items[0].AuthorType != "member" {
		t.Fatalf("post discussion message: %+v err=%v", state, err)
	}
	state, err = env.svc.PostDiscussionMessage(ctx, env.owner, ticket.ID, DiscussionPostInput{Body: "second note", AgentID: uuid.NewString()})
	if err == nil {
		t.Fatal("expected agent trigger without workspace configuration to fail")
	}
	state, err = env.svc.GetDiscussion(ctx, env.owner, ticket.ID)
	if err != nil || state.Configured || len(state.Items) != 1 {
		t.Fatalf("get discussion: %+v err=%v", state, err)
	}
	if _, err := env.svc.PostDiscussionMessage(ctx, env.owner, ticket.ID, DiscussionPostInput{Body: "   "}); err == nil {
		t.Fatal("expected empty discussion message to be rejected")
	}
	agentID := env.fx.Agent(t, "需求澄清专家", "")
	t.Cleanup(func() { _, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, agentID) })
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID: env.workspaceID,
		ActorUserID: env.userID,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := env.svc.PostDiscussionMessage(ctx, env.owner, ticket.ID, DiscussionPostInput{Body: "ask agent", AgentID: agentID}); err == nil {
		t.Fatal("expected agent without runtime to be rejected")
	}
	state, err = env.svc.GetDiscussion(ctx, env.owner, ticket.ID)
	if err != nil || len(state.Agents) != 1 || state.Agents[0].ID != agentID {
		t.Fatalf("discussion agents: %+v err=%v", state, err)
	}
}

func TestTicketDiscussionAgentChatEnqueueAndReply(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	isolateTicketAgentSettings(t, env)
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Agent chat ticket", Type: "feature", Priority: "p2", Source: "business"})
	if err != nil {
		t.Fatal(err)
	}
	runtimeID := env.fx.Runtime(t, "ticket-test-runtime")
	agentID := env.fx.Agent(t, "需求澄清专家", runtimeID)
	t.Cleanup(func() { _, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, agentID) })
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID: env.workspaceID,
		ActorUserID: env.userID,
		Allowlist:   []string{agentID},
	}); err != nil {
		t.Fatal(err)
	}
	env.svc.taskSvc = service.NewTaskService(env.svc.queries, testPool, nil, events.New())

	state, err := env.svc.PostDiscussionMessage(ctx, env.owner, ticket.ID, DiscussionPostInput{Body: "请帮我澄清这个需求", AgentID: agentID})
	if err != nil {
		t.Fatalf("post agent discussion: %v", err)
	}
	if len(state.Items) != 2 || state.Items[0].Status != "complete" || state.Items[1].Status != "pending" || state.Items[1].AuthorType != "agent" {
		t.Fatalf("unexpected discussion after trigger: %+v", state.Items)
	}
	run, err := env.svc.store.ListPendingTicketAgentRuns(ctx, ticket.ID)
	if err != nil || len(run) != 1 || run[0].ChatTaskID == "" {
		t.Fatalf("agent run not created: %+v err=%v", run, err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM agent_task_queue WHERE id = $1::uuid`, run[0].ChatTaskID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_message WHERE chat_session_id = $1::uuid`, run[0].ChatSessionID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_session WHERE id = $1::uuid`, run[0].ChatSessionID)
	})
	// Live transcript chunks stream into the pending reply; tool/thinking
	// frames reset the trailing answer segment.
	if !env.svc.isAgentStreamTracked(run[0].ChatTaskID) {
		t.Fatal("expected ticket agent chat task to be tracked for streaming")
	}
	streamBodyExpectation := ""
	stream := func(msgType, content string) {
		env.svc.handleAgentTaskMessage(ctx, protocol.TaskMessagePayload{
			TaskID:  run[0].ChatTaskID,
			Type:    msgType,
			Content: content,
		})
		state, err := env.svc.GetDiscussion(ctx, env.owner, ticket.ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(state.Items) != 2 || state.Items[1].Status != "pending" {
			t.Fatalf("unexpected discussion while streaming: %+v", state.Items)
		}
		if got := state.Items[1].Body; got != streamBodyExpectation {
			t.Fatalf("streamed body = %q, want %q", got, streamBodyExpectation)
		}
	}
	stream("thinking", "内部思考")
	streamBodyExpectation = "请补充"
	stream("text", "请补充")
	streamBodyExpectation = "请补充目标用户"
	stream("text", "目标用户")
	streamBodyExpectation = ""
	stream("tool_use", "")
	streamBodyExpectation = "请补充目标用户和验收标准。"
	stream("text", "请补充目标用户和验收标准。")
	// Simulate daemon completion: terminal task row + assistant chat message.
	if _, err := testPool.Exec(ctx, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1::uuid`, run[0].ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO chat_message (chat_session_id, role, content, task_id) VALUES ($1::uuid, 'assistant', $2, $3::uuid)`,
		run[0].ChatSessionID, "请补充目标用户和验收标准。", run[0].ChatTaskID); err != nil {
		t.Fatal(err)
	}
	state, err = env.svc.GetDiscussion(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Items) != 2 || state.Items[1].Status != "complete" || state.Items[1].Body != "请补充目标用户和验收标准。" {
		t.Fatalf("agent reply not reconciled: %+v", state.Items)
	}
	if env.svc.isAgentStreamTracked(run[0].ChatTaskID) {
		t.Fatal("expected completed ticket agent stream to be untracked")
	}
}

func TestTicketCollectionAgentChatAndCommit(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	isolateTicketAgentSettings(t, env)

	empty, err := env.svc.GetOrCreateCollectionSession(ctx, env.owner)
	if err != nil {
		t.Fatalf("get unconfigured collection: %v", err)
	}
	if empty.Configured || empty.ErrorCode != "requirement_collector_not_configured" || len(empty.Items) != 0 {
		t.Fatalf("unexpected unconfigured collection state: %+v", empty)
	}

	runtimeID := env.fx.Runtime(t, "ticket-collection-runtime")
	agentID := env.fx.Agent(t, "需求收集专员", runtimeID)
	t.Cleanup(func() { _, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, agentID) })
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID:                 env.workspaceID,
		ActorUserID:                 env.userID,
		Allowlist:                   []string{agentID},
		RequirementCollectorAgentID: agentID,
	}); err != nil {
		t.Fatal(err)
	}
	env.svc.taskSvc = service.NewTaskService(env.svc.queries, testPool, nil, events.New())

	state, err := env.svc.GetOrCreateCollectionSession(ctx, env.owner)
	if err != nil {
		t.Fatalf("get configured collection: %v", err)
	}
	if !state.Configured || state.Session == nil || state.Session.Status != "active" || state.Agent == nil || state.Agent.ID != agentID || state.Agent.Name != "需求收集专员" {
		t.Fatalf("unexpected collection state: %+v", state)
	}
	sessionID := state.Session.ID

	state, err = env.svc.PostCollectionMessage(ctx, env.owner, sessionID, CollectionMessageInput{Body: "想做一个需求收集对话创建工单的功能"})
	if err != nil {
		t.Fatalf("post collection message: %v", err)
	}
	if len(state.Items) != 2 || state.Items[0].Status != "complete" || state.Items[0].AuthorType != "member" || state.Items[1].Status != "pending" || state.Items[1].AuthorType != "agent" || state.Items[1].AuthorAgentID != agentID {
		t.Fatalf("unexpected collection after post: %+v", state.Items)
	}
	runs, err := env.svc.store.ListPendingCollectionRuns(ctx, sessionID)
	if err != nil || len(runs) != 1 || runs[0].ChatTaskID == "" || runs[0].ReplyMessageID != state.Items[1].ID {
		t.Fatalf("collection run not created: %+v err=%v", runs, err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM agent_task_queue WHERE id = $1::uuid`, runs[0].ChatTaskID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_message WHERE chat_session_id = $1::uuid`, runs[0].ChatSessionID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_session WHERE id = $1::uuid`, runs[0].ChatSessionID)
	})
	if !env.svc.isAgentStreamTracked(runs[0].ChatTaskID) {
		t.Fatal("expected collection agent task to be streamed")
	}
	if _, err := env.svc.PostCollectionMessage(ctx, env.owner, sessionID, CollectionMessageInput{Body: "另一条消息"}); err == nil {
		t.Fatal("expected posting while collection reply is pending to be rejected")
	}
	env.svc.handleAgentTaskMessage(ctx, protocol.TaskMessagePayload{TaskID: runs[0].ChatTaskID, Type: "text", Content: "请补充目标用户"})
	state, err = env.svc.GetCollectionSession(ctx, env.owner, sessionID)
	if err != nil {
		t.Fatal(err)
	}
	if state.Items[1].Body != "请补充目标用户" || state.Items[1].Status != "pending" {
		t.Fatalf("streamed collection reply not applied: %+v", state.Items[1])
	}
	if _, err := testPool.Exec(ctx, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1::uuid`, runs[0].ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO chat_message (chat_session_id, role, content, task_id, quick_actions) VALUES ($1::uuid, 'assistant', $2, $3::uuid, $4::jsonb)`,
		runs[0].ChatSessionID, "请补充目标用户和验收标准。", runs[0].ChatTaskID, `[{"label":"Follow up","prompt":"Follow up","primary":true}]`); err != nil {
		t.Fatal(err)
	}
	state, err = env.svc.GetCollectionSession(ctx, env.owner, sessionID)
	if err != nil {
		t.Fatal(err)
	}
	if state.Items[1].Status != "complete" || state.Items[1].Body != "请补充目标用户和验收标准。" {
		t.Fatalf("collection reply not reconciled: %+v", state.Items[1])
	}
	if len(state.Items[1].QuickActions) != 1 || state.Items[1].QuickActions[0].Label != "Follow up" {
		t.Fatalf("collection quick actions not reconciled: %+v", state.Items[1].QuickActions)
	}
	if env.svc.isAgentStreamTracked(runs[0].ChatTaskID) {
		t.Fatal("expected completed collection stream to be untracked")
	}

	ticket, err := env.svc.CommitCollectionSession(ctx, env.owner, sessionID, CreateTicketInput{
		Title:       "需求收集创建的工单",
		Description: "",
		Type:        "feature",
		Priority:    "p2",
		Source:      "business",
	})
	if err != nil {
		t.Fatalf("commit collection: %v", err)
	}
	if ticket.ID == "" || ticket.Title != "需求收集创建的工单" || ticket.Description == "" || !strings.Contains(ticket.Description, "请补充目标用户和验收标准") {
		t.Fatalf("unexpected committed ticket: %+v", ticket)
	}
	committed, err := env.svc.GetCollectionSession(ctx, env.owner, sessionID)
	if err != nil || committed.Session == nil || committed.Session.Status != "committed" || committed.Session.TicketID != ticket.ID {
		t.Fatalf("collection session not marked committed: %+v err=%v", committed, err)
	}
	again, err := env.svc.CommitCollectionSession(ctx, env.owner, sessionID, CreateTicketInput{Title: "重复提交"})
	if err != nil || again.ID != ticket.ID {
		t.Fatalf("collection commit not idempotent: %+v err=%v", again, err)
	}

	reset, err := env.svc.ResetCollectionSession(ctx, env.owner, sessionID)
	if err != nil || reset.Session == nil || reset.Session.Status != "active" || reset.Session.ID == sessionID {
		t.Fatalf("reset collection: %+v err=%v", reset, err)
	}
	if len(reset.Items) != 0 {
		t.Fatalf("expected reset session to be empty: %+v", reset.Items)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_message WHERE chat_session_id = $1::uuid`, reset.Session.ChatSessionID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_session WHERE id = $1::uuid`, reset.Session.ChatSessionID)
	})
}

func TestCollectionConfirmMarkerStripping(t *testing.T) {
	cases := map[string]string{
		"summary\n[[TICKET_CONFIRMED]]":     "summary",
		"summary\n[[TICKET_CONF":            "summary",
		"summary [[TICKET_CONFIRMED]] done": "summary  done",
		"plain summary":                     "plain summary",
	}
	for input, want := range cases {
		if got := stripCollectionConfirmMarker(input); got != want {
			t.Errorf("stripCollectionConfirmMarker(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestTicketCollectionAgentConfirmedReplyAutoCreatesTicket(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	isolateTicketAgentSettings(t, env)
	runtimeID := env.fx.Runtime(t, "ticket-collection-auto-runtime")
	agentID := env.fx.Agent(t, "需求收集专员", runtimeID)
	t.Cleanup(func() { _, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, agentID) })
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID:                 env.workspaceID,
		ActorUserID:                 env.userID,
		Allowlist:                   []string{agentID},
		RequirementCollectorAgentID: agentID,
	}); err != nil {
		t.Fatal(err)
	}
	env.svc.taskSvc = service.NewTaskService(env.svc.queries, testPool, nil, events.New())
	state, err := env.svc.GetOrCreateCollectionSession(ctx, env.owner)
	if err != nil || state.Session == nil {
		t.Fatalf("get collection session: %+v err=%v", state, err)
	}
	sessionID := state.Session.ID
	if _, err := env.svc.PostCollectionMessage(ctx, env.owner, sessionID, CollectionMessageInput{Body: "智能刊登列表打开报 404"}); err != nil {
		t.Fatalf("post collection message: %v", err)
	}
	runs, err := env.svc.store.ListPendingCollectionRuns(ctx, sessionID)
	if err != nil || len(runs) != 1 || runs[0].ChatTaskID == "" {
		t.Fatalf("collection run not created: %+v err=%v", runs, err)
	}
	run := runs[0]
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM agent_task_queue WHERE id = $1::uuid`, run.ChatTaskID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_message WHERE chat_session_id = $1::uuid`, run.ChatSessionID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_session WHERE id = $1::uuid`, run.ChatSessionID)
	})
	summary := "标题：智能刊登列表页 404 异常修复\n\n核心诉求：打开智能刊登列表页报 404，无法查看数据\n期望达成效果：页面正常打开\n优先级：高\n[[TICKET_CONFIRMED]]"
	if _, err := testPool.Exec(ctx, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1::uuid`, run.ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO chat_message (chat_session_id, role, content, task_id) VALUES ($1::uuid, 'assistant', $2, $3::uuid)`,
		run.ChatSessionID, summary, run.ChatTaskID); err != nil {
		t.Fatal(err)
	}
	state, err = env.svc.GetCollectionSession(ctx, env.owner, sessionID)
	if err != nil {
		t.Fatalf("get collection state after confirmed reply: %v", err)
	}
	if state.Session == nil || state.Session.Status != "committed" || state.Session.TicketID == "" {
		t.Fatalf("expected collection session committed with ticket: %+v", state)
	}
	if len(state.Items) != 2 || state.Items[1].Status != "complete" || strings.Contains(state.Items[1].Body, collectionConfirmMarker) || !strings.Contains(state.Items[1].Body, "智能刊登列表页 404 异常修复") {
		t.Fatalf("unexpected confirmed reply message: %+v", state.Items)
	}
	ticket, err := env.svc.GetTicket(ctx, env.owner, state.Session.TicketID)
	if err != nil {
		t.Fatalf("load auto-created ticket: %v", err)
	}
	if ticket.Title != "智能刊登列表页 404 异常修复" || ticket.Description == "" || strings.Contains(ticket.Description, collectionConfirmMarker) || ticket.Priority != "p1" || ticket.ExpectedLaunchedAt == "" {
		t.Fatalf("unexpected auto-created ticket: %+v", ticket)
	}
	again, err := env.svc.GetCollectionSession(ctx, env.owner, sessionID)
	if err != nil || again.Session == nil || again.Session.TicketID != ticket.ID {
		t.Fatalf("auto-created ticket not persisted: %+v err=%v", again, err)
	}

	// The conversation stays open after creation; a follow-up confirmed summary
	// updates the existing ticket instead of creating a duplicate.
	if _, err := env.svc.PostCollectionMessage(ctx, env.owner, sessionID, CollectionMessageInput{Body: "请把优先级保持为高，并更新背景和上线时间"}); err != nil {
		t.Fatalf("post follow-up collection message: %v", err)
	}
	runs, err = env.svc.store.ListPendingCollectionRuns(ctx, sessionID)
	if err != nil || len(runs) != 1 || runs[0].ChatTaskID == "" {
		t.Fatalf("follow-up collection run not created: %+v err=%v", runs, err)
	}
	run2 := runs[0]
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM agent_task_queue WHERE id = $1::uuid`, run2.ChatTaskID)
	})
	var followUpPrompt string
	if err := testPool.QueryRow(ctx,
		`SELECT content FROM chat_message WHERE chat_session_id = $1::uuid AND role = 'user' ORDER BY created_at DESC, id DESC LIMIT 1`,
		run2.ChatSessionID).Scan(&followUpPrompt); err != nil {
		t.Fatalf("load follow-up prompt: %v", err)
	}
	if !strings.Contains(followUpPrompt, ticket.TicketNumber) || !strings.Contains(followUpPrompt, "update the existing ticket") {
		t.Fatalf("follow-up prompt missing existing-ticket context: %s", followUpPrompt)
	}
	updatedSummary := "标题：智能刊登列表页 404 异常修复（已更新）\n优先级：高\n期望上线时间：2027-01-15\n\n## 需求背景\n\n更新后的背景说明。\n\n## 影响范围\n\n- PC 端\n- 移动端\n\n[[TICKET_CONFIRMED]]"
	if _, err := testPool.Exec(ctx, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1::uuid`, run2.ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO chat_message (chat_session_id, role, content, task_id) VALUES ($1::uuid, 'assistant', $2, $3::uuid)`,
		run2.ChatSessionID, updatedSummary, run2.ChatTaskID); err != nil {
		t.Fatal(err)
	}
	updatedState, err := env.svc.GetCollectionSession(ctx, env.owner, sessionID)
	if err != nil {
		t.Fatalf("get collection state after follow-up: %v", err)
	}
	if updatedState.Session == nil || updatedState.Session.TicketID != ticket.ID {
		t.Fatalf("follow-up changed linked ticket: %+v", updatedState.Session)
	}
	updatedTicket, err := env.svc.GetTicket(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatalf("reload updated ticket: %v", err)
	}
	if updatedTicket.Title != "智能刊登列表页 404 异常修复（已更新）" ||
		updatedTicket.Priority != "p1" ||
		updatedTicket.ExpectedLaunchedAt != "2027-01-15" ||
		!strings.HasPrefix(updatedTicket.Description, "## 需求背景") ||
		!strings.Contains(updatedTicket.Description, "更新后的背景说明") ||
		!strings.Contains(updatedTicket.Description, "- 移动端") {
		t.Fatalf("follow-up summary did not update ticket: %+v", updatedTicket)
	}
}

func TestTicketCollectionAgentConfirmedReplyFillsTicketProject(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	isolateTicketAgentSettings(t, env)
	suffix := uuid.NewString()[:8]
	titleA := "Collection Project A " + suffix
	titleB := "Collection Project B " + suffix
	projectA := env.fx.Project(t, titleA)
	projectB := env.fx.Project(t, titleB)
	email := "ticket-collection-owner-" + suffix + "@example.com"
	fxUser := testutil.New(testPool, env.workspaceID, env.userID)
	userID := fxUser.User(t, "Collection Owner "+suffix, email)
	member, err := env.svc.CreateMember(ctx, env.owner, MemberInput{
		Email:      email,
		Role:       RoleProduct,
		ProjectIDs: []string{projectA, projectB},
	})
	if err != nil {
		t.Fatalf("create product member: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE target_id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM public."user" WHERE id = $1::uuid`, userID)
	})

	runtimeID := env.fx.Runtime(t, "ticket-collection-project-runtime-"+suffix)
	agentID := env.fx.Agent(t, "需求收集专员 "+suffix, runtimeID)
	t.Cleanup(func() { _, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, agentID) })
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID:                 env.workspaceID,
		ActorUserID:                 env.userID,
		Allowlist:                   []string{agentID},
		RequirementCollectorAgentID: agentID,
	}); err != nil {
		t.Fatal(err)
	}
	env.svc.taskSvc = service.NewTaskService(env.svc.queries, testPool, nil, events.New())

	state, err := env.svc.GetOrCreateCollectionSession(ctx, env.owner)
	if err != nil || state.Session == nil {
		t.Fatalf("get collection session: %+v err=%v", state, err)
	}
	sessionID := state.Session.ID
	if _, err := env.svc.PostCollectionMessage(ctx, env.owner, sessionID, CollectionMessageInput{Body: "需要新增一个收集项目测试需求"}); err != nil {
		t.Fatalf("post collection message: %v", err)
	}
	runs, err := env.svc.store.ListPendingCollectionRuns(ctx, sessionID)
	if err != nil || len(runs) != 1 || runs[0].ChatTaskID == "" {
		t.Fatalf("collection run not created: %+v err=%v", runs, err)
	}
	run := runs[0]
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM agent_task_queue WHERE id = $1::uuid`, run.ChatTaskID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_message WHERE chat_session_id = $1::uuid`, run.ChatSessionID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_session WHERE id = $1::uuid`, run.ChatSessionID)
	})
	summary := fmt.Sprintf("标题：收集项目自动填充 %s\n所属系统：%s\n优先级：P1\n期望上线时间：2027-01-15\n\n## 需求背景\n\n自动创建时写入项目。\n\n[[TICKET_CONFIRMED]]", suffix, titleA)
	if _, err := testPool.Exec(ctx, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1::uuid`, run.ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO chat_message (chat_session_id, role, content, task_id) VALUES ($1::uuid, 'assistant', $2, $3::uuid)`,
		run.ChatSessionID, summary, run.ChatTaskID); err != nil {
		t.Fatal(err)
	}
	state, err = env.svc.GetCollectionSession(ctx, env.owner, sessionID)
	if err != nil || state.Session == nil || state.Session.TicketID == "" {
		t.Fatalf("collection session not committed: %+v err=%v", state, err)
	}
	ticket, err := env.svc.GetTicket(ctx, env.owner, state.Session.TicketID)
	if err != nil {
		t.Fatalf("load auto-created ticket: %v", err)
	}
	if ticket.ProjectID != projectA {
		t.Fatalf("auto-created ticket project = %q, want %q", ticket.ProjectID, projectA)
	}
	if ticket.AssigneeType != "member" || ticket.AssigneeMemberID != member.ID {
		t.Fatalf("auto-created ticket assignee = %q %q, want member %s", ticket.AssigneeType, ticket.AssigneeMemberID, member.ID)
	}

	if _, err := env.svc.PostCollectionMessage(ctx, env.owner, sessionID, CollectionMessageInput{Body: "改为 B 项目"}); err != nil {
		t.Fatalf("post follow-up message: %v", err)
	}
	runs, err = env.svc.store.ListPendingCollectionRuns(ctx, sessionID)
	if err != nil || len(runs) != 1 || runs[0].ChatTaskID == "" {
		t.Fatalf("follow-up run not created: %+v err=%v", runs, err)
	}
	run2 := runs[0]
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM agent_task_queue WHERE id = $1::uuid`, run2.ChatTaskID)
	})
	updatedSummary := fmt.Sprintf("标题：收集项目自动填充 %s\n所属系统：%s\n优先级：P1\n\n## 需求背景\n\n后续修改项目。\n\n[[TICKET_CONFIRMED]]", suffix, titleB)
	if _, err := testPool.Exec(ctx, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1::uuid`, run2.ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO chat_message (chat_session_id, role, content, task_id) VALUES ($1::uuid, 'assistant', $2, $3::uuid)`,
		run2.ChatSessionID, updatedSummary, run2.ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := env.svc.GetCollectionSession(ctx, env.owner, sessionID); err != nil {
		t.Fatalf("reconcile follow-up: %v", err)
	}
	updated, err := env.svc.GetTicket(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatalf("reload updated ticket: %v", err)
	}
	if updated.ProjectID != projectB {
		t.Fatalf("updated ticket project = %q, want %q", updated.ProjectID, projectB)
	}
}

func TestListSurveyRecordsIncludesTicketOwnerAndAnswers(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	suffix := uuid.NewString()[:8]
	answeredTicket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "Answered survey ticket " + suffix, Type: "feature", Priority: "p2", Source: "business",
		AssigneeType: "member", AssigneeMemberID: env.member.ID,
	})
	if err != nil {
		t.Fatalf("create answered ticket: %v", err)
	}
	pendingTicket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "Pending survey ticket " + suffix, Type: "feature", Priority: "p2", Source: "business",
	})
	if err != nil {
		t.Fatalf("create pending ticket: %v", err)
	}

	insertSurvey := func(ticketID, token string) string {
		t.Helper()
		var id string
		err := testPool.QueryRow(ctx, `INSERT INTO tk.survey_followups
			(ticket_id, transition_id, reporter_member_id, reporter_email, template_version, due_at, status, next_attempt_at, token_hash, token, token_expires_at, sent_at, created_at, updated_at)
			VALUES ($1::uuid, $2, $3::uuid, $4, $5, now(), 'sent', now(), $6, $7, now() + interval '30 days', now(), now(), now())
			RETURNING id::text`,
			ticketID, "test-survey-record-"+token, env.member.ID, env.member.Email, surveyTemplateVersion, surveyTokenHash(token), token,
		).Scan(&id)
		if err != nil {
			t.Fatalf("insert survey %s: %v", token, err)
		}
		t.Cleanup(func() {
			_, _ = testPool.Exec(ctx, `DELETE FROM tk.survey_responses WHERE followup_id = $1::uuid`, id)
			_, _ = testPool.Exec(ctx, `DELETE FROM tk.survey_followups WHERE id = $1::uuid`, id)
		})
		return id
	}
	answeredID := insertSurvey(answeredTicket.ID, "answered-"+suffix)
	pendingID := insertSurvey(pendingTicket.ID, "pending-"+suffix)
	answers := `{"q04_resolution":"resolved","q05_value":"above","q06_value_detail":"节省了大量时间","q07_experience":5,"q08_optimization":"yes","q09_suggestion":"增加导出"}`
	if _, err := testPool.Exec(ctx, `INSERT INTO tk.survey_responses(followup_id, answers, respondent_ip) VALUES($1::uuid, $2::jsonb, '127.0.0.1')`, answeredID, answers); err != nil {
		t.Fatalf("insert survey response: %v", err)
	}
	inbox, err := env.svc.ListSurveys(ctx, env.owner)
	if err != nil {
		t.Fatalf("list inbox surveys: %v", err)
	}
	inInbox := func(id string) bool {
		for _, item := range inbox {
			if item.ID == id {
				return true
			}
		}
		return false
	}
	if inInbox(answeredID) {
		t.Fatalf("completed survey %s still returned to the inbox: %+v", answeredID, inbox)
	}
	if !inInbox(pendingID) {
		t.Fatalf("pending survey %s missing from inbox: %+v", pendingID, inbox)
	}

	records, err := env.svc.ListSurveyRecords(ctx, env.owner)
	if err != nil {
		t.Fatalf("list survey records: %v", err)
	}
	findRecord := func(id string) *TicketSurveyRecord {
		for i := range records {
			if records[i].ID == id {
				return &records[i]
			}
		}
		return nil
	}
	answered := findRecord(answeredID)
	if answered == nil {
		t.Fatalf("answered survey missing %s: %+v", answeredID, records)
	}
	if answered.TicketNumber != answeredTicket.TicketNumber ||
		answered.TicketTitle != answeredTicket.Title ||
		answered.OwnerName == "" ||
		answered.SubmitterName != env.member.Name ||
		answered.Status != "collected" ||
		!answered.Completed ||
		answered.Resolution != "resolved" ||
		answered.Value != "above" ||
		answered.ValueDetail != "节省了大量时间" ||
		answered.Experience != 5 ||
		answered.Optimization != "yes" ||
		answered.Suggestion != "增加导出" {
		t.Fatalf("unexpected answered survey record: %+v", answered)
	}
	pending := findRecord(pendingID)
	if pending == nil {
		t.Fatalf("pending survey missing %s: %+v", pendingID, records)
	}
	if pending.Status != "collecting" || pending.Completed || pending.Experience != 0 || pending.Resolution != "" || pending.Suggestion != "" {
		t.Fatalf("unexpected pending survey record: %+v", pending)
	}

	if err := env.svc.ArchiveSurveyRecord(ctx, env.owner, pendingID); err != nil {
		t.Fatalf("archive survey record: %v", err)
	}
	records, err = env.svc.ListSurveyRecords(ctx, env.owner)
	if err != nil {
		t.Fatalf("reload survey records: %v", err)
	}
	archived := findRecord(pendingID)
	if archived == nil || archived.Status != "archived" {
		t.Fatalf("archived survey status = %+v, want archived", archived)
	}
}

func TestTicketCommentMentionTriggersAgentReply(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	isolateTicketAgentSettings(t, env)
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Mention ticket", Type: "feature", Priority: "p2", Source: "business"})
	if err != nil {
		t.Fatal(err)
	}
	runtimeID := env.fx.Runtime(t, "ticket-comment-runtime")
	agentID := env.fx.Agent(t, "流程验证专员", runtimeID)
	squadID := env.fx.Squad(t, "需求澄清小队", agentID)
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM squad WHERE id = $1::uuid`, squadID)
		_, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, agentID)
	})
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID: env.workspaceID,
		ActorUserID: env.userID,
		Allowlist:   []string{agentID},
	}); err != nil {
		t.Fatal(err)
	}
	env.svc.taskSvc = service.NewTaskService(env.svc.queries, testPool, nil, events.New())

	root, err := env.svc.CreateMessage(ctx, env.owner, ticket.ID, MessageInput{
		Body: fmt.Sprintf("[@流程验证专员](mention://agent/%s) 请确认当前进度", agentID),
	})
	if err != nil {
		t.Fatalf("create comment with agent mention: %v", err)
	}
	messages, _, err := env.svc.Timeline(ctx, env.owner, ticket.ID, "comments")
	if err != nil {
		t.Fatal(err)
	}
	if len(messages) != 2 {
		t.Fatalf("expected member comment + pending agent reply, got %+v", messages)
	}
	if messages[0].ID != root.ID || messages[0].AuthorType != "member" {
		t.Fatalf("unexpected root comment: %+v", messages[0])
	}
	reply := messages[1]
	if reply.AuthorType != "agent" || reply.AuthorAgentID != agentID || reply.AuthorName != "流程验证专员" || reply.ParentID != root.ID || reply.Status != "pending" {
		t.Fatalf("unexpected agent reply: %+v", reply)
	}
	runs, err := env.svc.store.ListPendingTicketAgentRuns(ctx, ticket.ID)
	if err != nil || len(runs) != 1 || runs[0].Target != agentRunTargetComment || runs[0].ChatTaskID == "" || runs[0].ReplyMessageID != reply.ID {
		t.Fatalf("unexpected mention agent run: %+v err=%v", runs, err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM agent_task_queue WHERE id = $1::uuid`, runs[0].ChatTaskID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_message WHERE chat_session_id = $1::uuid`, runs[0].ChatSessionID)
		_, _ = testPool.Exec(ctx, `DELETE FROM chat_session WHERE id = $1::uuid`, runs[0].ChatSessionID)
	})
	if !env.svc.isAgentStreamTracked(runs[0].ChatTaskID) {
		t.Fatal("expected mention reply chat task to be tracked for streaming")
	}
	env.svc.handleAgentTaskMessage(ctx, protocol.TaskMessagePayload{TaskID: runs[0].ChatTaskID, Type: "text", Content: "正在确认"})
	messages, _, err = env.svc.Timeline(ctx, env.owner, ticket.ID, "comments")
	if err != nil {
		t.Fatal(err)
	}
	if messages[1].Body != "正在确认" || messages[1].Status != "pending" {
		t.Fatalf("streamed reply body not applied: %+v", messages[1])
	}
	if _, err := testPool.Exec(ctx, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1::uuid`, runs[0].ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(ctx, `INSERT INTO chat_message (chat_session_id, role, content, task_id) VALUES ($1::uuid, 'assistant', $2, $3::uuid)`,
		runs[0].ChatSessionID, "当前进度已确认。", runs[0].ChatTaskID); err != nil {
		t.Fatal(err)
	}
	if _, err := env.svc.reconcileTicketAgentRuns(ctx, ticket.ID); err != nil {
		t.Fatal(err)
	}
	messages, _, err = env.svc.Timeline(ctx, env.owner, ticket.ID, "comments")
	if err != nil {
		t.Fatal(err)
	}
	if messages[1].Status != "complete" || messages[1].Body != "当前进度已确认。" {
		t.Fatalf("agent reply not reconciled: %+v", messages[1])
	}
	// A reply inside an existing thread still gets a sibling answer under the
	// root comment, and squad mentions route to the squad leader.
	child, err := env.svc.CreateMessage(ctx, env.owner, ticket.ID, MessageInput{
		ParentID: root.ID,
		Body:     fmt.Sprintf("[@需求澄清小队](mention://squad/%s) 继续", squadID),
	})
	if err != nil {
		t.Fatal(err)
	}
	messages, _, err = env.svc.Timeline(ctx, env.owner, ticket.ID, "comments")
	if err != nil {
		t.Fatal(err)
	}
	if len(messages) != 4 {
		t.Fatalf("expected threaded squad reply, got %+v", messages)
	}
	squadReply := messages[3]
	if squadReply.ParentID != root.ID || squadReply.AuthorType != "agent" || squadReply.AuthorAgentID != agentID || squadReply.Status != "pending" {
		t.Fatalf("squad mention should reply under the root comment: %+v", squadReply)
	}
	if child.ParentID != root.ID {
		t.Fatalf("reply parent = %q, want %q", child.ParentID, root.ID)
	}
}

func TestTicketAgentAssignee(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	isolateTicketAgentSettings(t, env)
	agentID := env.fx.Agent(t, "需求澄清专家", "")
	t.Cleanup(func() { _, _ = testPool.Exec(ctx, `DELETE FROM agent WHERE id = $1::uuid`, agentID) })

	// Agent assignment requires the ticket agent workspace/allowlist config.
	if _, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "No agent config", Type: "feature", Priority: "p2", Source: "business",
		AssigneeType: "agent", AssigneeAgentID: agentID,
	}); err == nil {
		t.Fatal("expected agent assignee without settings to fail")
	}
	if _, err := env.svc.UpdateAgentSettings(ctx, env.owner, AgentSettingsInput{
		WorkspaceID: env.workspaceID,
		ActorUserID: env.userID,
		Allowlist:   []string{agentID},
	}); err != nil {
		t.Fatal(err)
	}
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "Agent assigned", Type: "feature", Priority: "p2", Source: "business",
		AssigneeType: "member", AssigneeMemberID: env.owner.Member.ID, AgentID: agentID,
	})
	if err != nil {
		t.Fatalf("create with member and agent: %v", err)
	}
	if ticket.AssigneeType != "member" || ticket.AssigneeMemberID != env.owner.Member.ID || ticket.AgentID != agentID || ticket.AgentName != "需求澄清专家" {
		t.Fatalf("unexpected member + agent: %+v", ticket)
	}
	emptyAgent := ""
	cleared, err := env.svc.UpdateTicket(ctx, env.owner, ticket.ID, UpdateTicketInput{AgentID: &emptyAgent})
	if err != nil || cleared.AgentID != "" || cleared.AgentName != "" {
		t.Fatalf("clear agent: %+v err=%v", cleared, err)
	}
	if cleared.AssigneeType != "member" || cleared.AssigneeMemberID != env.owner.Member.ID {
		t.Fatalf("clearing agent must keep member assignee: %+v", cleared)
	}
	reassigned, err := env.svc.UpdateTicket(ctx, env.owner, ticket.ID, UpdateTicketInput{AgentID: &agentID})
	if err != nil || reassigned.AgentID != agentID || reassigned.AgentName != "需求澄清专家" {
		t.Fatalf("reassign agent: %+v err=%v", reassigned, err)
	}
	if reassigned.AssigneeType != "member" || reassigned.AssigneeMemberID != env.owner.Member.ID {
		t.Fatalf("assigning agent must keep member assignee: %+v", reassigned)
	}
	// Legacy assignee-as-agent input still maps to the independent agent field.
	legacy, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "Legacy agent", Type: "feature", Priority: "p2", Source: "business",
		AssigneeType: "agent", AssigneeAgentID: agentID,
	})
	if err != nil || legacy.AgentID != agentID || legacy.AgentName != "需求澄清专家" || legacy.AssigneeType != "none" {
		t.Fatalf("legacy agent assignee: %+v err=%v", legacy, err)
	}
}

func TestTicketListFiltersTasksAndDashboard(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	projectID := env.fx.Project(t, "Ops")
	issueID := env.fx.Issue(t, "Ticket Test Issue", testutil.Cols{"status": "todo", "project_id": projectID})
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Task ticket", Type: "feature", Priority: "p0", Source: "product"})
	if err != nil {
		t.Fatal(err)
	}
	items, total, err := env.svc.ListTickets(ctx, env.owner, TicketFilters{Status: TicketStatusPending, Priority: "p0", Limit: 10})
	if err != nil {
		t.Fatalf("list tickets: %v", err)
	}
	if total < 1 || len(items) == 0 {
		t.Fatalf("expected listed ticket, total=%d items=%d", total, len(items))
	}
	tasks, err := env.svc.AddTasksFromIssues(ctx, env.owner, ticket.ID, AddTasksInput{ProjectID: projectID, IssueIDs: []string{issueID}})
	if err != nil {
		t.Fatalf("add task from issue: %v", err)
	}
	if len(tasks) != 1 || tasks[0].IssueID != issueID || tasks[0].Title != "Ticket Test Issue" {
		t.Fatalf("unexpected task: %+v", tasks)
	}
	if _, err := env.svc.AddTasksFromIssues(ctx, env.owner, ticket.ID, AddTasksInput{ProjectID: projectID, IssueIDs: []string{issueID}}); err == nil {
		t.Fatal("duplicate issue link should fail")
	}
	detail, err := env.svc.GetTicket(ctx, env.owner, ticket.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Tasks) != 1 || len(detail.ProjectIDs) != 1 || detail.ProjectIDs[0] != projectID {
		t.Fatalf("ticket detail tasks/project ids wrong: %+v", detail)
	}
	// Assign the project to a product member so assigned_projects visibility sees it.
	member, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: mustEmail(t, env.workspaceID, env.userID), Role: RoleProduct})
	if err == nil {
		t.Fatalf("existing owner email must not be created twice: %+v", member)
	}
	dashboard, err := env.svc.Dashboard(ctx, env.owner)
	if err != nil {
		t.Fatalf("dashboard: %v", err)
	}
	if dashboard.TotalTickets < 1 || dashboard.ByStatus[TicketStatusPending] < 1 {
		t.Fatalf("unexpected dashboard: %+v", dashboard)
	}
}

func mustEmail(t *testing.T, workspaceID, userID string) string {
	var email string
	if err := testPool.QueryRow(context.Background(), `SELECT email FROM public."user" WHERE id=$1::uuid`, userID).Scan(&email); err != nil {
		t.Fatal(err)
	}
	return email
}

func TestPlanningVersionReleaseFlow(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	projectID := env.fx.Project(t, "Planning")
	issueID := env.fx.Issue(t, "Ticket Test Issue", testutil.Cols{"status": "todo", "project_id": projectID})
	env.cleanup = append(env.cleanup, func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_release WHERE project_id = $1::uuid`, projectID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_version_ticket WHERE version_id IN (SELECT id FROM tk.ticket_version WHERE project_id = $1::uuid)`, projectID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_version WHERE project_id = $1::uuid`, projectID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_plan_item WHERE plan_id IN (SELECT id FROM tk.ticket_plan WHERE project_id = $1::uuid)`, projectID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_plan WHERE project_id = $1::uuid`, projectID)
	})
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Plan ticket", Type: "feature", Priority: "p2", Source: "product"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := env.svc.AddTasksFromIssues(ctx, env.owner, ticket.ID, AddTasksInput{ProjectID: projectID, IssueIDs: []string{issueID}}); err != nil {
		t.Fatal(err)
	}
	plan, err := env.svc.CreatePlan(ctx, env.owner, PlanInput{ProjectID: projectID, Name: "2026 Q4", PlanType: "quarterly", StartDate: "2026-10-01", EndDate: "2026-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := env.svc.UpsertPlanItem(ctx, env.owner, plan.ID, PlanItemInput{TicketID: ticket.ID, Commitment: true, PriorityOrder: 1}); err != nil {
		t.Fatalf("plan item: %v", err)
	}
	if _, err := env.svc.TransitionPlan(ctx, env.owner, plan.ID, "approved"); err != nil {
		t.Fatalf("plan transition: %v", err)
	}
	version, err := env.svc.CreateVersion(ctx, env.owner, VersionInput{ProjectID: projectID, VersionNumber: "v1.0.0", Name: "Release 1", StartDate: "2026-12-01", TargetDate: "2026-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := env.svc.ReplaceVersionTickets(ctx, env.owner, version.ID, []string{ticket.ID}); err != nil {
		t.Fatalf("version tickets: %v", err)
	}
	release, err := env.svc.CreateRelease(ctx, env.owner, ReleaseInput{VersionID: version.ID, ReleaseNumber: "2026.12.1", Environment: "staging"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := env.svc.TransitionRelease(ctx, env.owner, release.ID, "deploying"); err != nil {
		t.Fatal(err)
	}
	if _, err := env.svc.TransitionRelease(ctx, env.owner, release.ID, "succeeded"); err != nil {
		t.Fatal(err)
	}
}

func TestArchiveTicketFlow(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "Archive ticket", Type: "feature", Priority: "p2", Source: "product"})
	if err != nil {
		t.Fatal(err)
	}
	archived, err := env.svc.ArchiveTicket(ctx, env.owner, ticket.ID, true)
	if err != nil {
		t.Fatalf("archive ticket: %v", err)
	}
	if archived.ArchivedAt == "" {
		t.Fatal("expected archived_at to be set")
	}
	active, _, err := env.svc.ListTickets(ctx, env.owner, TicketFilters{})
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range active {
		if item.ID == ticket.ID {
			t.Fatalf("archived ticket %s should not appear in default list", ticket.TicketNumber)
		}
	}
	all, _, err := env.svc.ListTickets(ctx, env.owner, TicketFilters{Archived: "all"})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, item := range all {
		if item.ID == ticket.ID && item.ArchivedAt != "" {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("archived ticket %s should appear when archived=all", ticket.TicketNumber)
	}
	only, _, err := env.svc.ListTickets(ctx, env.owner, TicketFilters{Archived: "only"})
	if err != nil {
		t.Fatal(err)
	}
	foundOnly := false
	for _, item := range only {
		if item.ID == ticket.ID {
			foundOnly = true
			break
		}
	}
	if !foundOnly {
		t.Fatalf("archived ticket %s should appear in archived-only list", ticket.TicketNumber)
	}
	restored, err := env.svc.ArchiveTicket(ctx, env.owner, ticket.ID, false)
	if err != nil {
		t.Fatalf("unarchive ticket: %v", err)
	}
	if restored.ArchivedAt != "" {
		t.Fatalf("expected archived_at cleared, got %q", restored.ArchivedAt)
	}
}

func TestViewerCannotSubmitTicket(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	email := "ticket-viewer-" + uuid.NewString()[:8] + "@example.com"
	f := testutil.New(testPool, env.workspaceID, env.userID)
	userID := f.User(t, "Ticket Viewer", email)
	member, err := env.svc.CreateMember(ctx, env.owner, MemberInput{Email: email, Role: RoleViewer})
	if err != nil {
		t.Fatalf("create viewer: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_admin_audit WHERE target_id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, member.ID)
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, member.ID)
		_ = userID
	})
	viewer, err := env.svc.Authenticate(ctx, userID)
	if err != nil {
		t.Fatalf("authenticate viewer: %v", err)
	}
	_, err = env.svc.CreateTicket(ctx, viewer, CreateTicketInput{Title: "Forbidden", Type: "feature", Priority: "p2", Source: "product"})
	var apiErr *APIError
	if err == nil || !errors.As(err, &apiErr) || apiErr.Code != "permission_denied" {
		t.Fatalf("viewer create ticket error = %v, want permission_denied", err)
	}
}

func TestFromNewIssueIdempotentAndEventSync(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	projectID := env.fx.Project(t, "New Issues")
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{Title: "New issue ticket", Type: "feature", Priority: "p2", Source: "product"})
	if err != nil {
		t.Fatal(err)
	}
	// Wire the real IssueService (member creation flow needs no task service).
	issueSvc := service.NewIssueService(db.New(testPool), testPool, events.New(), analytics.NoopClient{}, nil)
	env.svc.issueSvc = issueSvc

	key := "idem-" + uuid.NewString()
	in := NewIssueTaskInput{ProjectID: projectID, Title: "Create via ticket", Description: "from-new-issue", Priority: "p1"}
	task, err := env.svc.AddTaskFromNewIssue(ctx, env.owner, ticket.ID, in, key)
	if err != nil {
		t.Fatalf("from-new-issue: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_idempotency WHERE key = $1`, key)
		if task.IssueID != "" {
			_, _ = testPool.Exec(ctx, `DELETE FROM public.issue WHERE id = $1::uuid`, task.IssueID)
		}
	})
	if task.IssueIdentifier == "" || task.Title != "Create via ticket" || task.Priority != "high" {
		t.Fatalf("unexpected created task: %+v", task)
	}
	again, err := env.svc.AddTaskFromNewIssue(ctx, env.owner, ticket.ID, in, key)
	if err != nil {
		t.Fatalf("idempotent retry: %v", err)
	}
	if again.ID != task.ID {
		t.Fatalf("idempotency returned different task %s vs %s", again.ID, task.ID)
	}
	// Simulate core issue update and run the event sync handler directly.
	if _, err := testPool.Exec(ctx, `UPDATE public.issue SET status='done', title='Updated external title', updated_at=now() + interval '1 second' WHERE id=$1::uuid`, task.IssueID); err != nil {
		t.Fatal(err)
	}
	synced, err := env.svc.syncTaskFromIssue(ctx, task.WorkspaceID, task.IssueID)
	if err != nil {
		t.Fatalf("syncTaskFromIssue: %v", err)
	}
	if synced.Status != "done" || synced.Title != "Updated external title" {
		t.Fatalf("task snapshot not updated: %+v", synced)
	}
	messages, activities, err := env.svc.Timeline(ctx, env.owner, ticket.ID, "activity")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, a := range activities {
		if a.Action == "task_status_changed" {
			found = true
		}
	}
	if !found || len(messages) != 0 {
		t.Fatalf("expected task_status_changed activity, got %d messages %d activities", len(messages), len(activities))
	}
	if err := env.svc.markTaskIssueDeleted(ctx, task.WorkspaceID, task.IssueID); err != nil {
		t.Fatalf("markTaskIssueDeleted: %v", err)
	}
	after, err := env.svc.store.GetTask(ctx, task.ID)
	if err != nil || after.SyncStatus != "failed" {
		t.Fatalf("task after delete sync = %+v err=%v", after, err)
	}
}

func TestTicketRemovedNeedsInfoTransition(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	ticket, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "Needs info ticket", Description: "incomplete", Type: "feature", Priority: "p2", Source: "business",
	})
	if err != nil {
		t.Fatal(err)
	}
	accepted, err := env.svc.TransitionTicket(ctx, env.owner, ticket.ID, TransitionInput{To: TicketStatusAccepted})
	if err != nil {
		t.Fatalf("pending -> accepted: %v", err)
	}
	if accepted.Status != TicketStatusAccepted {
		t.Fatalf("status = %q, want accepted", accepted.Status)
	}
}

func TestTicketAttachmentUploadAndContent(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	data := []byte("\x89PNG\r\n\x1a\nfake-image-bytes")
	upload, err := env.svc.UploadTicketAttachment(ctx, env.owner, "shot.png", "image/png", data)
	if err != nil {
		t.Fatalf("upload attachment: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(ctx, `DELETE FROM tk.ticket_attachment WHERE id = $1::uuid`, upload.ID)
	})
	if upload.Filename != "shot.png" || upload.ContentType != "image/png" || upload.SizeBytes != int64(len(data)) {
		t.Fatalf("unexpected upload metadata: %+v", upload)
	}
	wantURL := "/api/tickets/v1/attachments/" + upload.ID + "/content"
	if upload.URL != wantURL || upload.MarkdownURL != wantURL || upload.DownloadURL != wantURL {
		t.Fatalf("unexpected upload urls: %+v", upload)
	}
	filename, contentType, got, err := env.svc.GetTicketAttachmentContent(ctx, env.owner, upload.ID)
	if err != nil {
		t.Fatalf("get attachment content: %v", err)
	}
	if filename != "shot.png" || contentType != "image/png" || !bytes.Equal(got, data) {
		t.Fatalf("unexpected attachment body: %q %q %d", filename, contentType, len(got))
	}
	if _, _, _, err := env.svc.GetTicketAttachmentContent(ctx, env.owner, "not-a-uuid"); err == nil {
		t.Fatal("expected invalid attachment id to fail")
	}
}

func TestTicketListScopeFilters(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	mine, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "Assigned to owner", Type: "feature", Priority: "p2", Source: "business",
		AssigneeType: "member", AssigneeMemberID: env.member.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	unassigned, err := env.svc.CreateTicket(ctx, env.owner, CreateTicketInput{
		Title: "Unassigned mine", Type: "feature", Priority: "p2", Source: "business",
	})
	if err != nil {
		t.Fatal(err)
	}
	hasTicket := func(items []Ticket, id string) bool {
		for _, item := range items {
			if item.ID == id {
				return true
			}
		}
		return false
	}
	assigned, _, err := env.svc.ListTickets(ctx, env.owner, TicketFilters{Scope: "mine", Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if !hasTicket(assigned, mine.ID) || hasTicket(assigned, unassigned.ID) {
		t.Fatalf("scope=mine items = %v, want assigned ticket only", assigned)
	}
	submitted, _, err := env.svc.ListTickets(ctx, env.owner, TicketFilters{Scope: "submitted", Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if !hasTicket(submitted, mine.ID) || !hasTicket(submitted, unassigned.ID) {
		t.Fatalf("scope=submitted items missing owner tickets: %v", submitted)
	}
	all, _, err := env.svc.ListTickets(ctx, env.owner, TicketFilters{Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if !hasTicket(all, mine.ID) || !hasTicket(all, unassigned.ID) {
		t.Fatalf("unscoped items missing owner tickets: %v", all)
	}
	summary, err := env.svc.GetTicketSummary(ctx, env.owner)
	if err != nil {
		t.Fatal(err)
	}
	if summary.Total < 2 || summary.NoProject < 2 {
		t.Fatalf("summary = %+v, want both unprojected tickets counted", summary)
	}
}
