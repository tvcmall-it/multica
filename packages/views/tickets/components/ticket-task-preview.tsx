"use client";

import { useEffect, useRef } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { useReducedMotion } from "@multica/core/appearance";
import { isEditableShortcutTarget, isPortalLayerShortcutTarget } from "@multica/core/shortcuts";
import { isImeComposing } from "@multica/core/utils";
import { useCanonicalIssue } from "@multica/core/issues/canonical-id";
import { useWorkspaceId } from "@multica/core/hooks";
import {
  WorkspaceSlugProvider,
} from "@multica/core/paths";
import {
  getCurrentSlug,
  getCurrentWsId,
  setCurrentWorkspace,
} from "@multica/core/platform";
import { UI_EASE_IN, UI_EASE_OUT, UI_MOTION_DURATION } from "@multica/ui/lib/motion";
import { cn } from "@multica/ui/lib/utils";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";
import { ArrowLeft, ArrowUpRight, X } from "@multica/ui/icons";
import { workspaceListOptions } from "@multica/core/workspace/queries";
import { useT } from "../../i18n";
import { AppLink } from "../../navigation";
import { WindowTitleBarProvider } from "../../platform/window-title-bar";
import {
  IssueDetail,
  IssueDetailSkeleton,
  IssueLoadError,
  IssueNotFound,
} from "../../issues/components/issue-detail";
import { ticketPaths } from "../routes";
import type { LinkedIssue, Ticket } from "../types";

export interface TicketTaskPreviewTask {
  ticket: Ticket;
  issue: LinkedIssue;
}

/**
 * Side preview of a task's linked Multica issue, following the Issues side
 * peek: a right-hand panel with the full issue surface and its actions,
 * opened from a ticket task card without leaving the task board.
 */
export function TicketTaskPreview({
  task,
  onClose,
}: {
  task: TicketTaskPreviewTask | null;
  onClose: () => void;
}) {
  const { t: tIssues } = useT("issues");

  useEffect(() => {
    if (!task) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat) return;
      if (isImeComposing(event) || isEditableShortcutTarget(event.target)) return;
      if (isPortalLayerShortcutTarget(event.target)) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, task]);

  return (
    <>
      <AnimatePresence initial={false}>
        {task && (
          <TaskPreviewBackdrop key="task-preview-backdrop" onClose={onClose} />
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {task && (
          <TaskPreviewPanel
            key="task-preview-panel"
            ariaLabel={tIssues(($) => $.peek.panel_label)}
          >
            <TicketTaskPreviewBody task={task} onClose={onClose} />
          </TaskPreviewPanel>
        )}
      </AnimatePresence>
    </>
  );
}

function TaskPreviewBackdrop({ onClose }: { onClose: () => void }) {
  const reduceMotion = useReducedMotion();
  const isPresent = useIsPresent();
  return (
    <motion.div
      aria-hidden="true"
      data-testid="task-preview-backdrop"
      className={cn(
        "fixed inset-0 z-40 bg-backdrop-scrim",
        !isPresent && "pointer-events-none",
      )}
      initial={{ opacity: reduceMotion ? 1 : 0 }}
      animate={{
        opacity: 1,
        transition: {
          duration: reduceMotion ? 0 : UI_MOTION_DURATION.fast,
          ease: UI_EASE_OUT,
        },
      }}
      exit={{
        opacity: 0,
        transition: {
          duration: reduceMotion ? 0 : UI_MOTION_DURATION.micro,
          ease: UI_EASE_IN,
        },
      }}
      onClick={onClose}
    />
  );
}

function TaskPreviewPanel({
  ariaLabel,
  children,
}: {
  ariaLabel: string;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const isPresent = useIsPresent();
  return (
    <motion.aside
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      data-testid="task-preview"
      className={cn(
        "fixed inset-y-0 right-0 z-50 flex w-[min(640px,100vw)] flex-col border-l border-border bg-background shadow-floating",
        "[-webkit-app-region:no-drag]",
        !isPresent && "pointer-events-none",
      )}
      initial={
        reduceMotion
          ? { opacity: 1, transform: "translateX(0)" }
          : { opacity: 0, transform: "translateX(16px)" }
      }
      animate={{
        opacity: 1,
        transform: "translateX(0)",
        transition: {
          duration: reduceMotion ? 0 : UI_MOTION_DURATION.standard,
          ease: UI_EASE_OUT,
        },
      }}
      exit={{
        opacity: reduceMotion ? 1 : 0,
        transform: reduceMotion ? "translateX(0)" : "translateX(8px)",
        transition: {
          duration: reduceMotion ? 0 : UI_MOTION_DURATION.fast,
          ease: UI_EASE_OUT,
        },
      }}
    >
      {children}
    </motion.aside>
  );
}

function PreviewHeaderActions({
  task,
  onClose,
}: {
  task: TicketTaskPreviewTask;
  onClose: () => void;
}) {
  const { t } = useT("issues");
  const href = ticketPaths.ticketTaskDetail(
    task.issue.identifier || task.issue.issueId,
  );
  return (
    <div className="flex h-12 shrink-0 items-center justify-end gap-1 border-b border-border px-3">
      <AppLink
        href={href}
        aria-label={t(($) => $.peek.open_full_page)}
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon-sm" }),
          "text-muted-foreground",
        )}
      >
        <ArrowUpRight aria-hidden="true" />
      </AppLink>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t(($) => $.peek.close)}
        className="text-muted-foreground"
        onClick={onClose}
      >
        <X />
      </Button>
    </div>
  );
}

function TicketTaskPreviewBody({
  task,
  onClose,
}: {
  task: TicketTaskPreviewTask;
  onClose: () => void;
}) {
  const { data: workspaces = [], isLoading } = useQuery(workspaceListOptions());
  const workspace = workspaces.find(
    (item) => item.slug === task.issue.workspaceSlug,
  );
  const previousWorkspaceRef = useRef<{
    slug: string | null;
    wsId: string | null;
  } | null>(null);

  if (workspace) {
    if (previousWorkspaceRef.current === null) {
      previousWorkspaceRef.current = {
        slug: getCurrentSlug(),
        wsId: getCurrentWsId(),
      };
    }
    setCurrentWorkspace(workspace.slug, workspace.id);
  }

  useEffect(() => {
    return () => {
      const previous = previousWorkspaceRef.current;
      if (previous) {
        setCurrentWorkspace(previous.slug, previous.wsId);
      }
    };
  }, []);

  if (isLoading) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PreviewHeaderActions task={task} onClose={onClose} />
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PreviewHeaderActions task={task} onClose={onClose} />
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-body text-muted-foreground">
            {task.issue.workspaceName || task.issue.workspaceSlug}
          </p>
        </div>
      </div>
    );
  }

  return (
    <WorkspaceSlugProvider slug={workspace.slug}>
      <TicketTaskPreviewIssue task={task} onClose={onClose} />
    </WorkspaceSlugProvider>
  );
}

function TicketTaskPreviewIssue({
  task,
  onClose,
}: {
  task: TicketTaskPreviewTask;
  onClose: () => void;
}) {
  const { t: tIssues } = useT("issues");
  const wsId = useWorkspaceId();
  const routeId = task.issue.identifier || task.issue.issueId;
  const {
    canonicalId,
    issue,
    isResolving,
    notFound,
    loadFailed,
    isRetrying,
    retry,
    hasLoaded,
  } = useCanonicalIssue(wsId, routeId);
  const fullHref = ticketPaths.ticketTaskDetail(routeId);

  const leadingAction = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={tIssues(($) => $.detail.back)}
      onClick={onClose}
    >
      <ArrowLeft />
    </Button>
  );
  const trailingActions = (
    <>
      <AppLink
        href={fullHref}
        aria-label={tIssues(($) => $.peek.open_full_page)}
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon-sm" }),
          "text-muted-foreground",
        )}
      >
        <ArrowUpRight aria-hidden="true" />
      </AppLink>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={tIssues(($) => $.peek.close)}
        className="text-muted-foreground"
        onClick={onClose}
      >
        <X />
      </Button>
    </>
  );

  if (loadFailed) {
    return (
      <IssueLoadError
        showBackLink={false}
        leading={leadingAction}
        onRetry={retry}
        isRetrying={isRetrying}
      />
    );
  }

  if (isResolving || (!issue && !notFound)) {
    return <IssueDetailSkeleton leading={leadingAction} />;
  }

  if (notFound || !canonicalId) {
    return <IssueNotFound showBackLink={false} leading={leadingAction} />;
  }

  return (
    <ErrorBoundary
      resetKeys={[canonicalId]}
      fallback={({ error }) => (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center justify-end gap-1 border-b border-border px-3">
            {leadingAction}
            {trailingActions}
          </div>
          <div className="flex flex-1 items-center justify-center px-4 text-center text-body text-muted-foreground">
            {error.message}
          </div>
        </div>
      )}
    >
      <WindowTitleBarProvider value={null}>
        <IssueDetail
          issueId={canonicalId}
          skipInitialRefetch={hasLoaded}
          variant="peek"
          defaultSidebarOpen={false}
          leadingAction={leadingAction}
          trailingActions={trailingActions}
        />
      </WindowTitleBarProvider>
    </ErrorBoundary>
  );
}
