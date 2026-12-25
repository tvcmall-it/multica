"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  addDaysDateOnly,
  formatDateOnly,
  nextWeekDateOnly,
  todayDateOnly,
} from "@multica/core/issues/date";
import { copyText } from "@multica/ui/lib/clipboard";
import { PinToggleIcon } from "@multica/ui/components/common/toggle-icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import {
  CalendarDays,
  Check,
  CircleUser,
  ExternalLink,
  Hash,
  Link2,
  LocateFixed,
  MoreHorizontal,
  Network,
  Pencil,
  Plus,
  Search,
  Type,
} from "@multica/ui/icons";
import { useLocale, useT } from "../../i18n";
import { ticketPaths } from "../routes";
import { InitialAvatar, PriorityIcon, TicketStatusIcon, useTicketLabels } from "../labels";
import {
  listMembers,
  type PermissionRole,
} from "../permissions-data";
import { getTicketAgentSettings } from "../mock-data";
import { ASSIGNABLE_MEMBER_ROLES } from "./ticket-member-picker";
import type { TicketAssigneeValue } from "./ticket-assignee-picker";
import type { Ticket, TicketPriority, TicketStatus } from "../types";

const STATUS_ORDER: TicketStatus[] = [
  "pending",
  "needs_info",
  "accepted",
  "scheduled",
  "in_progress",
  "launched",
  "deferred",
];

const PRIORITIES: TicketPriority[] = ["p0", "p1", "p2", "p3"];

function MenuLabel({ label, value }: { label: string; value?: string }) {
  return (
    <>
      <span className="flex-1">{label}</span>
      {value ? (
        <span className="max-w-28 truncate text-muted-foreground">{value}</span>
      ) : null}
    </>
  );
}

function normalizeUnassigned(assignee: string) {
  return !assignee || assignee === "未分配" || assignee === "待分配" ? "" : assignee;
}

export function TicketActionsMenu({
  ticket,
  canAddTask,
  onRename,
  onAddTask,
  onStatusChange,
  onPriorityChange,
  onAssigneeChange,
  onDueDateChange,
  onLocateSidebar,
  onViewTasks,
  onViewPlanning,
  onOpenFixTicket,
  canEditContent = true,
  canChangeStatus = true,
}: {
  ticket: Ticket;
  canAddTask: boolean;
  /** Only the reporter can edit content while the ticket is pending. */
  canEditContent?: boolean;
  /** Reviewers can change workflow status. */
  canChangeStatus?: boolean;
  onRename: () => void;
  onAddTask: () => void;
  onStatusChange: (status: TicketStatus) => void;
  onPriorityChange: (priority: TicketPriority) => void;
  onAssigneeChange: (assignee: TicketAssigneeValue) => void;
  onDueDateChange: (dueDate: string) => void;
  onLocateSidebar: () => void;
  onViewTasks: () => void;
  onViewPlanning: () => void;
  onOpenFixTicket?: () => void;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const locale = useLocale();
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("tickets.pinned");
      const list = raw ? (JSON.parse(raw) as string[]) : [];
      setPinned(Array.isArray(list) && list.includes(ticket.ticketNumber));
    } catch {
      setPinned(false);
    }
  }, [ticket.ticketNumber]);

  const togglePinned = () => {
    const next = !pinned;
    setPinned(next);
    try {
      const raw = window.localStorage.getItem("tickets.pinned");
      const list = raw ? (JSON.parse(raw) as string[]) : [];
      const nextList = Array.isArray(list) ? list.filter((id) => id !== ticket.ticketNumber) : [];
      if (next) nextList.push(ticket.ticketNumber);
      window.localStorage.setItem("tickets.pinned", JSON.stringify(nextList));
    } catch {
      // Ignore storage failures; pin state still updates for this session.
    }
    toast.success(next ? t(($) => $.actions.pinned) : t(($) => $.actions.unpinned));
  };

  const ticketUrl =
    typeof window === "undefined"
      ? ticketPaths.ticketDetail(ticket.ticketNumber || ticket.id)
      : `${window.location.origin}${ticketPaths.ticketDetail(ticket.ticketNumber || ticket.id)}`;
  const titleAsLink = `[${ticket.ticketNumber} ${ticket.title}](${ticketUrl})`;
  const currentAssignee = normalizeUnassigned(ticket.assignee);
  const assigneeAgentId =
    ticket.agentId ||
    (ticket.assigneeType === "agent" ? ticket.assigneeAgentId : undefined);
  const assigneeQueryNeedle = assigneeQuery.trim().toLowerCase();
  const agentOptions = getTicketAgentSettings()
    .agents.filter((agent) => agent.name.toLowerCase().includes(assigneeQueryNeedle));
  const members = listMembers().filter(
    (member) =>
      member.status === "active" &&
      ASSIGNABLE_MEMBER_ROLES.includes(member.role) &&
      member.name.toLowerCase().includes(assigneeQueryNeedle),
  );

  const copy = (value: string, successLabel: string) => {
    void copyText(value).then((ok) => {
      if (ok) toast.success(successLabel);
    });
  };

  const dueDateLabel = ticket.dueDate
    ? formatDateOnly(ticket.dueDate, { month: "short", day: "numeric" }, locale)
    : undefined;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <IconButton
            label={t(($) => $.common.more)}
            tooltipSide="bottom"
            className="text-muted-foreground"
          >
            <MoreHorizontal />
          </IconButton>
        }
      />
      <DropdownMenuContent align="end" className="w-auto min-w-56 max-w-80">
        <DropdownMenuItem disabled={!canEditContent} onClick={onRename}>
          <Pencil className="size-3.5" />
          {t(($) => $.actions.rename_ticket)}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!canAddTask} onClick={onAddTask}>
          <Plus className="size-3.5" />
          {t(($) => $.actions.add_task)}
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!canChangeStatus}>
            <TicketStatusIcon status={ticket.status} className="size-3.5" />
            <MenuLabel
              label={t(($) => $.actions.status)}
              value={labels.status[ticket.status]}
            />
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-44">
            {STATUS_ORDER.map((status) => (
              <DropdownMenuItem key={status} onClick={() => onStatusChange(status)}>
                <TicketStatusIcon status={status} className="size-3.5" />
                <span className="flex-1">{labels.status[status]}</span>
                {ticket.status === status && (
                  <Check className="size-3.5 text-muted-foreground" />
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!canEditContent}>
            <PriorityIcon priority={ticket.priority} />
            <MenuLabel
              label={t(($) => $.actions.priority)}
              value={labels.priority[ticket.priority]}
            />
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-36">
            {PRIORITIES.map((priority) => (
              <DropdownMenuItem key={priority} onClick={() => onPriorityChange(priority)}>
                <PriorityIcon priority={priority} className="size-3.5" />
                <span className="flex-1">{labels.priority[priority]}</span>
                {ticket.priority === priority && (
                  <Check className="size-3.5 text-muted-foreground" />
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub onOpenChange={(open) => !open && setAssigneeQuery("")}>
          <DropdownMenuSubTrigger disabled={!canEditContent}>
            {currentAssignee ? (
              <InitialAvatar
                name={currentAssignee}
                size="xs"
                kind={ticket.assigneeType === "agent" ? "agent" : "member"}
              />
            ) : (
              <CircleUser className="size-3.5" />
            )}
            <MenuLabel
              label={t(($) => $.actions.assignee)}
              value={
                currentAssignee || t(($) => $.common.unassigned)
              }
            />
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-64 p-1">
            <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                autoFocus
                value={assigneeQuery}
                onChange={(event) => setAssigneeQuery(event.target.value)}
                placeholder={t(($) => $.detail.search_assignee)}
                aria-label={t(($) => $.detail.search_assignee)}
                className="w-full bg-transparent text-caption text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => onAssigneeChange({ type: "none", name: "" })}
              >
                <CircleUser className="size-3.5 text-muted-foreground" />
                <span className="flex-1 text-muted-foreground">
                  {t(($) => $.common.unassigned)}
                </span>
                {!currentAssignee && <Check className="size-3.5 text-muted-foreground" />}
              </DropdownMenuItem>
              {agentOptions.length > 0 && (
                <>
                  <DropdownMenuLabel>{t(($) => $.discussion.agent_badge)}</DropdownMenuLabel>
                  {agentOptions.map((agent) => {
                    const selected =
                      assigneeAgentId === agent.id ||
                      (!assigneeAgentId &&
                        (ticket.agentName || currentAssignee) === agent.name);
                    return (
                      <DropdownMenuItem
                        key={agent.id}
                        onClick={() =>
                          onAssigneeChange({
                            type: "agent",
                            id: agent.id,
                            name: agent.name,
                          })
                        }
                      >
                        <InitialAvatar name={agent.name} size="sm" kind="agent" />
                        <span className="flex-1 truncate">{agent.name}</span>
                        {selected && <Check className="size-3.5 text-muted-foreground" />}
                      </DropdownMenuItem>
                    );
                  })}
                </>
              )}
              <DropdownMenuLabel>{t(($) => $.detail.members_label)}</DropdownMenuLabel>
              {members.map((member) => (
                <DropdownMenuItem
                  key={member.id}
                  onClick={() =>
                    onAssigneeChange({
                      type: "member",
                      id: member.id,
                      name: member.name,
                    })
                  }
                >
                  <InitialAvatar
                    name={member.name}
                    avatarUrl={member.avatarUrl}
                    size="sm"
                  />
                  <span className="flex-1 truncate">{member.name}</span>
                  {ticket.assigneeType !== "agent" &&
                    currentAssignee === member.name && (
                      <Check className="size-3.5 text-muted-foreground" />
                    )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!canEditContent}>
            <CalendarDays className="size-3.5" />
            <MenuLabel label={t(($) => $.actions.due_date)} value={dueDateLabel} />
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-40">
            <DropdownMenuItem onClick={() => onDueDateChange(todayDateOnly())}>
              {t(($) => $.actions.due_today)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onDueDateChange(addDaysDateOnly(1))}>
              {t(($) => $.actions.due_tomorrow)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onDueDateChange(nextWeekDateOnly())}>
              {t(($) => $.actions.due_next_week)}
            </DropdownMenuItem>
            {ticket.dueDate && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onDueDateChange("")}>
                  {t(($) => $.actions.due_clear)}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          onClick={() => window.open(ticketUrl, "_blank", "noopener,noreferrer")}
        >
          <ExternalLink className="size-3.5" />
          {t(($) => $.actions.open_in_new_tab)}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={togglePinned}>
          <PinToggleIcon pinned={pinned} className="size-3.5" />
          {pinned
            ? t(($) => $.actions.unpin_from_sidebar)
            : t(($) => $.actions.pin_to_sidebar)}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onLocateSidebar}>
          <LocateFixed className="size-3.5" />
          {t(($) => $.actions.locate_in_sidebar)}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => copy(ticketUrl, t(($) => $.actions.link_copied))}>
          <Link2 className="size-3.5" />
          {t(($) => $.actions.copy_link)}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => copy(titleAsLink, t(($) => $.actions.title_link_copied))}
        >
          <Type className="size-3.5" />
          {t(($) => $.actions.copy_title_as_link)}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => copy(ticket.ticketNumber, t(($) => $.actions.identifier_copied))}
        >
          <Hash className="size-3.5" />
          {t(($) => $.actions.copy_identifier)}
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Network className="size-3.5" />
            {t(($) => $.actions.relations)}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-44">
            <DropdownMenuItem onClick={onViewTasks}>
              {t(($) => $.actions.view_tasks)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onViewPlanning}>
              {t(($) => $.actions.view_planning)}
            </DropdownMenuItem>
            {ticket.status === "launched" && onOpenFixTicket && (
              <DropdownMenuItem onClick={onOpenFixTicket}>
                {t(($) => $.detail.action_create_online_fix)}
              </DropdownMenuItem>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Keep permission role import typed for consumers extending assignable roles.
export type { PermissionRole };
