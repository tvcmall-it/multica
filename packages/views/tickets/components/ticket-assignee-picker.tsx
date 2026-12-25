"use client";

import type { ReactNode } from "react";
import { CircleUser } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { getTicketAgentSettings } from "../mock-data";
import { InitialAvatar } from "../labels";
import { listMembers, type TeamMember } from "../permissions-data";
import type { Ticket } from "../types";
import { PillButton } from "./pill-button";
import { SearchablePicker } from "./searchable-picker";

export const ASSIGNABLE_MEMBER_ROLES = [
  "owner",
  "admin",
  "product",
  "developer",
] as const;

export interface TicketAssigneeValue {
  type: "none" | "member" | "agent";
  id?: string;
  name: string;
}

export function assigneeValueFromTicket(
  ticket: Pick<
    Ticket,
    "assignee" | "assigneeType" | "assigneeAgentId" | "assigneeMemberId"
  >,
): TicketAssigneeValue {
  const name = ticket.assignee ?? "";
  if (ticket.assigneeType === "agent" && ticket.assigneeAgentId) {
    return { type: "agent", id: ticket.assigneeAgentId, name };
  }
  if (
    ticket.assigneeType === "none" ||
    !name ||
    name === "未分配" ||
    name === "待分配"
  ) {
    return { type: "none", name: "" };
  }
  if (ticket.assigneeType === "member") {
    return { type: "member", id: ticket.assigneeMemberId, name };
  }
  const agent = getTicketAgentSettings().agents.find(
    (item) => item.name === name,
  );
  if (agent) return { type: "agent", id: agent.id, name: agent.name };
  return { type: "member", id: ticket.assigneeMemberId, name };
}

export function agentValueFromTicket(
  ticket: Pick<
    Ticket,
    "agentId" | "agentName" | "assigneeType" | "assigneeAgentId" | "assignee"
  >,
): TicketAssigneeValue {
  const agentId =
    ticket.agentId ||
    (ticket.assigneeType === "agent" ? ticket.assigneeAgentId : undefined);
  if (!agentId) return { type: "none", name: "" };
  const name =
    ticket.agentName ||
    (ticket.assigneeType === "agent" ? ticket.assignee : "") ||
    getTicketAgentSettings().agents.find((agent) => agent.id === agentId)?.name ||
    "";
  return { type: "agent", id: agentId, name };
}

export function TicketAssigneePicker({
  value,
  onChange,
  allowUnassigned = false,
  includeMembers = true,
  includeAgents = true,
  disabled = false,
  label,
  placeholder,
  searchPlaceholder,
  triggerVariant = "pill",
  className,
}: {
  value: TicketAssigneeValue;
  onChange: (value: TicketAssigneeValue) => void;
  allowUnassigned?: boolean;
  includeMembers?: boolean;
  includeAgents?: boolean;
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  triggerVariant?: "pill" | "inline";
  className?: string;
}) {
  const { t } = useT("tickets");
  const unassignedLabel = placeholder ?? t(($) => $.common.unassigned);
  const agents = getTicketAgentSettings().agents;
  const members = listMembers();
  const unassigned = value.type === "none";
  const selectedAgent =
    value.type === "agent"
      ? agents.find((agent) => agent.id === value.id) ??
        (value.id ? { id: value.id, name: value.name, avatarUrl: undefined } : undefined)
      : undefined;
  const selectedMember =
    value.type === "member"
      ? members.find(
          (member) =>
            (value.id && member.id === value.id) ||
            member.name === value.name,
        )
      : undefined;
  const displayName = unassigned
    ? unassignedLabel
    : selectedAgent?.name || selectedMember?.name || value.name || unassignedLabel;
  const resolvedSearchPlaceholder =
    searchPlaceholder ?? t(($) => $.detail.search_assignee);

  type Option = {
    value: string;
    label: string;
    icon?: ReactNode;
  };
  const groups: { label?: string; options: Option[] }[] = [];
  if (allowUnassigned) {
    groups.push({
      options: [
        {
          value: "",
          label: unassignedLabel,
          icon: <CircleUser className="size-3.5 text-muted-foreground" />,
        },
      ],
    });
  }
  if (includeAgents && agents.length > 0) {
    groups.push({
      label: t(($) => $.discussion.agent_badge),
      options: agents.map((agent) => ({
        value: `agent:${agent.id}`,
        label: agent.name,
        icon: (
          <InitialAvatar
            name={agent.name}
            avatarUrl={agent.avatarUrl}
            size="sm"
            kind="agent"
          />
        ),
      })),
    });
  }
  const memberOptions = members
    .filter((member) => {
      if (
        !(ASSIGNABLE_MEMBER_ROLES as readonly string[]).includes(member.role)
      ) {
        return false;
      }
      return member.status !== "suspended";
    })
    .map((member) => ({
      value: `member:${member.id}`,
      label: member.name,
      member,
    }));
  // De-duplicate legacy rows that share a display name.
  const seenMembers = new Set<string>();
  const uniqueMemberOptions = memberOptions.filter((option) => {
    if (seenMembers.has(option.label)) return false;
    seenMembers.add(option.label);
    return true;
  });
  if (includeMembers && uniqueMemberOptions.length > 0) {
    groups.push({
      label: t(($) => $.detail.members_label),
      options: uniqueMemberOptions.map(({ member, ...option }) => ({
        ...option,
        icon: (
          <InitialAvatar
            name={member.name}
            avatarUrl={member.avatarUrl}
            size="sm"
          />
        ),
      })),
    });
  }

  const selectedOptionValue = unassigned
    ? ""
    : selectedAgent
      ? `agent:${selectedAgent.id}`
      : selectedMember
        ? `member:${selectedMember.id}`
        : "";

  const handleSelect = (raw: string) => {
    if (!raw) {
      onChange({ type: "none", name: "" });
      return;
    }
    if (raw.startsWith("agent:")) {
      const id = raw.slice("agent:".length);
      const agent = agents.find((item) => item.id === id);
      onChange({ type: "agent", id, name: agent?.name ?? id });
      return;
    }
    if (raw.startsWith("member:")) {
      const id = raw.slice("member:".length);
      const member = members.find((item) => item.id === id) as
        | TeamMember
        | undefined;
      if (member) {
        onChange({ type: "member", id: member.id, name: member.name });
      }
    }
  };

  const avatar: ReactNode = unassigned ? (
    <CircleUser className="size-3.5 shrink-0 text-muted-foreground" />
  ) : selectedAgent ? (
    <InitialAvatar
      name={selectedAgent.name}
      avatarUrl={selectedAgent.avatarUrl}
      size={triggerVariant === "inline" ? "xs" : "sm"}
      kind="agent"
    />
  ) : (
    <InitialAvatar
      name={displayName}
      avatarUrl={selectedMember?.avatarUrl}
      size={triggerVariant === "inline" ? "xs" : "sm"}
    />
  );

  const trigger =
    triggerVariant === "inline" ? (
      <button
        type="button"
        disabled={disabled}
        className={cn(
          "-mx-1 inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-xs px-1 text-label text-foreground transition-colors outline-none hover:bg-accent/30 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring data-popup-open:bg-accent disabled:cursor-default disabled:hover:bg-transparent",
          className,
        )}
      >
        {avatar}
        <span className="truncate">{displayName}</span>
      </button>
    ) : (
      <PillButton
        disabled={disabled}
        className={cn(disabled && "cursor-default opacity-100", className)}
      >
        {avatar}
        <span className="max-w-32 truncate">
          {label ? (
            <>
              <span className="text-muted-foreground">{label}</span>
              <span className="text-foreground"> · </span>
            </>
          ) : null}
          <span className="text-foreground">{displayName}</span>
        </span>
      </PillButton>
    );

  if (disabled) return trigger;

  return (
    <SearchablePicker
      title={label ?? t(($) => $.common.assignee)}
      searchPlaceholder={resolvedSearchPlaceholder}
      groups={groups}
      selected={selectedOptionValue}
      onSelect={handleSelect}
      trigger={trigger}
    />
  );
}
