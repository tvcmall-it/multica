package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type DBTX interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type Store struct{ q DBTX }

func NewStore(pool *pgxpool.Pool) *Store { return &Store{q: pool} }
func (s *Store) With(q DBTX) *Store      { return &Store{q: q} }

func (s *Store) rowJSON(ctx context.Context, dest any, sql string, args ...any) error {
	var raw []byte
	if err := s.q.QueryRow(ctx, sql, args...).Scan(&raw); err != nil {
		return err
	}
	return json.Unmarshal(raw, dest)
}

func (s *Store) listJSON(ctx context.Context, dest any, sql string, args ...any) error {
	rows, err := s.q.Query(ctx, sql, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	items := []json.RawMessage{}
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return err
		}
		items = append(items, raw)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	all, err := json.Marshal(items)
	if err != nil {
		return err
	}
	return json.Unmarshal(all, dest)
}

const memberSelect = `
SELECT row_to_json(t) FROM (
    SELECT m.id::text AS id,
           m.user_id::text AS user_id,
           COALESCE(u.name, '') AS name,
           COALESCE(u.email, '') AS email,
           COALESCE(u.avatar_url, '') AS avatar_url,
           m.role,
           COALESCE(m.department_id::text, '') AS department_id,
           COALESCE(d.name, '') AS department_name,
           COALESCE(m.manager_member_id::text, '') AS manager_member_id,
           m.status,
           COALESCE(to_char(m.last_active_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS last_active_at,
           to_char(m.joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS joined_at,
           m.revision,
           COALESCE((
               SELECT json_agg(pm.project_id::text ORDER BY pm.position ASC, pm.created_at ASC, pm.project_id ASC)
               FROM tk.ticket_member_project pm WHERE pm.member_id = m.id
           ), '[]'::json) AS project_ids
    FROM tk.ticket_member m
    LEFT JOIN public."user" u ON u.id = m.user_id
    LEFT JOIN tk.ticket_department d ON d.id = m.department_id
) t`

const departmentSelect = `
SELECT row_to_json(t) FROM (
    SELECT id::text AS id, name,
           COALESCE(parent_id::text, '') AS parent_id,
           COALESCE(manager_member_id::text, '') AS manager_member_id,
           sort_order, status, revision,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
    FROM tk.ticket_department
) t`

func whereID(base, idExpr string) string { return base + " WHERE " + idExpr + " = $1" }

func (s *Store) GetMemberByUserID(ctx context.Context, userID string) (Member, error) {
	var m Member
	err := s.rowJSON(ctx, &m, whereID(memberSelect, "t.user_id"), userID)
	return m, err
}

func (s *Store) GetMemberByID(ctx context.Context, memberID string) (Member, error) {
	var m Member
	err := s.rowJSON(ctx, &m, whereID(memberSelect, "t.id"), memberID)
	return m, err
}

func (s *Store) ListMembers(ctx context.Context) ([]Member, error) {
	var out []Member
	err := s.listJSON(ctx, &out, memberSelect+" ORDER BY t.joined_at ASC, t.id ASC")
	return out, err
}

func (s *Store) CreateMember(ctx context.Context, userID, role, departmentID, managerID string) (Member, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_member (user_id, role, department_id, manager_member_id)
		VALUES ($1::uuid, $2, NULLIF($3, '')::uuid, NULLIF($4, '')::uuid)
		RETURNING id::text`, userID, role, departmentID, managerID).Scan(&id)
	if err != nil {
		return Member{}, err
	}
	return s.GetMemberByID(ctx, id)
}

func (s *Store) UpdateMember(ctx context.Context, id, role, departmentID, managerID, status string) (Member, error) {
	var outID string
	err := s.q.QueryRow(ctx, `UPDATE tk.ticket_member
		SET role = $2, department_id = NULLIF($3, '')::uuid, manager_member_id = NULLIF($4, '')::uuid,
		    status = $5, revision = revision + 1, updated_at = now()
		WHERE id = $1::uuid RETURNING id::text`, id, role, departmentID, managerID, status).Scan(&outID)
	if err != nil {
		return Member{}, err
	}
	return s.GetMemberByID(ctx, outID)
}

func (s *Store) DeleteMember(ctx context.Context, id string) error {
	tag, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_member WHERE id = $1::uuid`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return nil
}

func (s *Store) ReplaceMemberProjects(ctx context.Context, memberID, actorMemberID string, projectIDs []string) error {
	if _, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_member_project WHERE member_id = $1::uuid`, memberID); err != nil {
		return err
	}
	seen := map[string]bool{}
	for position, pid := range projectIDs {
		if pid == "" || seen[pid] {
			continue
		}
		seen[pid] = true
		if _, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_member_project (member_id, project_id, created_by_member_id, position)
			VALUES ($1::uuid, $2::uuid, NULLIF($3, '')::uuid, $4)`, memberID, pid, actorMemberID, position); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) CountActiveOwners(ctx context.Context) (int, error) {
	var n int
	err := s.q.QueryRow(ctx, `SELECT count(*) FROM tk.ticket_member WHERE role = 'owner' AND status = 'active'`).Scan(&n)
	return n, err
}

type CoreUser struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Email     string `json:"email"`
	AvatarURL string `json:"avatar_url"`
}

func (s *Store) lookupCoreUserByEmail(ctx context.Context, email string) (CoreUser, error) {
	var u CoreUser
	err := s.rowJSON(ctx, &u, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, name, email, COALESCE(avatar_url, '') AS avatar_url
		FROM public."user" WHERE lower(email) = $1 AND deleted_at IS NULL
	) t`, normalizeEmail(email))
	return u, err
}

func (s *Store) lookupCoreUserByID(ctx context.Context, id string) (CoreUser, error) {
	var u CoreUser
	err := s.rowJSON(ctx, &u, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, name, email, COALESCE(avatar_url, '') AS avatar_url
		FROM public."user" WHERE id = $1::uuid
	) t`, id)
	return u, err
}

// Departments.
func (s *Store) ListDepartments(ctx context.Context) ([]Department, error) {
	var out []Department
	err := s.listJSON(ctx, &out, departmentSelect+" ORDER BY t.sort_order ASC, t.name ASC, t.id ASC")
	return out, err
}

func (s *Store) GetDepartment(ctx context.Context, id string) (Department, error) {
	var d Department
	err := s.rowJSON(ctx, &d, whereID(departmentSelect, "t.id"), id)
	return d, err
}

func (s *Store) CreateDepartment(ctx context.Context, name, parentID, managerID string, sortOrder int) (Department, error) {
	var id string
	err := s.q.QueryRow(ctx, `INSERT INTO tk.ticket_department (name, parent_id, manager_member_id, sort_order)
		VALUES ($1, NULLIF($2, '')::uuid, NULLIF($3, '')::uuid, $4) RETURNING id::text`,
		name, parentID, managerID, sortOrder).Scan(&id)
	if err != nil {
		return Department{}, err
	}
	return s.GetDepartment(ctx, id)
}

func (s *Store) UpdateDepartment(ctx context.Context, id, name, parentID, managerID string, sortOrder int, status string) (Department, error) {
	var outID string
	err := s.q.QueryRow(ctx, `UPDATE tk.ticket_department
		SET name = $2, parent_id = NULLIF($3, '')::uuid, manager_member_id = NULLIF($4, '')::uuid,
		    sort_order = $5, status = $6, revision = revision + 1, updated_at = now()
		WHERE id = $1::uuid RETURNING id::text`, id, name, parentID, managerID, sortOrder, status).Scan(&outID)
	if err != nil {
		return Department{}, err
	}
	return s.GetDepartment(ctx, outID)
}

func (s *Store) DepartmentParentChainHas(ctx context.Context, startID, targetID string) (bool, error) {
	if startID == "" {
		return false, nil
	}
	var hit bool
	err := s.q.QueryRow(ctx, `
		WITH RECURSIVE chain AS (
			SELECT id, parent_id FROM tk.ticket_department WHERE id = $1::uuid
			UNION ALL
			SELECT d.id, d.parent_id FROM tk.ticket_department d JOIN chain c ON d.id = c.parent_id
		)
		SELECT EXISTS (SELECT 1 FROM chain WHERE id = $2::uuid)`, startID, targetID).Scan(&hit)
	return hit, err
}

func (s *Store) DepartmentHasChildren(ctx context.Context, id string) (bool, error) {
	var has bool
	err := s.q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tk.ticket_department WHERE parent_id = $1::uuid)`, id).Scan(&has)
	return has, err
}

func (s *Store) DepartmentHasMembers(ctx context.Context, id string) (bool, error) {
	var has bool
	err := s.q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tk.ticket_member WHERE department_id = $1::uuid)`, id).Scan(&has)
	return has, err
}

// Permissions.
func (s *Store) GlobalPermissionMatrix(ctx context.Context) (PermissionMatrix, error) {
	rows, err := s.q.Query(ctx, `SELECT role, permission, enabled FROM tk.ticket_role_permission`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	matrix := DefaultPermissionMatrix()
	seen := map[string]bool{}
	for rows.Next() {
		var role, perm string
		var enabled bool
		if err := rows.Scan(&role, &perm, &enabled); err != nil {
			return nil, err
		}
		if !validRole(role) || !validPermission(perm) {
			continue
		}
		matrix[role][perm] = enabled
		seen[role+":"+perm] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	matrix[RoleOwner] = DefaultPermissionMatrix()[RoleOwner]
	return matrix, nil
}

func (s *Store) PermissionMatrix(ctx context.Context, projectID string) (PermissionMatrix, error) {
	matrix, err := s.GlobalPermissionMatrix(ctx)
	if err != nil {
		return nil, err
	}
	if projectID == "" {
		return matrix, nil
	}
	rows, err := s.q.Query(ctx, `SELECT role, permission, enabled FROM tk.ticket_project_role_permission WHERE project_id = $1::uuid`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var role, perm string
		var enabled bool
		if err := rows.Scan(&role, &perm, &enabled); err != nil {
			return nil, err
		}
		if role == RoleOwner || !validRole(role) || !validPermission(perm) {
			continue
		}
		matrix[role][perm] = enabled
	}
	return matrix, rows.Err()
}

func (s *Store) SetGlobalPermission(ctx context.Context, role, permission string, enabled bool) error {
	_, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_role_permission (role, permission, enabled, updated_at)
		VALUES ($1, $2, $3, now())
		ON CONFLICT (role, permission) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`, role, permission, enabled)
	return err
}

func (s *Store) GetGlobalPermission(ctx context.Context, role, permission string) (bool, error) {
	var enabled bool
	err := s.q.QueryRow(ctx, `SELECT enabled FROM tk.ticket_role_permission WHERE role = $1 AND permission = $2`, role, permission).Scan(&enabled)
	if errors.Is(err, pgx.ErrNoRows) {
		return DefaultPermissionMatrix()[role][permission], nil
	}
	return enabled, err
}

func (s *Store) SetProjectPermissionOverride(ctx context.Context, projectID, role, permission string, enabled bool) error {
	if _, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_project_role_permission (project_id, role, permission, enabled, updated_at)
		VALUES ($1::uuid, $2, $3, $4, now())
		ON CONFLICT (project_id, role, permission) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
		projectID, role, permission, enabled); err != nil {
		return err
	}
	return nil
}

func (s *Store) DeleteProjectPermissionOverride(ctx context.Context, projectID, role, permission string) error {
	_, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_project_role_permission
		WHERE project_id = $1::uuid AND role = $2 AND permission = $3`, projectID, role, permission)
	return err
}

func (s *Store) ResetGlobalPermissions(ctx context.Context) error {
	def := DefaultPermissionMatrix()
	tx, ok := s.q.(pgx.Tx)
	if !ok {
		return errors.New("reset requires transaction")
	}
	for _, role := range PermissionRoles {
		for _, perm := range PermissionIDs {
			if _, err := tx.Exec(ctx, `INSERT INTO tk.ticket_role_permission (role, permission, enabled, updated_at)
				VALUES ($1, $2, $3, now())
				ON CONFLICT (role, permission) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
				role, perm, def[role][perm]); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Store) ResetProjectPermissions(ctx context.Context, projectID string) error {
	_, err := s.q.Exec(ctx, `DELETE FROM tk.ticket_project_role_permission WHERE project_id = $1::uuid`, projectID)
	return err
}

func (s *Store) InsertAdminAudit(ctx context.Context, actor Principal, entry AuditEntry) error {
	payload := []byte("{}")
	if entry.Payload != nil {
		encoded, err := json.Marshal(entry.Payload)
		if err != nil {
			return err
		}
		payload = encoded
	}
	_, err := s.q.Exec(ctx, `INSERT INTO tk.ticket_admin_audit
		(actor_user_id, actor_member_id, actor_name, action, target_type, target_id, payload)
		VALUES ($1::uuid, $2::uuid, $3, $4, $5, NULLIF($6, '')::uuid, $7::jsonb)`,
		actor.UserID, actor.Member.ID, actor.Member.Name, entry.Action, entry.TargetType, entry.TargetID, string(payload))
	return err
}

// Projects are Multica core projects (public.project). Ticket visibility is
// controlled by the ticket permission model, not by Multica workspace
// membership: owner/admin see every project; all other ticket roles see only
// projects configured for them in tk.ticket_member_project.
const multicaProjectSelect = `
SELECT row_to_json(t) FROM (
    SELECT p.id::text AS id,
           p.id::text AS external_project_id,
           p.workspace_id::text AS workspace_id,
           w.slug AS workspace_slug,
           w.name AS workspace_name,
           p.title AS name,
           COALESCE(p.description, '') AS description,
           CASE p.status
             WHEN 'paused' THEN 'paused'
             WHEN 'completed' THEN 'archived'
             WHEN 'cancelled' THEN 'archived'
             ELSE 'active'
           END AS status,
           COALESCE(tm.id::text, '') AS owner_member_id,
           COALESCE(CASE WHEN p.lead_type = 'member' THEN lead.name ELSE ag.name END, '') AS owner_name,
           1::bigint AS revision,
           to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
           to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
           (SELECT count(DISTINCT tt.ticket_id) FROM tk.ticket_task tt WHERE tt.ticket_project_id = p.id) AS ticket_count
    FROM public.project p
    JOIN public.workspace w ON w.id = p.workspace_id
    LEFT JOIN public."user" lead ON p.lead_type = 'member' AND lead.id = p.lead_id
    LEFT JOIN public.agent ag ON p.lead_type = 'agent' AND ag.id = p.lead_id
    LEFT JOIN tk.ticket_member tm ON tm.user_id = p.lead_id AND p.lead_type = 'member'
    WHERE ($1::boolean OR p.archived_at IS NULL)
      %s
) t`

func makeMulticaProjectKey(id string) string {
	clean := strings.ToUpper(strings.ReplaceAll(id, "-", ""))
	if len(clean) > 8 {
		clean = clean[:8]
	}
	return "P" + clean
}

func (s *Store) listMulticaProjects(ctx context.Context, includeArchived bool, memberID, projectID string) ([]Project, error) {
	filter := ""
	args := []any{includeArchived}
	if memberID != "" {
		filter += " AND EXISTS (SELECT 1 FROM tk.ticket_member_project mp WHERE mp.project_id = p.id AND mp.member_id = $2::uuid)"
		args = append(args, memberID)
	}
	if projectID != "" {
		filter += fmt.Sprintf(" AND p.id = $%d::uuid", len(args)+1)
		args = append(args, projectID)
	}
	query := fmt.Sprintf(multicaProjectSelect, filter) + " ORDER BY t.created_at DESC, t.id ASC"
	var out []Project
	if err := s.listJSON(ctx, &out, query, args...); err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Key = makeMulticaProjectKey(out[i].ID)
	}
	return out, nil
}

func (s *Store) ListMulticaProjects(ctx context.Context, includeArchived bool) ([]Project, error) {
	return s.listMulticaProjects(ctx, includeArchived, "", "")
}

func (s *Store) ListMemberMulticaProjects(ctx context.Context, memberID string) ([]Project, error) {
	return s.listMulticaProjects(ctx, false, memberID, "")
}

// ListSystemOwners returns the single responsible product manager for each
// active project. When a project has several bound product managers, the one
// with the earliest position in their own responsible-project order wins; if
// no manager has that project in the first slot, the next position is used.
// A system filter is optional so MCP callers and ticket assignment can resolve
// the owner for a project.
func (s *Store) ListSystemOwners(ctx context.Context, systemID, systemName string) ([]SystemOwner, error) {
	var out []SystemOwner
	err := s.listJSON(ctx, &out, `
SELECT row_to_json(t) FROM (
    SELECT id, name, "systemId", "systemName"
    FROM (
        SELECT m.id::text AS id,
               COALESCE(u.name, u.email, '') AS name,
               bound_project.id::text AS "systemId",
               bound_project.title AS "systemName",
               ROW_NUMBER() OVER (
                   PARTITION BY bound_project.id
                   ORDER BY COALESCE(mp.position, 2147483647) ASC,
                            m.joined_at ASC,
                            m.id ASC
               ) AS owner_rank
        FROM tk.ticket_member m
        JOIN public."user" u ON u.id = m.user_id AND u.deleted_at IS NULL
        JOIN tk.ticket_member_project mp ON mp.member_id = m.id
        JOIN public.project bound_project ON bound_project.id = mp.project_id AND bound_project.archived_at IS NULL
        WHERE m.role = 'product'
          AND m.status = 'active'
          AND ($1 = '' OR bound_project.id::text = $1)
          AND ($2 = '' OR lower(bound_project.title) = lower($2))
    ) ranked
    WHERE owner_rank = 1
    ORDER BY "systemName" ASC, "systemId" ASC
) t`, strings.TrimSpace(systemID), strings.TrimSpace(systemName))
	if err != nil {
		return nil, err
	}
	if out == nil {
		out = []SystemOwner{}
	}
	return out, nil
}

func (s *Store) GetTicketViewPreference(ctx context.Context, userID, contextKey string) (map[string]any, string, error) {
	var raw []byte
	var updatedAt string
	err := s.q.QueryRow(ctx, `SELECT prefs, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
		FROM tk.ticket_view_preference WHERE user_id = $1::uuid AND context = $2`, userID, contextKey).Scan(&raw, &updatedAt)
	if err != nil {
		return nil, "", err
	}
	var prefs map[string]any
	if err := json.Unmarshal(raw, &prefs); err != nil {
		return nil, "", err
	}
	return prefs, updatedAt, nil
}

func (s *Store) UpsertTicketViewPreference(ctx context.Context, userID, contextKey string, prefs map[string]any) (string, error) {
	raw, err := json.Marshal(prefs)
	if err != nil {
		return "", err
	}
	var updatedAt string
	err = s.q.QueryRow(ctx, `INSERT INTO tk.ticket_view_preference (user_id, context, prefs)
		VALUES ($1::uuid, $2, $3::jsonb)
		ON CONFLICT (user_id, context) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = now()
		RETURNING to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`, userID, contextKey, raw).Scan(&updatedAt)
	return updatedAt, err
}

func (s *Store) GetMulticaProject(ctx context.Context, projectID string) (Project, error) {
	projects, err := s.listMulticaProjects(ctx, false, "", projectID)
	if err != nil {
		return Project{}, err
	}
	if len(projects) == 0 {
		return Project{}, pgx.ErrNoRows
	}
	return projects[0], nil
}

func (s *Store) LookupWorkspaceBySlug(ctx context.Context, slug string) (WorkspaceRef, error) {
	var w WorkspaceRef
	err := s.rowJSON(ctx, &w, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, slug, name FROM public.workspace WHERE slug = $1
	) t`, strings.TrimSpace(slug))
	return w, err
}

func (s *Store) LookupCoreProject(ctx context.Context, workspaceID, projectID string) error {
	var id string
	err := s.q.QueryRow(ctx, `SELECT id::text FROM public.project WHERE id = $1::uuid AND workspace_id = $2::uuid`, projectID, workspaceID).Scan(&id)
	return err
}

func (s *Store) UserHasWorkspaceAccess(ctx context.Context, userID, workspaceID string) (bool, error) {
	var ok bool
	err := s.q.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM public.member WHERE user_id = $1::uuid AND workspace_id = $2::uuid
		  AND role IN ('owner','admin','member','guest')
	)`, userID, workspaceID).Scan(&ok)
	return ok, err
}

func (s *Store) ListMemberProjectIDs(ctx context.Context, memberID string) ([]string, error) {
	rows, err := s.q.Query(ctx, `SELECT project_id::text FROM tk.ticket_member_project WHERE member_id = $1::uuid ORDER BY position ASC, created_at ASC, project_id ASC`, memberID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]string, 0)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return fmt.Sprintf("%v", err)
}
