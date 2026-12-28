"use client";

import { useEffect, useMemo, useState } from "react";
import { Archive, Check, Inbox, Search } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Input } from "@multica/ui/components/ui/input";
import { cn } from "@multica/ui/lib/utils";
import { useNavigation } from "../navigation";
import { useT } from "../i18n";
import { PanelHeader } from "../layout/panel-nav";
import { AppLink } from "../navigation";
import { TicketWorkbenchShell } from "./workbench-shell";
import { ticketPaths } from "./routes";
import {
  findProject,
  listTickets,
} from "./mock-data";
import {
  InitialAvatar,
  PriorityIcon,
  StatusBadge,
  TicketStatusIcon,
  useTicketLabels,
} from "./labels";
import { TicketTypeIcon } from "./components/ticket-icons";
import type { Ticket } from "./types";

type InboxTab = "needs_me" | "updates" | "archived";

function tabFromSearch(value: string | null): InboxTab {
  return value === "updates" || value === "archived" ? value : "needs_me";
}

function ticketSummary(ticket: Ticket): string {
  const text = ticket.description.trim();
  if (!text) return "";
  return text.length > 160 ? `${text.slice(0, 160)}...` : text;
}

export function TicketsInboxPage() {
  const { t } = useT("tickets");
  const { t: tInbox } = useT("inbox");
  const labels = useTicketLabels();
  const { searchParams, push } = useNavigation();
  const tickets = useMemo(() => listTickets(), []);
  const requestedTab = tabFromSearch(searchParams.get("view"));
  const requestedTicket = searchParams.get("ticket") ?? "";
  const [tab, setTab] = useState<InboxTab>(requestedTab);
  const [selectedId, setSelectedId] = useState(requestedTicket);
  const [query, setQuery] = useState("");
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [archivedIds, setArchivedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setTab(requestedTab);
  }, [requestedTab]);

  useEffect(() => {
    if (requestedTicket) setSelectedId(requestedTicket);
  }, [requestedTicket]);

  const unreadCount = tickets.filter((ticket) => !readIds.has(ticket.id) && !archivedIds.has(ticket.id)).length;
  const archivedCount = archivedIds.size;
  const visibleTickets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tickets.filter((ticket) => {
      const archived = archivedIds.has(ticket.id);
      if (tab === "archived" ? !archived : archived) return false;
      if (tab === "needs_me" && readIds.has(ticket.id)) return false;
      if (tab === "updates" && !readIds.has(ticket.id)) return false;
      if (!needle) return true;
      const project = findProject(ticket.projectId)?.name ?? "";
      return [ticket.ticketNumber, ticket.title, ticket.reporterName, project]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [archivedIds, query, readIds, tab, tickets]);

  const selected = tickets.find((ticket) => ticket.id === selectedId) ?? visibleTickets[0];

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
  }, [selected, selectedId]);

  const selectTab = (next: InboxTab) => {
    setTab(next);
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", next);
    if (selected?.id) params.set("ticket", selected.id);
    push(`${ticketPaths.ticketsInbox()}?${params.toString()}`);
  };

  const selectTicket = (ticket: Ticket) => {
    setSelectedId(ticket.id);
    setReadIds((current) => {
      const next = new Set(current);
      next.add(ticket.id);
      return next;
    });
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", tab);
    params.set("ticket", ticket.id);
    push(`${ticketPaths.ticketsInbox()}?${params.toString()}`);
  };

  const archiveSelected = () => {
    if (!selected) return;
    setArchivedIds((current) => new Set(current).add(selected.id));
    const next = visibleTickets.find((ticket) => ticket.id !== selected.id);
    setSelectedId(next?.id ?? "");
  };

  const restoreSelected = () => {
    if (!selected) return;
    setArchivedIds((current) => {
      const next = new Set(current);
      next.delete(selected.id);
      return next;
    });
  };

  const tabItems: Array<{ id: InboxTab; label: string; count: number }> = [
    { id: "needs_me", label: tInbox(($) => $.list.needs_me_title), count: unreadCount },
    { id: "updates", label: tInbox(($) => $.list.updates_title), count: Math.max(0, tickets.length - unreadCount - archivedCount) },
    { id: "archived", label: tInbox(($) => $.list.archived_title), count: archivedCount },
  ];

  return (
    <TicketWorkbenchShell active="tickets">
      <div className="flex min-h-0 flex-1">
        <section className="flex min-h-0 w-[clamp(260px,30vw,360px)] shrink-0 flex-col border-r border-border bg-surface">
          <PanelHeader
            as="h1"
            title={tInbox(($) => $.page.title)}
            meta={<span className="text-caption tabular-nums text-muted-foreground">{unreadCount}</span>}
            leading={<Inbox className="size-4 text-muted-foreground" aria-hidden />}
          >
            <IconButton
              label={tInbox(($) => $.filters.tooltip)}
              tooltipSide="bottom"
              className="text-muted-foreground"
            >
              <Search className="size-4" />
            </IconButton>
          </PanelHeader>

          <div className="border-b border-border px-3 pb-2">
            <div className="flex items-center gap-1 rounded-md bg-muted/40 p-1">
              {tabItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  className={cn(
                    "flex min-w-0 flex-1 items-center justify-center gap-1 rounded px-2 py-1.5 text-caption transition-colors duration-150 ease-ui-out motion-reduce:transition-none",
                    tab === item.id
                      ? "bg-surface-raised font-medium text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span className="truncate">{item.label}</span>
                  <span className="tabular-nums text-micro text-muted-foreground">{item.count}</span>
                </button>
              ))}
            </div>
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t(($) => $.workbench.search_placeholder)}
                className="h-8 ps-8 text-caption"
                aria-label={t(($) => $.workbench.search_placeholder)}
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {visibleTickets.length === 0 ? (
              <div className="flex h-full items-center justify-center px-6 text-center text-caption text-muted-foreground">
                {tab === "archived" ? tInbox(($) => $.list.archived_empty) : tInbox(($) => $.list.empty)}
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {visibleTickets.map((ticket) => {
                  const project = findProject(ticket.projectId);
                  const unread = !readIds.has(ticket.id);
                  return (
                    <li key={ticket.id}>
                      <button
                        type="button"
                        onClick={() => selectTicket(ticket)}
                        className={cn(
                          "group flex w-full items-start gap-2 px-4 py-3 text-left transition-colors duration-150 ease-ui-out hover:bg-surface-hover motion-reduce:transition-none",
                          selected?.id === ticket.id && "bg-brand/5",
                        )}
                      >
                        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                          <TicketStatusIcon status={ticket.status} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="text-micro tabular-nums text-muted-foreground">{ticket.ticketNumber}</span>
                            {unread ? <span className="size-1.5 rounded-full bg-brand" aria-label={tInbox(($) => $.context_menu.mark_unread)} /> : null}
                          </span>
                          <span className={cn("mt-1 block truncate text-body", unread ? "font-medium text-foreground" : "text-foreground/80")}>
                            {ticket.title}
                          </span>
                          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-micro text-muted-foreground">
                            <span className="truncate">{project?.name ?? t(($) => $.common.no_project)}</span>
                            <span aria-hidden>·</span>
                            <span className="truncate">{ticket.updatedAt}</span>
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <section className="min-w-0 flex-1 overflow-y-auto bg-page-canvas">
          {selected ? (
            <div className="mx-auto w-full max-w-[980px]">
              <header className="flex min-h-12 items-center gap-3 border-b border-border px-5 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-micro tabular-nums text-muted-foreground">{selected.ticketNumber}</p>
                  <h2 className="truncate text-body font-medium text-foreground">{selected.title}</h2>
                </div>
                <IconButton
                  label={tab === "archived" ? tInbox(($) => $.context_menu.unarchive) : tInbox(($) => $.context_menu.archive)}
                  tooltipSide="bottom"
                  onClick={tab === "archived" ? restoreSelected : archiveSelected}
                >
                  {tab === "archived" ? <Check className="size-4" /> : <Archive className="size-4" />}
                </IconButton>
                <AppLink
                  href={ticketPaths.ticketDetail(selected.ticketNumber)}
                  className="rounded-md px-2 py-1 text-caption text-muted-foreground transition-colors duration-150 ease-ui-out hover:bg-surface-hover hover:text-foreground motion-reduce:transition-none"
                >
                  {tInbox(($) => $.detail.open_app)}
                </AppLink>
              </header>

              <div className="space-y-5 px-6 py-6">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={selected.status === "launched" ? "success" : selected.status === "deferred" ? "muted" : "info"}>
                    <TicketStatusIcon status={selected.status} />
                    {labels.status[selected.status]}
                  </StatusBadge>
                  <StatusBadge tone={selected.priority === "p0" ? "danger" : selected.priority === "p1" ? "warning" : "neutral"}>
                    <PriorityIcon priority={selected.priority} />
                    {labels.priority[selected.priority]}
                  </StatusBadge>
                  <StatusBadge tone="neutral">
                    <TicketTypeIcon type={selected.type} />
                    {labels.type[selected.type]}
                  </StatusBadge>
                </div>

                <article className="rounded-xl border border-border bg-surface-raised p-5 shadow-sm">
                  <div className="flex items-center gap-2 text-caption text-muted-foreground">
                    <InitialAvatar name={selected.reporterName} size="sm" />
                    <span>{selected.reporterName}</span>
                    <span aria-hidden>·</span>
                    <span>{selected.updatedAt}</span>
                  </div>
                  <p className="mt-4 whitespace-pre-wrap text-body leading-7 text-foreground">
                    {ticketSummary(selected) || tInbox(($) => $.detail.select_prompt)}
                  </p>
                </article>

                <div className="grid gap-3 sm:grid-cols-2">
                  <DetailField label={t(($) => $.common.project)} value={findProject(selected.projectId)?.name ?? t(($) => $.common.no_project)} />
                  <DetailField label={t(($) => $.common.assignee)} value={selected.assignee} />
                  <DetailField label={t(($) => $.common.status)} value={labels.status[selected.status]} />
                  <DetailField label={t(($) => $.common.priority)} value={labels.priority[selected.priority]} />
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center px-6 text-center text-body text-muted-foreground">
              {tInbox(($) => $.detail.select_prompt)}
            </div>
          )}
        </section>
      </div>
    </TicketWorkbenchShell>
  );
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-raised px-4 py-3">
      <p className="text-micro text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-caption font-medium text-foreground">{value}</p>
    </div>
  );
}
