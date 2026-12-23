"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Settings as SettingsIcon } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ticketApi } from "./api";
import { mapAgentSettings } from "./agent-settings";
import { useT } from "../i18n";
import { PageHeader } from "../layout/page-header";
import {
  getTicketAgentSettings,
  replaceTicketAgentSettings,
} from "./mock-data";
import type {
  TicketAgentSettingAgent,
  TicketAgentSettingMember,
  TicketAgentSettings,
} from "./types";
import { TicketWorkbenchShell } from "./workbench-shell";

const FIELD_CLASS =
  "h-9 w-full rounded-md border border-border bg-background px-2.5 text-body text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60";

export function TicketsSettingsPage() {
  const { t } = useT("tickets");
  const initial = useMemo(() => getTicketAgentSettings(), []);
  const [saved, setSaved] = useState<TicketAgentSettings>(initial);
  const [workspaceId, setWorkspaceId] = useState(initial.workspaceId);
  const [actorUserId, setActorUserId] = useState(initial.actorUserId);
  const [allowlist, setAllowlist] = useState<string[]>(initial.allowlist);
  const [members, setMembers] = useState<TicketAgentSettingMember[]>(initial.members);
  const [agents, setAgents] = useState<TicketAgentSettingAgent[]>(initial.agents);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [saving, setSaving] = useState(false);

  const readOnly = !saved.canManage;
  const dirty =
    workspaceId !== saved.workspaceId ||
    actorUserId !== saved.actorUserId ||
    JSON.stringify([...allowlist].sort()) !==
      JSON.stringify([...saved.allowlist].sort());

  const workspaceOptions = useMemo(() => {
    const options = saved.workspaces.map((workspace) => ({
      id: workspace.id,
      label: `${workspace.name} (${workspace.slug})`,
    }));
    if (
      workspaceId &&
      !options.some((option) => option.id === workspaceId)
    ) {
      options.push({
        id: workspaceId,
        label: saved.workspaceName || workspaceId,
      });
    }
    return options;
  }, [saved.workspaceName, saved.workspaces, workspaceId]);

  const actorOptions = useMemo(() => {
    const options = members.map((member) => ({
      id: member.userId,
      label: member.email ? `${member.name} · ${member.email}` : member.name,
    }));
    if (actorUserId && !options.some((option) => option.id === actorUserId)) {
      options.push({
        id: actorUserId,
        label:
          saved.actorName && saved.actorUserId === actorUserId
            ? saved.actorEmail
              ? `${saved.actorName} · ${saved.actorEmail}`
              : saved.actorName
            : actorUserId,
      });
    }
    return options;
  }, [
    actorUserId,
    members,
    saved.actorEmail,
    saved.actorName,
    saved.actorUserId,
  ]);

  const changeWorkspace = async (nextWorkspaceId: string) => {
    setWorkspaceId(nextWorkspaceId);
    setActorUserId("");
    setAllowlist([]);
    if (!nextWorkspaceId) {
      setMembers([]);
      setAgents([]);
      return;
    }
    setLoadingOptions(true);
    try {
      const options = await ticketApi.getAgentSettingOptions(nextWorkspaceId);
      setMembers(
        options.members.map((member) => ({
          userId: member.user_id,
          name: member.name,
          email: member.email,
        })),
      );
      setAgents(
        options.agents.map((agent) => ({
          id: agent.id,
          name: agent.name,
          description: agent.description || undefined,
        })),
      );
    } catch {
      setMembers([]);
      setAgents([]);
      toast.error(t(($) => $.settings.options_failed));
    } finally {
      setLoadingOptions(false);
    }
  };

  const toggleAgent = (agentId: string, checked: boolean) => {
    setAllowlist((current) => {
      if (checked) {
        return current.includes(agentId) ? current : [...current, agentId];
      }
      return current.filter((id) => id !== agentId);
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const dto = await ticketApi.updateAgentSettings({
        workspace_id: workspaceId,
        allowlist,
        actor_user_id: actorUserId,
      });
      const mapped = mapAgentSettings(dto);
      replaceTicketAgentSettings(mapped);
      setSaved(mapped);
      setWorkspaceId(mapped.workspaceId);
      setActorUserId(mapped.actorUserId);
      setAllowlist(mapped.allowlist);
      setMembers(mapped.members);
      setAgents(mapped.agents);
      toast.success(t(($) => $.settings.saved));
    } catch {
      toast.error(t(($) => $.settings.save_failed));
    } finally {
      setSaving(false);
    }
  };

  return (
    <TicketWorkbenchShell active="settings">
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader>
          <div className="flex min-w-0 flex-1 items-center gap-2 self-stretch">
            <h1 className="flex min-w-0 items-center gap-2 px-2 text-body font-medium">
              <SettingsIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="truncate">{t(($) => $.settings.title)}</span>
            </h1>
          </div>
        </PageHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
            <p className="text-body text-muted-foreground">
              {t(($) => $.settings.description)}
            </p>

            {readOnly && (
              <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-label text-muted-foreground">
                {t(($) => $.settings.read_only)}
              </div>
            )}

            <section className="flex flex-col gap-2">
              <label
                htmlFor="ticket-agent-workspace"
                className="text-label font-medium text-foreground"
              >
                {t(($) => $.settings.workspace_label)}
              </label>
              <select
                id="ticket-agent-workspace"
                value={workspaceId}
                disabled={readOnly || saving}
                onChange={(event) => void changeWorkspace(event.target.value)}
                className={FIELD_CLASS}
              >
                <option value="">{t(($) => $.settings.workspace_unset)}</option>
                {workspaceOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="text-caption text-muted-foreground">
                {t(($) => $.settings.workspace_hint)}
              </p>
            </section>

            <section className="flex flex-col gap-2">
              <label
                htmlFor="ticket-agent-actor"
                className="text-label font-medium text-foreground"
              >
                {t(($) => $.settings.actor_label)}
              </label>
              <select
                id="ticket-agent-actor"
                value={actorUserId}
                disabled={readOnly || saving || !workspaceId || loadingOptions}
                onChange={(event) => setActorUserId(event.target.value)}
                className={FIELD_CLASS}
              >
                <option value="">{t(($) => $.settings.actor_unset)}</option>
                {actorOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="text-caption text-muted-foreground">
                {t(($) => $.settings.actor_hint)}
              </p>
            </section>

            <section className="flex flex-col gap-2">
              <div className="text-label font-medium text-foreground">
                {t(($) => $.settings.allowlist_label)}
              </div>
              <p className="text-caption text-muted-foreground">
                {t(($) => $.settings.allowlist_hint)}
              </p>
              <div className="overflow-hidden rounded-lg border border-border bg-card/30">
                {!workspaceId ? (
                  <p className="px-3 py-3 text-label text-muted-foreground">
                    {t(($) => $.settings.select_workspace_first)}
                  </p>
                ) : loadingOptions ? (
                  <p className="px-3 py-3 text-label text-muted-foreground">
                    {t(($) => $.settings.loading_agents)}
                  </p>
                ) : agents.length === 0 ? (
                  <p className="px-3 py-3 text-label text-muted-foreground">
                    {t(($) => $.settings.no_agents)}
                  </p>
                ) : (
                  <div className="divide-y divide-border/60">
                    {agents.map((agent) => {
                      const checked = allowlist.includes(agent.id);
                      return (
                        <label
                          key={agent.id}
                          className={cn(
                            "flex cursor-pointer items-start gap-2.5 px-3 py-2.5 transition-colors hover:bg-muted/40",
                            (readOnly || saving) && "cursor-default opacity-70",
                          )}
                        >
                          <Checkbox
                            checked={checked}
                            disabled={readOnly || saving}
                            onCheckedChange={(next) =>
                              toggleAgent(agent.id, Boolean(next))
                            }
                            className="mt-0.5"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-body font-medium text-foreground">
                              {agent.name}
                            </span>
                            {agent.description && (
                              <span className="mt-0.5 block text-caption text-muted-foreground">
                                {agent.description}
                              </span>
                            )}
                            <span className="mt-0.5 block truncate font-mono text-caption text-faint-foreground">
                              {agent.id}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {!readOnly && (
              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void save()}
                  disabled={
                    saving || loadingOptions || !dirty
                  }
                >
                  {saving
                    ? t(($) => $.settings.saving)
                    : t(($) => $.common.save)}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </TicketWorkbenchShell>
  );
}
