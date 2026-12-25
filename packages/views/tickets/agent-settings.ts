import type { AgentSettingsDTO } from "./api";
import type { TicketAgentSettings } from "./types";

export function mapAgentSettings(dto: AgentSettingsDTO): TicketAgentSettings {
  return {
    workspaceId: dto.workspace_id || "",
    workspaceName: dto.workspace_name || undefined,
    allowlist: dto.allowlist ?? [],
    defaultAgentId: dto.default_agent_id || undefined,
    requirementCollectorAgentId:
      dto.requirement_collector_agent_id || undefined,
    actorUserId: dto.actor_user_id || "",
    actorName: dto.actor_name || undefined,
    actorEmail: dto.actor_email || undefined,
    canManage: Boolean(dto.can_manage),
    workspaces: (dto.workspaces ?? []).map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
    })),
    members: (dto.members ?? []).map((member) => ({
      userId: member.user_id,
      name: member.name,
      email: member.email,
    })),
    agents: (dto.agents ?? []).map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.description || undefined,
      avatarUrl: agent.avatar_url || undefined,
    })),
  };
}
