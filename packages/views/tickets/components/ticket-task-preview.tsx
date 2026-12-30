"use client";

import { useEffect, useRef } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { useReducedMotion } from "@multica/core/appearance";
import { isEditableShortcutTarget, isPortalLayerShortcutTarget } from "@multica/core/shortcuts";
import { isImeComposing } from "@multica/core/utils";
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
import { ticketPaths } from "../routes";
import type { LinkedIssue, Ticket } from "../types";
import { TicketTaskDetail } from "./ticket-task-detail";
import { TicketTaskSnapshotDetail } from "./ticket-task-snapshot-detail";

export interface TicketTaskPreviewTask {
  ticket: Ticket;
  issue: LinkedIssue;
}

/**
 * Centered preview of a task's linked Multica issue. It embeds the original
 * Multica IssueDetail surface inside the preview panel so the task behaves
 * like the workspace Issues page without leaving the ticket workbench.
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
    <motion.div
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      initial={false}
    >
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-testid="task-preview"
        className={cn(
          "pointer-events-auto relative flex h-[min(940px,calc(100vh-2rem))] w-[min(1560px,calc(100vw-2rem))] flex-col overflow-hidden rounded-dialog border border-border bg-background shadow-floating",
          "[-webkit-app-region:no-drag]",
          !isPresent && "pointer-events-none",
        )}
        initial={
          reduceMotion
            ? { opacity: 1, scale: 1 }
            : { opacity: 0, scale: 0.96 }
        }
        animate={{
          opacity: 1,
          scale: 1,
          transition: {
            duration: reduceMotion ? 0 : UI_MOTION_DURATION.standard,
            ease: UI_EASE_OUT,
          },
        }}
        exit={{
          opacity: reduceMotion ? 1 : 0,
          scale: reduceMotion ? 1 : 0.98,
          transition: {
            duration: reduceMotion ? 0 : UI_MOTION_DURATION.fast,
            ease: UI_EASE_IN,
          },
        }}
      >
        {children}
      </motion.aside>
    </motion.div>
  );
}

function PreviewFallback({
  task,
  onClose,
  children,
}: {
  task: TicketTaskPreviewTask;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { t: tIssues } = useT("issues");
  const href = ticketPaths.ticketTaskDetail(
    task.issue.identifier || task.issue.issueId,
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border px-2 sm:px-3">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={tIssues(($) => $.detail.back)}
          className="shrink-0 text-muted-foreground"
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1 truncate text-label font-medium text-foreground">
          {task.issue.title}
        </div>
        <AppLink
          href={href}
          aria-label={tIssues(($) => $.peek.open_full_page)}
          className={cn(
            buttonVariants({ variant: "ghost", size: "icon-sm" }),
            "shrink-0 text-muted-foreground",
          )}
        >
          <ArrowUpRight aria-hidden="true" />
        </AppLink>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={tIssues(($) => $.peek.close)}
          className="shrink-0 text-muted-foreground"
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center">
        {children}
      </div>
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
  const restoreWorkspaceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const workspaceSlug = workspace?.slug ?? null;
  const workspaceId = workspace?.id ?? null;
  const routeId = task.issue.identifier || task.issue.issueId;

  if (workspace) {
    if (previousWorkspaceRef.current === null) {
      previousWorkspaceRef.current = {
        slug: getCurrentSlug(),
        wsId: getCurrentWsId(),
      };
    }
    setCurrentWorkspace(workspace.slug, workspace.id);
  }

  // Restore the previous workspace only after the dialog has actually
  // unmounted. Deferring the restore by a task keeps React StrictMode's
  // dev-only effect cleanup from clearing the workspace while this preview is
  // still mounted (which left issue timeline/run queries without a workspace
  // header until the next render).
  useEffect(() => {
    if (!workspaceSlug || !workspaceId) return;
    if (restoreWorkspaceTimerRef.current) {
      clearTimeout(restoreWorkspaceTimerRef.current);
      restoreWorkspaceTimerRef.current = null;
    }
    setCurrentWorkspace(workspaceSlug, workspaceId);
    return () => {
      restoreWorkspaceTimerRef.current = setTimeout(() => {
        restoreWorkspaceTimerRef.current = null;
        const pathname =
          typeof window === "undefined" ? "" : window.location.pathname;
        // Full task pages and workspace-scoped routes set the active workspace
        // themselves; restoring the pre-preview value here would clear the
        // workspace they just selected and break their ambient queries.
        const destinationOwnsWorkspace =
          pathname.startsWith(`/${workspaceSlug}/`) ||
          pathname.startsWith("/tickets/tasks/");
        if (destinationOwnsWorkspace) return;
        const previous = previousWorkspaceRef.current;
        if (previous) {
          setCurrentWorkspace(previous.slug, previous.wsId);
        }
      }, 0);
    };
  }, [workspaceId, workspaceSlug]);

  if (isLoading) {
    return (
      <PreviewFallback task={task} onClose={onClose}>
        <Spinner className="size-5 text-muted-foreground" />
      </PreviewFallback>
    );
  }

  if (!workspace) {
    return (
      <TicketTaskSnapshotDetail
        key={routeId}
        taskId={routeId}
        mode="preview"
        onClose={onClose}
      />
    );
  }

  return (
    <WorkspaceSlugProvider slug={workspace.slug}>
      <ErrorBoundary
        resetKeys={[routeId]}
        fallback={({ error }) => (
          <PreviewFallback task={task} onClose={onClose}>
            <p className="text-body text-muted-foreground">{error.message}</p>
          </PreviewFallback>
        )}
      >
        <TicketTaskDetail
          key={routeId}
          taskId={routeId}
          ticket={task.ticket}
          mode="preview"
          onClose={onClose}
        />
      </ErrorBoundary>
    </WorkspaceSlugProvider>
  );
}
