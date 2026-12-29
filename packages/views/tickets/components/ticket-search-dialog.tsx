"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Command as CommandPrimitive } from "cmdk";
import { createShortcutChord } from "@multica/core/shortcuts";
import { Kbd } from "@multica/ui/components/ui/kbd";
import { CircleUser, Clock, ListTodo, Search, Send, Settings as SettingsIcon, SquarePen } from "@multica/ui/icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { useT } from "../../i18n";
import { useNavigation } from "../../navigation";
import { ShortcutKeycaps } from "../../common/shortcut-keycaps";
import { HighlightText } from "../../search/highlight-text";
import { scoreText } from "../../search/matching";
import { InitialAvatar, TicketStatusIcon, useTicketLabels } from "../labels";
import { listProjects, listTickets } from "../mock-data";
import { ticketPaths } from "../routes";
import type { Ticket } from "../types";
import { sortTicketList } from "./view-config";

const ESCAPE = createShortcutChord("Escape");
const UP = createShortcutChord("Up");
const DOWN = createShortcutChord("Down");
const ENTER = createShortcutChord("Enter");
const OPEN_IN_NEW_TAB = createShortcutChord("Enter", { primary: true });

const GROUP_CLASS =
  "px-1.5 py-0.5 not-first:mt-1.5 [&_[cmdk-group-heading]]:flex [&_[cmdk-group-heading]]:min-w-0 [&_[cmdk-group-heading]]:items-center [&_[cmdk-group-heading]]:gap-1.5 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-1 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-items]]:flex [&_[cmdk-group-items]]:flex-col [&_[cmdk-group-items]]:gap-0.5";

const ROW_CLASS =
  "group/row flex min-h-[var(--issue-row-height)] cursor-default select-none items-center gap-2.5 rounded-menu-item px-2.5 py-1 text-body outline-none transition-[background-color,color,opacity] duration-100 motion-reduce:transition-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-selected:bg-menu-item-hover data-selected:text-menu-item-hover-foreground active:bg-surface-selected data-selected:[&_svg_.icon-body]:fill-current";

const ROW_ICON_CLASS =
  "size-4 shrink-0 text-muted-foreground transition-colors group-data-selected/row:text-foreground";

const EMPTY_TICKETS: Ticket[] = [];

interface TicketSearchCommand {
  id: string;
  label: string;
  icon: typeof Search;
  keywords: string[];
  path?: string;
  run?: () => void;
}

function Hint({ keys, children }: { keys: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {keys}
      <span>{children}</span>
    </span>
  );
}

function PrefixHint({ prefix, children }: { prefix: string; children: ReactNode }) {
  return (
    <Hint keys={<Kbd aria-hidden="true" compact>{prefix}</Kbd>}>
      {children}
    </Hint>
  );
}

export function TicketSearchDialog({
  open,
  onOpenChange,
  onCreateTicket,
  canCreate = true,
  restricted = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreateTicket: () => void;
  /** Roles without submit_ticket cannot open the create dialog. */
  canCreate?: boolean;
  /** Restricted roles only see tickets they submitted and cannot browse others. */
  restricted?: boolean;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const navigation = useNavigation();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const newTabIntentRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelected("");
      newTabIntentRef.current = false;
    }
  }, [open]);

  const tickets = listTickets().filter((ticket) => !ticket.archivedAt);
  const projects = listProjects();
  const projectNames = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects],
  );

  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const navigateTo = useCallback(
    (path: string) => {
      const newTab = newTabIntentRef.current;
      newTabIntentRef.current = false;
      close();
      if (newTab) {
        const url = navigation.getShareableUrl(path);
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      navigation.push(path);
    },
    [close, navigation],
  );

  const commands = useMemo<TicketSearchCommand[]>(() => {
    const list: TicketSearchCommand[] = [];
    if (canCreate) {
      list.push({
        id: "new_ticket",
        label: t(($) => $.search.commands.new_ticket),
        icon: SquarePen,
        keywords: ["new", "create", "ticket", "xinjian", "gongdan"],
        run: () => {
          close();
          onCreateTicket();
        },
      });
    }
    if (!restricted) {
      list.push(
        {
          id: "all_tickets",
          label: t(($) => $.search.commands.all_tickets),
          icon: ListTodo,
          keywords: ["all", "tickets", "quanbu", "gongdan"],
          path: ticketPaths.tickets(),
        },
        {
          id: "mine",
          label: t(($) => $.search.commands.mine),
          icon: CircleUser,
          keywords: ["mine", "assigned", "daiwo", "chuli"],
          path: `${ticketPaths.tickets()}?scope=mine`,
        },
      );
    }
    list.push({
      id: "submitted",
      label: t(($) => $.search.commands.submitted),
      icon: Send,
      keywords: ["submitted", "my", "wo", "tijiao"],
      path: `${ticketPaths.tickets()}?scope=submitted`,
    });
    if (!restricted) {
      list.push(
        {
          id: "all_tasks",
          label: t(($) => $.search.commands.all_tasks),
          icon: ListTodo,
          keywords: ["tasks", "renwu"],
          path: ticketPaths.ticketsTasks(),
        },
        {
          id: "my_tasks",
          label: t(($) => $.search.commands.my_tasks),
          icon: CircleUser,
          keywords: ["my", "tasks", "wode", "renwu"],
          path: `${ticketPaths.ticketsTasks()}?view=my_work`,
        },
        {
          id: "settings",
          label: t(($) => $.search.commands.settings),
          icon: SettingsIcon,
          keywords: ["settings", "shezhi"],
          path: ticketPaths.ticketSettings(),
        },
      );
    }
    return list;
  }, [canCreate, close, onCreateTicket, restricted, t]);

  const raw = query.trim();
  const firstChar = raw.charAt(0);
  const scope: "all" | "commands" | "tickets" =
    firstChar === ">" ? "commands" : firstChar === "#" ? "tickets" : "all";
  const needle = (scope === "all" ? raw : raw.slice(1).trim()).toLowerCase();
  const hasQuery = needle.length > 0;

  const commandHits = useMemo(() => {
    if (scope === "tickets") return [];
    if (!hasQuery) {
      return scope === "commands"
        ? commands
        : commands.filter((command) => command.id === "new_ticket");
    }
    return commands
      .map((command) => {
        const score = Math.max(
          scoreText(command.label, needle),
          ...command.keywords.map((keyword) => scoreText(keyword, needle)),
        );
        return { command, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((item) => item.command);
  }, [commands, hasQuery, needle, scope]);

  const ticketHits = useMemo(() => {
    if (scope === "commands") return EMPTY_TICKETS;
    if (!hasQuery) {
      if (scope === "tickets") return EMPTY_TICKETS;
      return sortTicketList(tickets, "updated", "desc").slice(0, 8);
    }
    const scored = tickets
      .map((ticket) => {
        const projectName = ticket.projectId
          ? (projectNames.get(ticket.projectId) ?? "")
          : "";
        const fields: Array<[string, number]> = [
          [ticket.title, 100],
          [ticket.ticketNumber, 95],
          [ticket.description, 28],
          [ticket.reporterName, 45],
          [ticket.assignee, 45],
          [ticket.agentName ?? "", 40],
          [projectName, 35],
          [labels.type[ticket.type], 30],
          [labels.source[ticket.source], 30],
          [labels.status[ticket.status], 28],
        ];
        let best = 0;
        for (const [value, weight] of fields) {
          if (!value) continue;
          const score = scoreText(value, needle);
          if (score > 0) best = Math.max(best, score + weight / 100);
        }
        return { ticket, score: best };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return b.ticket.updatedAt.localeCompare(a.ticket.updatedAt);
      })
      .slice(0, 30);
    return scored.map((item) => item.ticket);
  }, [
    hasQuery,
    labels.source,
    labels.status,
    labels.type,
    needle,
    projectNames,
    scope,
    tickets,
  ]);

  const itemValues = useMemo(
    () => [
      ...commandHits.map((command) => `command:${command.id}`),
      ...ticketHits.map((ticket) => `ticket:${ticket.id}`),
    ],
    [commandHits, ticketHits],
  );
  const effectiveSelected = itemValues.includes(selected)
    ? selected
    : (itemValues[0] ?? "");

  const runCommand = useCallback(
    (command: TicketSearchCommand) => {
      newTabIntentRef.current = false;
      if (command.run) {
        command.run();
        return;
      }
      if (command.path) navigateTo(command.path);
    },
    [navigateTo],
  );

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Home" || event.key === "End") {
      event.stopPropagation();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-[20%] translate-y-0 overflow-hidden p-0 sm:max-w-[640px]!"
        showCloseButton={false}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{t(($) => $.search.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.search.description)}</DialogDescription>
        </DialogHeader>
        <CommandPrimitive
          data-mc="ticket-search-palette"
          label={t(($) => $.search.title)}
          shouldFilter={false}
          value={effectiveSelected}
          onValueChange={setSelected}
          onPointerDownCapture={(event) => {
            newTabIntentRef.current = event.metaKey || event.ctrlKey;
          }}
          onKeyDownCapture={(event) => {
            if (event.key === "Enter") {
              newTabIntentRef.current = event.metaKey || event.ctrlKey;
            }
          }}
          className="flex size-full flex-col overflow-hidden rounded-dialog bg-transparent text-popover-foreground"
        >
          <div className="flex min-h-12 items-center gap-2.5 border-b border-border/80 px-4 py-3">
            <Search className="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
            <CommandPrimitive.Input
              ref={inputRef}
              autoFocus
              value={query}
              onValueChange={setQuery}
              onKeyDown={handleInputKeyDown}
              placeholder={t(($) => $.search.placeholder)}
              aria-label={t(($) => $.search.placeholder)}
              className="min-w-0 flex-1 bg-transparent text-body-lg outline-none placeholder:text-muted-foreground"
            />
            <ShortcutKeycaps shortcut={ESCAPE} className="hidden shrink-0 sm:inline-flex" />
          </div>

          <CommandPrimitive.List className="max-h-[min(440px,55vh)] overflow-y-auto overflow-x-hidden py-1.5">
            {commandHits.length > 0 && (
              <CommandPrimitive.Group
                heading={hasQuery || scope === "commands" ? t(($) => $.search.groups.commands) : t(($) => $.search.groups.new)}
                className={GROUP_CLASS}
              >
                {commandHits.map((command) => {
                  const Icon = command.icon;
                  return (
                    <CommandPrimitive.Item
                      key={command.id}
                      data-mc="ticket-search-item"
                      data-type="command"
                      value={`command:${command.id}`}
                      onSelect={() => runCommand(command)}
                      className={ROW_CLASS}
                    >
                      <Icon className={ROW_ICON_CLASS} />
                      <span className="min-w-0 flex-1 truncate">
                        <HighlightText text={command.label} query={needle} />
                      </span>
                    </CommandPrimitive.Item>
                  );
                })}
              </CommandPrimitive.Group>
            )}

            {ticketHits.length > 0 && (
              <CommandPrimitive.Group
                heading={
                  hasQuery ? (
                    t(($) => $.search.groups.tickets)
                  ) : (
                    <>
                      <Clock className="size-3" />
                      <span>{t(($) => $.search.groups.recent)}</span>
                    </>
                  )
                }
                className={GROUP_CLASS}
              >
                {ticketHits.map((ticket) => (
                  <CommandPrimitive.Item
                    key={ticket.id}
                    data-mc="ticket-search-item"
                    data-type="ticket"
                    value={`ticket:${ticket.id}`}
                    onSelect={() => navigateTo(ticketPaths.ticketDetail(ticket.id))}
                    className={ROW_CLASS}
                  >
                    <TicketStatusIcon status={ticket.status} className="size-4 shrink-0" />
                    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                      {ticket.ticketNumber}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      <HighlightText text={ticket.title} query={needle} />
                    </span>
                    <span className="ml-auto flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
                      {ticket.assignee && ticket.assignee !== "未分配" && (
                        <InitialAvatar name={ticket.assignee} size="xs" />
                      )}
                      {labels.status[ticket.status]}
                    </span>
                  </CommandPrimitive.Item>
                ))}
              </CommandPrimitive.Group>
            )}

            {itemValues.length === 0 && (
              <div className="px-5 py-4 text-center text-caption text-muted-foreground">
                {scope === "tickets" && raw === "#"
                  ? t(($) => $.search.type_to_find_ticket)
                  : t(($) => $.search.no_results)}
              </div>
            )}
          </CommandPrimitive.List>

          <div className="flex items-center gap-4 border-t border-border/80 bg-surface-hover/50 px-4 py-2 text-caption text-muted-foreground">
            <div className="flex min-w-0 items-center gap-4 overflow-hidden">
              <Hint
                keys={
                  <span className="inline-flex gap-0.5">
                    <ShortcutKeycaps shortcut={UP} decorative />
                    <ShortcutKeycaps shortcut={DOWN} decorative />
                  </span>
                }
              >
                {t(($) => $.search.footer.navigate)}
              </Hint>
              <Hint keys={<ShortcutKeycaps shortcut={ENTER} decorative />}>
                {t(($) => $.search.footer.select)}
              </Hint>
              <Hint keys={<ShortcutKeycaps shortcut={OPEN_IN_NEW_TAB} decorative />}>
                {t(($) => $.search.footer.open_in_new_tab)}
              </Hint>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-4">
              <PrefixHint prefix=">">{t(($) => $.search.footer.prefix_commands)}</PrefixHint>
              <PrefixHint prefix="#">{t(($) => $.search.footer.prefix_tickets)}</PrefixHint>
            </div>
          </div>
        </CommandPrimitive>
      </DialogContent>
    </Dialog>
  );
}
