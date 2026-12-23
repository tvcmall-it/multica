"use client";

import { Users } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { InitialAvatar } from "../labels";
import type { TicketSubscriber } from "../types";

/**
 * Ticket adaptation of Issues' activity-header subscription control:
 * "Subscribe"/"Unsubscribe" plus the stacked subscriber avatars.
 */
export function TicketSubscriptionControl({
  subscribers,
  subscribed,
  onToggle,
}: {
  subscribers: readonly TicketSubscriber[];
  subscribed: boolean;
  onToggle: () => void;
}) {
  const { t } = useT("tickets");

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
      {subscribers.length > 0 ? (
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
      )}
    </div>
  );
}
