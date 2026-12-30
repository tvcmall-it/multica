"use client";

import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ArrowLeft, ArrowUpRight } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCanonicalIssue } from "@multica/core/issues";
import { IssueDetail } from "../../issues/components";
import { ModalRegistry } from "../../modals/registry";
import { useT } from "../../i18n";
import { AppLink, useNavigation } from "../../navigation";
import { ticketPaths } from "../routes";
import type { Ticket } from "../types";

export interface TicketTaskDetailProps {
  /** Issue identifier or UUID. */
  taskId: string;
  /** Linked ticket row, when the task was opened from the ticket module. */
  ticket?: Ticket | null;
  mode?: "page" | "preview";
  onClose?: () => void;
  className?: string;
}

/**
 * Ticket-module task detail. It resolves the identifier to the canonical
 * issue UUID and embeds the original Multica IssueDetail surface, so ticket
 * users get the same issue page (properties, description, timeline, sub-issues
 * and runs) without leaving the ticket workbench.
 */
export function TicketTaskDetail({
  taskId,
  mode = "page",
  onClose,
  className,
}: TicketTaskDetailProps) {
  const { t: tTickets } = useT("tickets");
  const { t: tIssues } = useT("issues");
  const wsId = useWorkspaceId();
  const { push } = useNavigation();
  const {
    canonicalId,
    issue,
    isResolving,
    notFound,
    loadFailed,
    isRetrying,
    retry,
  } = useCanonicalIssue(wsId, taskId);
  const fullPageHref = ticketPaths.ticketTaskDetail(
    issue?.identifier || taskId,
  );

  const leadingAction = (
    <div className="flex shrink-0 items-center gap-0.5">
      {mode === "preview" ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={tIssues(($) => $.peek.close)}
          className="shrink-0 text-muted-foreground"
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={tTickets(($) => $.nav.all_tasks)}
          className="shrink-0 text-muted-foreground"
          nativeButton={false}
          render={<AppLink href={ticketPaths.ticketsTasks()} />}
        >
          <ArrowLeft />
        </Button>
      )}
      {mode === "preview" && (
        <AppLink
          href={fullPageHref}
          aria-label={tIssues(($) => $.peek.open_full_page)}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <ArrowUpRight aria-hidden="true" className="size-4" />
        </AppLink>
      )}
    </div>
  );

  return (
    <div
      data-testid="ticket-task-detail"
      data-task-detail="embedded-issue"
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background",
        className,
      )}
    >
      {loadFailed ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-body text-muted-foreground">
            {tIssues(($) => $.detail.load_failed)}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRetrying}
            onClick={() => void retry()}
          >
            {isRetrying && <Spinner className="size-3.5" />}
            {tIssues(($) => $.detail.load_retry)}
          </Button>
        </div>
      ) : isResolving || (!issue && !notFound) ? (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      ) : notFound || !canonicalId || !issue ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <h2 className="text-title font-semibold text-foreground">
            {tIssues(($) => $.detail.not_found_title)}
          </h2>
          <p className="max-w-md text-body text-muted-foreground">
            {tIssues(($) => $.detail.not_found)}
          </p>
        </div>
      ) : (
        <IssueDetail
          issueId={canonicalId}
          leadingAction={leadingAction}
          onDelete={() => {
            if (mode === "preview" && onClose) onClose();
            else push(ticketPaths.ticketsTasks());
          }}
        />
      )}
      <ModalRegistry />
    </div>
  );
}
