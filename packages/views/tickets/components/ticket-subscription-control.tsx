"use client";

import { useState } from "react";
import { Search, Users } from "@multica/ui/icons";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import { useT } from "../../i18n";
import { InitialAvatar } from "../labels";
import { listMembers, type TeamMember } from "../permissions-data";
import type { TicketSubscriber } from "../types";

function matchesSubscriber(
  subscriber: TicketSubscriber,
  member: TeamMember,
): boolean {
  return (
    subscriber.id === member.id ||
    (subscriber.email ? subscriber.email === member.email : false) ||
    (!subscriber.email && subscriber.name === member.name)
  );
}

/**
 * Ticket adaptation of Issues' activity-header subscription control:
 * Subscribe/Unsubscribe for the current user plus a clickable subscriber stack
 * that opens the member checklist popover.
 */
export function TicketSubscriptionControl({
  subscribers,
  subscribed,
  onToggle,
  onToggleMember,
}: {
  subscribers: readonly TicketSubscriber[];
  subscribed: boolean;
  onToggle: () => void;
  onToggleMember: (member: TeamMember, subscribed: boolean) => void;
}) {
  const { t } = useT("tickets");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const members = listMembers()
    .filter((member) => member.status === "active")
    .filter((member) => {
      if (!query) return true;
      return (
        member.name.toLowerCase().includes(query) ||
        member.email.toLowerCase().includes(query)
      );
    });

  const triggerContent =
    subscribers.length > 0 ? (
      <span className="inline-flex items-center -space-x-1.5">
        {subscribers.slice(0, 4).map((subscriber) => (
          <span
            key={subscriber.id}
            title={subscriber.name}
            className="inline-flex rounded-full ring-2 ring-background"
          >
            <InitialAvatar
              name={subscriber.name}
              avatarUrl={subscriber.avatarUrl}
              size="md"
            />
          </span>
        ))}
        {subscribers.length > 4 && (
          <span className="inline-flex size-6 items-center justify-center rounded-full bg-muted text-micro font-medium text-muted-foreground ring-2 ring-background">
            +{subscribers.length - 4}
          </span>
        )}
      </span>
    ) : (
      <span className="flex size-6 items-center justify-center rounded-full border border-dashed border-muted-foreground/30 text-muted-foreground">
        <Users className="size-3" />
      </span>
    );

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={onToggle}
        className="text-label text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {subscribed
          ? t(($) => $.detail.unsubscribe)
          : t(($) => $.detail.subscribe)}
      </button>
      <Popover onOpenChange={(open) => !open && setSearch("")}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={t(($) => $.detail.manage_subscribers)}
              className="cursor-pointer rounded-md transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {triggerContent}
            </button>
          }
        />
        <PopoverContent align="end" className="w-72 gap-0 overflow-hidden p-0">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t(($) => $.detail.search_subscribers)}
              aria-label={t(($) => $.detail.search_subscribers)}
              className="w-full bg-transparent text-caption text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="max-h-64 overflow-y-auto p-1">
            {members.length === 0 ? (
              <p className="px-2 py-3 text-center text-caption text-muted-foreground">
                {t(($) => $.detail.no_subscribers_results)}
              </p>
            ) : (
              members.map((member) => {
                const checked = subscribers.some((subscriber) =>
                  matchesSubscriber(subscriber, member),
                );
                return (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => onToggleMember(member, !checked)}
                    className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-label transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Checkbox
                      checked={checked}
                      className="pointer-events-none"
                    />
                    <InitialAvatar
                      name={member.name}
                      avatarUrl={member.avatarUrl}
                      size="md"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-foreground">
                        {member.name}
                      </span>
                      <span className="block truncate text-caption text-muted-foreground">
                        {member.email}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
