package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
)

const (
	SettingAgentWorkspaceID            = "TICKET_AGENT_WORKSPACE_ID"
	SettingAgentAllowlist              = "TICKET_AGENT_ALLOWLIST"
	SettingAgentActorUserID            = "TICKET_AGENT_ACTOR_USER_ID"
	SettingDefaultAgentID              = "TICKET_DEFAULT_AGENT_ID"
	SettingRequirementCollectorAgentID = "TICKET_REQUIREMENT_COLLECTOR_AGENT_ID"
)

type AgentSettingWorkspace struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Slug string `json:"slug"`
}

type AgentSettingMember struct {
	UserID string `json:"user_id"`
	Name   string `json:"name"`
	Email  string `json:"email"`
}

type AgentSettingAgent struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	AvatarURL   string `json:"avatar_url,omitempty"`
}

type AgentSettingOptions struct {
	Members []AgentSettingMember `json:"members"`
	Agents  []AgentSettingAgent  `json:"agents"`
}

type AgentSettings struct {
	WorkspaceID                 string                  `json:"workspace_id"`
	WorkspaceName               string                  `json:"workspace_name,omitempty"`
	Allowlist                   []string                `json:"allowlist"`
	DefaultAgentID              string                  `json:"default_agent_id"`
	RequirementCollectorAgentID string                  `json:"requirement_collector_agent_id"`
	ActorUserID                 string                  `json:"actor_user_id"`
	ActorName                   string                  `json:"actor_name,omitempty"`
	ActorEmail                  string                  `json:"actor_email,omitempty"`
	CanManage                   bool                    `json:"can_manage"`
	Workspaces                  []AgentSettingWorkspace `json:"workspaces"`
	Members                     []AgentSettingMember    `json:"members"`
	Agents                      []AgentSettingAgent     `json:"agents"`
}

type AgentSettingsInput struct {
	WorkspaceID                 string   `json:"workspace_id"`
	Allowlist                   []string `json:"allowlist"`
	DefaultAgentID              string   `json:"default_agent_id"`
	RequirementCollectorAgentID string   `json:"requirement_collector_agent_id"`
	ActorUserID                 string   `json:"actor_user_id"`
}

func (s *Store) GetTicketSettings(ctx context.Context) (map[string]json.RawMessage, error) {
	rows, err := s.q.Query(ctx, `SELECT key, value FROM tk.ticket_setting`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]json.RawMessage{}
	for rows.Next() {
		var key string
		var raw []byte
		if err := rows.Scan(&key, &raw); err != nil {
			return nil, err
		}
		out[key] = json.RawMessage(raw)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) UpsertTicketSetting(ctx context.Context, key string, value any, memberID string) error {
	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}
	_, err = s.q.Exec(ctx, `INSERT INTO tk.ticket_setting (key, value, updated_by_member_id, updated_at)
		VALUES ($1, $2::jsonb, NULLIF($3, '')::uuid, now())
		ON CONFLICT (key) DO UPDATE SET
			value = EXCLUDED.value,
			updated_by_member_id = EXCLUDED.updated_by_member_id,
			updated_at = now()`, key, encoded, memberID)
	return err
}

func (s *Store) ListWorkspacesForUser(ctx context.Context, userID string) ([]AgentSettingWorkspace, error) {
	var out []AgentSettingWorkspace
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT w.id::text AS id, w.name, w.slug
		FROM public.workspace w
		JOIN public.member m ON m.workspace_id = w.id
		WHERE m.user_id = $1::uuid
		ORDER BY w.name ASC, w.id ASC
	) t`, userID)
	return out, err
}

func (s *Store) WorkspaceMemberName(ctx context.Context, workspaceID, userID string) (string, error) {
	var name string
	err := s.q.QueryRow(ctx, `SELECT COALESCE(u.name, u.email, '')
		FROM public.workspace w
		JOIN public.member m ON m.workspace_id = w.id
		LEFT JOIN public."user" u ON u.id = m.user_id
		WHERE w.id = $1::uuid AND m.user_id = $2::uuid`, workspaceID, userID).Scan(&name)
	return name, err
}

func (s *Store) WorkspaceName(ctx context.Context, workspaceID string) (string, error) {
	var name string
	err := s.q.QueryRow(ctx, `SELECT name FROM public.workspace WHERE id = $1::uuid`, workspaceID).Scan(&name)
	return name, err
}

func (s *Store) ListWorkspaceAgentSettingMembers(ctx context.Context, workspaceID string) ([]AgentSettingMember, error) {
	var out []AgentSettingMember
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT u.id::text AS user_id, COALESCE(u.name, '') AS name, COALESCE(u.email, '') AS email
		FROM public.member m
		JOIN public."user" u ON u.id = m.user_id
		WHERE m.workspace_id = $1::uuid
		ORDER BY u.name ASC, u.id ASC
	) t`, workspaceID)
	return out, err
}

func (s *Store) ListWorkspaceAgentSettingAgents(ctx context.Context, workspaceID string) ([]AgentSettingAgent, error) {
	var out []AgentSettingAgent
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT id::text AS id, name, COALESCE(description, '') AS description,
		       COALESCE(avatar_url, '') AS avatar_url
		FROM agent
		WHERE workspace_id = $1::uuid AND archived_at IS NULL
		ORDER BY name ASC, id ASC
	) t`, workspaceID)
	return out, err
}

func (s *Store) IsWorkspaceMember(ctx context.Context, workspaceID, userID string) (bool, error) {
	var exists bool
	err := s.q.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM public.member WHERE workspace_id = $1::uuid AND user_id = $2::uuid
	)`, workspaceID, userID).Scan(&exists)
	return exists, err
}

// GetAgentSettings returns the persisted ticket-agent configuration plus the
// resolved workspace/member/agent options the settings UI needs.
func (s *Service) GetAgentSettings(ctx context.Context, p Principal) (AgentSettings, error) {
	settings := AgentSettings{
		Allowlist:  []string{},
		Workspaces: []AgentSettingWorkspace{},
		Members:    []AgentSettingMember{},
		Agents:     []AgentSettingAgent{},
	}
	canManage, err := s.matrixAllows(ctx, p, PermManageMembers, "")
	if err != nil {
		return settings, err
	}
	settings.CanManage = canManage

	raw, err := s.store.GetTicketSettings(ctx)
	if err != nil {
		return settings, err
	}
	if value, ok := raw[SettingAgentWorkspaceID]; ok {
		_ = json.Unmarshal(value, &settings.WorkspaceID)
	}
	if value, ok := raw[SettingAgentActorUserID]; ok {
		_ = json.Unmarshal(value, &settings.ActorUserID)
	}
	if value, ok := raw[SettingDefaultAgentID]; ok {
		_ = json.Unmarshal(value, &settings.DefaultAgentID)
	}
	if value, ok := raw[SettingRequirementCollectorAgentID]; ok {
		_ = json.Unmarshal(value, &settings.RequirementCollectorAgentID)
	}
	if value, ok := raw[SettingAgentAllowlist]; ok {
		_ = json.Unmarshal(value, &settings.Allowlist)
	}
	if settings.Allowlist == nil {
		settings.Allowlist = []string{}
	}
	if settings.WorkspaceID != "" {
		if name, err := s.store.WorkspaceName(ctx, settings.WorkspaceID); err == nil {
			settings.WorkspaceName = name
		}
		if options, err := s.loadWorkspaceAgentSettingsOptions(ctx, settings.WorkspaceID); err == nil {
			settings.Members = options.Members
			settings.Agents = options.Agents
		}
		if settings.ActorUserID != "" {
			for _, m := range settings.Members {
				if m.UserID == settings.ActorUserID {
					settings.ActorName = m.Name
					settings.ActorEmail = m.Email
					break
				}
			}
		}
	}
	workspaces, err := s.store.ListWorkspacesForUser(ctx, p.UserID)
	if err != nil {
		return settings, err
	}
	if workspaces != nil {
		settings.Workspaces = workspaces
	}
	return settings, nil
}

func (s *Service) loadWorkspaceAgentSettingsOptions(ctx context.Context, workspaceID string) (AgentSettingOptions, error) {
	members, err := s.store.ListWorkspaceAgentSettingMembers(ctx, workspaceID)
	if err != nil {
		return AgentSettingOptions{}, err
	}
	agents, err := s.store.ListWorkspaceAgentSettingAgents(ctx, workspaceID)
	if err != nil {
		return AgentSettingOptions{}, err
	}
	if members == nil {
		members = []AgentSettingMember{}
	}
	if agents == nil {
		agents = []AgentSettingAgent{}
	}
	return AgentSettingOptions{Members: members, Agents: agents}, nil
}

func (s *Service) GetAgentSettingOptions(ctx context.Context, p Principal, workspaceID string) (AgentSettingOptions, error) {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return AgentSettingOptions{}, err
	}
	workspaceID = strings.TrimSpace(workspaceID)
	if !looksLikeUUID(workspaceID) {
		return AgentSettingOptions{}, badRequest("invalid_workspace_id", "workspace_id is required")
	}
	ok, err := s.store.IsWorkspaceMember(ctx, workspaceID, p.UserID)
	if err != nil {
		return AgentSettingOptions{}, err
	}
	if !ok {
		return AgentSettingOptions{}, badRequest("workspace_membership_required", "you must be a member of the selected workspace")
	}
	return s.loadWorkspaceAgentSettingsOptions(ctx, workspaceID)
}

func (s *Service) UpdateAgentSettings(ctx context.Context, p Principal, in AgentSettingsInput) (AgentSettings, error) {
	if err := s.require(ctx, p, PermManageMembers, ""); err != nil {
		return AgentSettings{}, err
	}
	workspaceID := strings.TrimSpace(in.WorkspaceID)
	actorUserID := strings.TrimSpace(in.ActorUserID)
	defaultAgentID := strings.TrimSpace(in.DefaultAgentID)
	collectorAgentID := strings.TrimSpace(in.RequirementCollectorAgentID)
	allowlist := make([]string, 0, len(in.Allowlist))
	seen := map[string]bool{}
	for _, item := range in.Allowlist {
		item = strings.TrimSpace(item)
		if item == "" || seen[item] {
			continue
		}
		seen[item] = true
		allowlist = append(allowlist, item)
	}

	if workspaceID == "" {
		if actorUserID != "" || len(allowlist) > 0 || defaultAgentID != "" || collectorAgentID != "" {
			return AgentSettings{}, badRequest("workspace_required", "select an agent workspace before configuring agents")
		}
	} else {
		if !looksLikeUUID(workspaceID) {
			return AgentSettings{}, badRequest("invalid_workspace_id", "workspace_id must be a UUID")
		}
		if _, err := s.store.WorkspaceName(ctx, workspaceID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return AgentSettings{}, badRequest("workspace_not_found", "workspace not found")
			}
			return AgentSettings{}, err
		}
		ok, err := s.store.IsWorkspaceMember(ctx, workspaceID, p.UserID)
		if err != nil {
			return AgentSettings{}, err
		}
		if !ok {
			return AgentSettings{}, badRequest("workspace_membership_required", "you must be a member of the selected workspace")
		}
		if actorUserID != "" {
			if !looksLikeUUID(actorUserID) {
				return AgentSettings{}, badRequest("invalid_actor_user_id", "actor_user_id must be a UUID")
			}
			actorOK, err := s.store.IsWorkspaceMember(ctx, workspaceID, actorUserID)
			if err != nil {
				return AgentSettings{}, err
			}
			if !actorOK {
				return AgentSettings{}, badRequest("invalid_actor_user_id", "actor must be a member of the selected workspace")
			}
		}
		var validAgents map[string]bool
		if len(allowlist) > 0 || defaultAgentID != "" || collectorAgentID != "" {
			agents, err := s.store.ListWorkspaceAgentSettingAgents(ctx, workspaceID)
			if err != nil {
				return AgentSettings{}, err
			}
			validAgents = make(map[string]bool, len(agents))
			for _, agent := range agents {
				validAgents[agent.ID] = true
			}
		}
		for _, id := range allowlist {
			if !validAgents[id] {
				return AgentSettings{}, badRequest("invalid_agent_allowlist", "an allowed agent does not belong to the selected workspace")
			}
		}
		if defaultAgentID != "" {
			if !looksLikeUUID(defaultAgentID) || !validAgents[defaultAgentID] {
				return AgentSettings{}, badRequest("invalid_default_agent", "default agent does not belong to the selected workspace")
			}
			if len(allowlist) > 0 && !seen[defaultAgentID] {
				return AgentSettings{}, badRequest("default_agent_not_allowed", "default agent must be in the allowlist")
			}
		}
		if collectorAgentID != "" {
			if !looksLikeUUID(collectorAgentID) || !validAgents[collectorAgentID] {
				return AgentSettings{}, badRequest("invalid_requirement_collector_agent", "requirement collector agent does not belong to the selected workspace")
			}
			if len(allowlist) > 0 && !seen[collectorAgentID] {
				return AgentSettings{}, badRequest("requirement_collector_agent_not_allowed", "requirement collector agent must be in the allowlist")
			}
		}
	}

	err := s.withTx(ctx, func(st *Store) error {
		if err := st.UpsertTicketSetting(ctx, SettingAgentWorkspaceID, workspaceID, p.Member.ID); err != nil {
			return err
		}
		if err := st.UpsertTicketSetting(ctx, SettingAgentAllowlist, allowlist, p.Member.ID); err != nil {
			return err
		}
		if err := st.UpsertTicketSetting(ctx, SettingAgentActorUserID, actorUserID, p.Member.ID); err != nil {
			return err
		}
		if err := st.UpsertTicketSetting(ctx, SettingDefaultAgentID, defaultAgentID, p.Member.ID); err != nil {
			return err
		}
		if err := st.UpsertTicketSetting(ctx, SettingRequirementCollectorAgentID, collectorAgentID, p.Member.ID); err != nil {
			return err
		}
		return st.InsertAdminAudit(ctx, p, AuditEntry{
			Action:     "agent_settings_updated",
			TargetType: "permission",
			TargetID:   "",
			Payload: map[string]any{
				"workspace_id":                   workspaceID,
				"allowlist":                      allowlist,
				"actor_user_id":                  actorUserID,
				"default_agent_id":               defaultAgentID,
				"requirement_collector_agent_id": collectorAgentID,
			},
		})
	})
	if err != nil {
		return AgentSettings{}, err
	}
	return s.GetAgentSettings(ctx, p)
}
