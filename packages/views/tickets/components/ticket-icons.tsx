"use client";

import {
  ArrowUpRight,
  Bot,
  Bug,
  Lightbulb,
  ListChecks,
  Search,
  Sparkles,
  Target,
  UserRound,
  Users,
  Wrench,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import type { TicketSource, TicketType } from "../types";

export function TicketTypeIcon({
  type,
  className,
}: {
  type: TicketType;
  className?: string;
}) {
  const shared = cn("size-3.5 shrink-0", className);
  switch (type) {
    case "feature":
      return <Sparkles className={cn(shared, "text-brand")} aria-hidden="true" />;
    case "bug":
      return <Bug className={cn(shared, "text-destructive")} aria-hidden="true" />;
    case "improvement":
      return <Lightbulb className={cn(shared, "text-warning")} aria-hidden="true" />;
    case "tech_debt":
      return <Wrench className={cn(shared, "text-info")} aria-hidden="true" />;
    case "research":
      return <Search className={cn(shared, "text-chart-2")} aria-hidden="true" />;
    default:
      return <ListChecks className={cn(shared, "text-muted-foreground")} aria-hidden="true" />;
  }
}

export function TicketSourceIcon({
  source,
  className,
}: {
  source: TicketSource;
  className?: string;
}) {
  const shared = cn("size-3.5 shrink-0", className);
  switch (source) {
    case "business":
      return <UserRound className={cn(shared, "text-info")} aria-hidden="true" />;
    case "product":
      return <Target className={cn(shared, "text-brand")} aria-hidden="true" />;
    case "developer":
      return <Wrench className={cn(shared, "text-chart-2")} aria-hidden="true" />;
    case "customer":
      return <Users className={cn(shared, "text-warning")} aria-hidden="true" />;
    case "system":
    default:
      return <Bot className={cn(shared, "text-muted-foreground")} aria-hidden="true" />;
  }
}

export function IssuesEntryIcon({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("relative inline-flex size-5 items-center justify-center", className)}
    >
      <ListChecks className="size-5" />
      <span className="absolute -right-1 -bottom-1 inline-flex size-3 items-center justify-center rounded-full bg-app-shell text-muted-foreground">
        <ArrowUpRight className="size-2.5" />
      </span>
    </span>
  );
}
