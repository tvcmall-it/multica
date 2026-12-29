"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@multica/ui/components/ui/select";
import {
  Bot,
  CircleUser,
  Eye,
  Settings as SettingsIcon,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ticketApi } from "./api";
import { mapAgentSettings } from "./agent-settings";
import { useT } from "../i18n";
import { PageHeader } from "../layout/page-header";
import { useOptionalNavigation } from "../navigation";
import { InitialAvatar } from "./labels";
import {
  getTicketAgentSettings,
  replaceTicketAgentSettings,
} from "./mock-data";
import {
  TICKET_SETTINGS_ANCHOR_ATTR,
  TicketSettingsCard,
  TicketSettingsInfoNote,
  TicketSettingsRow,
  TicketSettingsSection,
  TicketSettingsTab,
} from "./components/ticket-settings-layout";
import type {
  TicketAgentSettingAgent,
  TicketAgentSettingMember,
  TicketAgentSettings,
} from "./types";
import { TicketWorkbenchShell } from "./workbench-shell";

const NONE_VALUE = "__none__";
const SELECT_TRIGGER_CLASS = "h-8 w-full";

export function TicketsSettingsPage() {
  const { t } = useT("tickets");
  const navigation = useOptionalNavigation();
  const settingsTab =
    navigation?.searchParams.get("tab") === "requirements"
      ? "requirements"
      : "runtime";
  const sectionParam = navigation?.searchParams.get("section") ?? null;
  const tabTitle =
    settingsTab === "runtime"
      ? t(($) => $.settings.runtime_section)
      : t(($) => $.nav.settings_requirements);
  const TabIcon = settingsTab === "runtime" ? Bot : SettingsIcon;
  const initial = useMemo(() => getTicketAgentSettings(), []);
  const [saved, setSaved] = useState<TicketAgentSettings>(initial);
  const [workspaceId, setWorkspaceId] = useState(initial.workspaceId);
  const [actorUserId, setActorUserId] = useState(initial.actorUserId);
  const [defaultAgentId, setDefaultAgentId] = useState(
    initial.defaultAgentId ?? "",
  );
  const [requirementCollectorAgentId, setRequirementCollectorAgentId] =
    useState(initial.requirementCollectorAgentId ?? "");
  const [allowlist, setAllowlist] = useState<string[]>(initial.allowlist);
  const [members, setMembers] = useState<TicketAgentSettingMember[]>(initial.members);
  const [agents, setAgents] = useState<TicketAgentSettingAgent[]>(initial.agents);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void ticketApi
      .getAgentSettings()
      .then((dto) => {
        if (!active) return;
        const mapped = mapAgentSettings(dto);
        replaceTicketAgentSettings(mapped);
        setSaved(mapped);
        setWorkspaceId(mapped.workspaceId);
        setActorUserId(mapped.actorUserId);
        setDefaultAgentId(mapped.defaultAgentId ?? "");
        setRequirementCollectorAgentId(mapped.requirementCollectorAgentId ?? "");
        setAllowlist(mapped.allowlist);
        setMembers(mapped.members);
        setAgents(mapped.agents);
      })
      .catch(() => {
        // Keep the hydrated cache when the settings request is unavailable.
      });
    return () => {
      active = false;
    };
  }, []);

  const readOnly = !saved.canManage;
  const dirty =
    workspaceId !== saved.workspaceId ||
    actorUserId !== saved.actorUserId ||
    defaultAgentId !== (saved.defaultAgentId ?? "") ||
    requirementCollectorAgentId !==
      (saved.requirementCollectorAgentId ?? "") ||
    JSON.stringify([...allowlist].sort()) !==
      JSON.stringify([...saved.allowlist].sort());

  useEffect(() => {
    if (!sectionParam) return;
    let cancelled = false;
    let flashTimer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    const find = () => {
      if (cancelled) return;
      const target = contentRef.current?.querySelector<HTMLElement>(
        `[${TICKET_SETTINGS_ANCHOR_ATTR}="${CSS.escape(sectionParam)}"]`,
      );
      if (!target) {
        if (Date.now() - startedAt < 1500) requestAnimationFrame(find);
        return;
      }
      target.scrollIntoView?.({ block: "center", behavior: "smooth" });
      target.setAttribute("data-flash", "true");
      flashTimer = setTimeout(() => target.removeAttribute("data-flash"), 1600);
    };
    requestAnimationFrame(find);
    return () => {
      cancelled = true;
      if (flashTimer) clearTimeout(flashTimer);
    };
  }, [sectionParam, settingsTab]);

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

  const defaultAgentOptions = useMemo(() => {
    const candidates =
      allowlist.length > 0
        ? agents.filter((agent) => allowlist.includes(agent.id))
        : agents;
    const options = [...candidates];
    if (
      defaultAgentId &&
      !options.some((agent) => agent.id === defaultAgentId)
    ) {
      const fallback = agents.find((agent) => agent.id === defaultAgentId);
      if (fallback) options.push(fallback);
    }
    return options;
  }, [agents, allowlist, defaultAgentId]);

  const workspaceItems = useMemo(
    () => [
      { value: NONE_VALUE, label: t(($) => $.settings.workspace_unset) },
      ...workspaceOptions.map((option) => ({
        value: option.id,
        label: option.label,
      })),
    ],
    [t, workspaceOptions],
  );

  const actorItems = useMemo(
    () => [
      { value: NONE_VALUE, label: t(($) => $.settings.actor_unset) },
      ...actorOptions.map((option) => ({
        value: option.id,
        label: option.label,
      })),
    ],
    [actorOptions, t],
  );

  const defaultAgentItems = useMemo(
    () => [
      { value: NONE_VALUE, label: t(($) => $.settings.default_agent_unset) },
      ...defaultAgentOptions.map((agent) => ({
        value: agent.id,
        label: agent.name,
      })),
    ],
    [defaultAgentOptions, t],
  );

  const requirementCollectorItems = useMemo(
    () => [
      {
        value: NONE_VALUE,
        label: t(($) => $.settings.requirement_collector_unset),
      },
      ...defaultAgentOptions.map((agent) => ({
        value: agent.id,
        label: agent.name,
      })),
    ],
    [defaultAgentOptions, t],
  );

  const selectedDefaultAgent = defaultAgentId
    ? defaultAgentOptions.find((agent) => agent.id === defaultAgentId) ??
      agents.find((agent) => agent.id === defaultAgentId)
    : undefined;
  const selectedCollectorAgent = requirementCollectorAgentId
    ? defaultAgentOptions.find(
        (agent) => agent.id === requirementCollectorAgentId,
      ) ?? agents.find((agent) => agent.id === requirementCollectorAgentId)
    : undefined;

  const changeWorkspace = async (nextWorkspaceId: string) => {
    setWorkspaceId(nextWorkspaceId);
    setActorUserId("");
    setDefaultAgentId("");
    setRequirementCollectorAgentId("");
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
    if (!checked) {
      setDefaultAgentId((current) => (current === agentId ? "" : current));
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const dto = await ticketApi.updateAgentSettings({
        workspace_id: workspaceId,
        allowlist,
        default_agent_id: defaultAgentId,
        requirement_collector_agent_id: requirementCollectorAgentId,
        actor_user_id: actorUserId,
      });
      const mapped = mapAgentSettings(dto);
      replaceTicketAgentSettings(mapped);
      setSaved(mapped);
      setWorkspaceId(mapped.workspaceId);
      setActorUserId(mapped.actorUserId);
      setDefaultAgentId(mapped.defaultAgentId ?? "");
      setRequirementCollectorAgentId(
        mapped.requirementCollectorAgentId ?? "",
      );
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

  const saveAction = !readOnly ? (
    <Button
      type="button"
      size="sm"
      onClick={() => void save()}
      disabled={saving || loadingOptions || !dirty}
    >
      {saving ? t(($) => $.settings.saving) : t(($) => $.common.save)}
    </Button>
  ) : undefined;

  return (
    <TicketWorkbenchShell active="settings">
      <div
        data-mc="settings-page"
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-page-canvas"
      >
        <PageHeader
          className={cn(
            "transition-[border-color] duration-150 ease-ui-out motion-reduce:transition-none",
            scrolled ? "border-surface-border" : "border-transparent",
          )}
        >
          <div
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2 px-2 text-body font-medium transition-opacity duration-150 ease-ui-out motion-reduce:transition-none",
              scrolled
                ? "opacity-100"
                : "pointer-events-none opacity-0",
            )}
            aria-hidden={!scrolled || undefined}
          >
            <TabIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="truncate">{tabTitle}</span>
          </div>
        </PageHeader>

        <div
          ref={contentRef}
          onScroll={(event) => {
            const nextScrolled = event.currentTarget.scrollTop > 28;
            if (nextScrolled !== scrolled) setScrolled(nextScrolled);
          }}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable_both-edges]"
        >
          <div className="mx-auto w-full max-w-[47.5rem] px-4 pb-12 pt-3 sm:px-6 md:px-10 md:pb-14 md:pt-4">
            <TicketSettingsTab
              title={tabTitle}
              description={
                settingsTab === "runtime"
                  ? t(($) => $.settings.description)
                  : undefined
              }
              actions={saveAction}
            >
              {readOnly && (
                <TicketSettingsInfoNote
                  icon={
                    <Eye
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  }
                >
                  <span className="font-medium text-foreground">
                    {t(($) => $.settings.read_only)}
                  </span>
                </TicketSettingsInfoNote>
              )}

              {settingsTab === "requirements" ? (
                <TicketSettingsSection
                  title={t(($) => $.settings.defaults_section)}
                  anchor="requirements"
                >
                  <TicketSettingsCard>
                    <TicketSettingsRow
                      anchor="default-agent"
                      label={t(($) => $.settings.default_agent_label)}
                      description={t(($) => $.settings.default_agent_hint)}
                      size="select-wide"
                    >
                      <Select
                        items={defaultAgentItems}
                        value={defaultAgentId || NONE_VALUE}
                        onValueChange={(value) =>
                          setDefaultAgentId(
                            !value || value === NONE_VALUE ? "" : value,
                          )
                        }
                        disabled={
                          readOnly ||
                          saving ||
                          !workspaceId ||
                          loadingOptions ||
                          defaultAgentOptions.length === 0
                        }
                      >
                        <SelectTrigger
                          id="ticket-default-agent"
                          size="sm"
                          className="w-full"
                          aria-label={t(
                            ($) => $.settings.default_agent_label,
                          )}
                        >
                          <SelectValue>
                            <span className="flex min-w-0 items-center gap-2">
                              {selectedDefaultAgent ? (
                                <>
                                  <span
                                    aria-hidden="true"
                                    className="flex shrink-0 items-center"
                                  >
                                    <InitialAvatar
                                      name={selectedDefaultAgent.name}
                                      avatarUrl={selectedDefaultAgent.avatarUrl}
                                      size="xs"
                                      kind="agent"
                                    />
                                  </span>
                                  <span className="truncate">
                                    {selectedDefaultAgent.name}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <CircleUser className="size-4 shrink-0 text-muted-foreground" />
                                  <span className="truncate text-muted-foreground">
                                    {t(($) => $.settings.default_agent_unset)}
                                  </span>
                                </>
                              )}
                            </span>
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent align="end">
                          <SelectGroup>
                            <SelectItem value={NONE_VALUE}>
                              <CircleUser className="size-4 shrink-0 text-muted-foreground" />
                              <span className="truncate">
                                {t(($) => $.settings.default_agent_unset)}
                              </span>
                            </SelectItem>
                            {defaultAgentOptions.map((agent) => (
                              <SelectItem key={agent.id} value={agent.id}>
                                <span
                                  aria-hidden="true"
                                  className="flex shrink-0 items-center"
                                >
                                  <InitialAvatar
                                    name={agent.name}
                                    avatarUrl={agent.avatarUrl}
                                    size="xs"
                                    kind="agent"
                                  />
                                </span>
                                <span className="truncate">{agent.name}</span>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </TicketSettingsRow>
                    <TicketSettingsRow
                      anchor="requirement-collector"
                      label={t(($) => $.settings.requirement_collector_label)}
                      description={t(
                        ($) => $.settings.requirement_collector_hint,
                      )}
                      size="select-wide"
                    >
                      <Select
                        items={requirementCollectorItems}
                        value={requirementCollectorAgentId || NONE_VALUE}
                        onValueChange={(value) =>
                          setRequirementCollectorAgentId(
                            !value || value === NONE_VALUE ? "" : value,
                          )
                        }
                        disabled={
                          readOnly ||
                          saving ||
                          !workspaceId ||
                          loadingOptions ||
                          defaultAgentOptions.length === 0
                        }
                      >
                        <SelectTrigger
                          id="ticket-requirement-collector-agent"
                          size="sm"
                          className="w-full"
                          aria-label={t(
                            ($) => $.settings.requirement_collector_label,
                          )}
                        >
                          <SelectValue>
                            <span className="flex min-w-0 items-center gap-2">
                              {selectedCollectorAgent ? (
                                <>
                                  <span
                                    aria-hidden="true"
                                    className="flex shrink-0 items-center"
                                  >
                                    <InitialAvatar
                                      name={selectedCollectorAgent.name}
                                      avatarUrl={
                                        selectedCollectorAgent.avatarUrl
                                      }
                                      size="xs"
                                      kind="agent"
                                    />
                                  </span>
                                  <span className="truncate">
                                    {selectedCollectorAgent.name}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <CircleUser className="size-4 shrink-0 text-muted-foreground" />
                                  <span className="truncate text-muted-foreground">
                                    {t(
                                      ($) =>
                                        $.settings.requirement_collector_unset,
                                    )}
                                  </span>
                                </>
                              )}
                            </span>
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent align="end">
                          <SelectGroup>
                            <SelectItem value={NONE_VALUE}>
                              <CircleUser className="size-4 shrink-0 text-muted-foreground" />
                              <span className="truncate">
                                {t(
                                  ($) =>
                                    $.settings.requirement_collector_unset,
                                )}
                              </span>
                            </SelectItem>
                            {defaultAgentOptions.map((agent) => (
                              <SelectItem key={agent.id} value={agent.id}>
                                <span
                                  aria-hidden="true"
                                  className="flex shrink-0 items-center"
                                >
                                  <InitialAvatar
                                    name={agent.name}
                                    avatarUrl={agent.avatarUrl}
                                    size="xs"
                                    kind="agent"
                                  />
                                </span>
                                <span className="truncate">{agent.name}</span>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </TicketSettingsRow>
                  </TicketSettingsCard>
                </TicketSettingsSection>
              ) : (
                <TicketSettingsSection anchor="runtime">
                  <TicketSettingsCard>
                    <TicketSettingsRow
                      anchor="workspace"
                      label={t(($) => $.settings.workspace_label)}
                      description={t(($) => $.settings.workspace_hint)}
                      size="select-wide"
                    >
                      <Select
                        items={workspaceItems}
                        value={workspaceId || NONE_VALUE}
                        onValueChange={(value) =>
                          void changeWorkspace(
                            !value || value === NONE_VALUE ? "" : value,
                          )
                        }
                        disabled={readOnly || saving}
                      >
                        <SelectTrigger
                          id="ticket-agent-workspace"
                          size="sm"
                          className={SELECT_TRIGGER_CLASS}
                          aria-label={t(($) => $.settings.workspace_label)}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="end">
                          <SelectGroup>
                            {workspaceItems.map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </TicketSettingsRow>

                    <TicketSettingsRow
                      anchor="actor"
                      label={t(($) => $.settings.actor_label)}
                      description={t(($) => $.settings.actor_hint)}
                      size="select-wide"
                    >
                      <Select
                        items={actorItems}
                        value={actorUserId || NONE_VALUE}
                        onValueChange={(value) => {
                          if (value && value !== NONE_VALUE) {
                            setActorUserId(value);
                          } else {
                            setActorUserId("");
                          }
                        }}
                        disabled={
                          readOnly || saving || !workspaceId || loadingOptions
                        }
                      >
                        <SelectTrigger
                          id="ticket-agent-actor"
                          size="sm"
                          className={SELECT_TRIGGER_CLASS}
                          aria-label={t(($) => $.settings.actor_label)}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="end">
                          <SelectGroup>
                            {actorItems.map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </TicketSettingsRow>

                    <div
                      {...{ [TICKET_SETTINGS_ANCHOR_ATTR]: "allowlist" }}
                      className="scroll-mt-6 px-4 py-3.5 transition-colors duration-200 ease-ui-out motion-reduce:transition-none data-[flash=true]:bg-surface-selected"
                    >
                      <div className="text-label font-medium leading-5 text-foreground">
                        {t(($) => $.settings.allowlist_label)}
                      </div>
                      <p className="mt-0.5 text-caption leading-4 text-muted-foreground">
                        {t(($) => $.settings.allowlist_hint)}
                      </p>
                      <div className="mt-3 overflow-hidden rounded-lg border border-surface-border bg-background/40">
                        {!workspaceId ? (
                          <p className="px-3 py-3 text-caption text-muted-foreground">
                            {t(($) => $.settings.select_workspace_first)}
                          </p>
                        ) : loadingOptions ? (
                          <p className="px-3 py-3 text-caption text-muted-foreground">
                            {t(($) => $.settings.loading_agents)}
                          </p>
                        ) : agents.length === 0 ? (
                          <p className="px-3 py-3 text-caption text-muted-foreground">
                            {t(($) => $.settings.no_agents)}
                          </p>
                        ) : (
                          <div className="divide-y divide-surface-border/60">
                            {agents.map((agent) => {
                              const checked = allowlist.includes(agent.id);
                              return (
                                <label
                                  key={agent.id}
                                  className={cn(
                                    "flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40",
                                    (readOnly || saving) &&
                                      "cursor-default opacity-70",
                                  )}
                                >
                                  <Checkbox
                                    checked={checked}
                                    disabled={readOnly || saving}
                                    onCheckedChange={(next) =>
                                      toggleAgent(agent.id, Boolean(next))
                                    }
                                    className="mt-1"
                                  />
                                  <span
                                    aria-hidden="true"
                                    className="mt-0.5 flex shrink-0 items-center"
                                  >
                                    <InitialAvatar
                                      name={agent.name}
                                      avatarUrl={agent.avatarUrl}
                                      size="sm"
                                      kind="agent"
                                    />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-body font-medium text-foreground">
                                      {agent.name}
                                    </span>
                                    {agent.description && (
                                      <span className="mt-0.5 block text-caption text-muted-foreground">
                                        {agent.description}
                                      </span>
                                    )}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </TicketSettingsCard>
                </TicketSettingsSection>
              )}
            </TicketSettingsTab>
          </div>
        </div>
      </div>
    </TicketWorkbenchShell>
  );
}
