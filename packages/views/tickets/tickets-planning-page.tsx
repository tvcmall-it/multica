"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Input } from "@multica/ui/components/ui/input";
import { Progress } from "@multica/ui/components/ui/progress";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Plus,
  Search,
  Milestone,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { ReadonlyContent } from "../editor";
import { useNavigation } from "../navigation";
import { CollectionPageState } from "../layout/collection-page";
import { PageHeader } from "../layout/page-header";
import {
  PLAN_TONE,
  StatusBadge,
  useTicketLabels,
} from "./labels";
import { PlanStatusIcon, PlanTypeIcon } from "./plan-icons";
import { CreatePlanDialog } from "./components/create-plan-dialog";
import { TicketRow } from "./components/ticket-list";
import {
  addPlanItem,
  findMockTicket,
  findProject,
  listPlans,
  listTickets,
  removePlanItem,
  updatePlan,
  updatePlanItem,
} from "./mock-data";
import { getPlanProgress } from "./progress";
import { TicketWorkbenchShell } from "./workbench-shell";
import type { PlanStatus, ProductPlan, Ticket } from "./types";

const PLAN_STATUSES: PlanStatus[] = ["draft", "approved", "active", "completed", "cancelled"];

export function TicketsPlanningPage() {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const { searchParams } = useNavigation();
  const projectParam = searchParams.get("project") ?? "";
  const [plans, setPlans] = useState<ProductPlan[]>(() => listPlans());
  const [tickets, setTickets] = useState<Ticket[]>(() =>
    listTickets().filter((ticket) => !ticket.archivedAt),
  );
  const [selectedPlanId, setSelectedPlanId] = useState<string>(() => listPlans()[0]?.id ?? "");
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [planOpen, setPlanOpen] = useState(false);

  const visiblePlans = projectParam
    ? plans.filter((plan) => plan.projectId === projectParam)
    : plans;
  const selectedPlan =
    visiblePlans.find((plan) => plan.id === selectedPlanId) ?? visiblePlans[0];

  const refresh = () => {
    setPlans(listPlans());
    setTickets(listTickets().filter((ticket) => !ticket.archivedAt));
  };


  return (
    <TicketWorkbenchShell active="planning">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[clamp(200px,var(--sidebar-panel-width,280px),320px)] shrink-0 flex-col border-r border-border">
          <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-5">
            <div className="flex items-center gap-2">
              <Milestone className="size-4 text-muted-foreground" />
              <h1 className="text-title-sm font-semibold">{t(($) => $.planning.title)}</h1>
            </div>
            <button
              type="button"
              onClick={() => setPlanOpen(true)}
              aria-label={t(($) => $.planning.create_plan)}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <Plus className="size-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {visiblePlans.length === 0 ? (
              <p className="px-3 py-10 text-center text-caption text-muted-foreground">
                {t(($) => $.planning.empty_list)}
              </p>
            ) : (
              <ul className="space-y-0.5">
                {visiblePlans.map((plan) => {
                  const project = findProject(plan.projectId);
                  const ticketForProgress = tickets.filter((ticket) => ticket.projectId === plan.projectId);
                  const progress = getPlanProgress(plan, ticketForProgress);
                  const active = plan.id === selectedPlan?.id;
                  return (
                    <li key={plan.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedPlanId(plan.id)}
                        className={cn(
                          "flex w-full flex-col gap-1 rounded-md px-3 py-2 text-left transition-colors",
                          active
                            ? "bg-surface-selected text-foreground"
                            : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
                        )}
                      >
                        <span className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-body font-medium">
                            {plan.name}
                          </span>
                          <StatusBadge tone={PLAN_TONE[plan.status]}>
                            <PlanStatusIcon
                              status={plan.status}
                              className="size-3"
                            />
                            {labels.planStatus[plan.status]}
                          </StatusBadge>
                        </span>
                        <span className="flex items-center gap-2 text-caption text-muted-foreground">
                          <span>{project?.name}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <PlanTypeIcon type={plan.planType} className="size-3" />
                            {labels.planType[plan.planType]}
                          </span>
                          <span className="ml-auto tabular-nums">{progress.committedPercent}%</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {!selectedPlan ? (
            <CollectionPageState
              icon={Milestone}
              title={t(($) => $.planning.empty_title)}
              description={t(($) => $.planning.empty_desc)}
              actions={
                <Button size="sm" onClick={() => setPlanOpen(true)}>
                  <Plus />
                  {t(($) => $.planning.create_plan)}
                </Button>
              }
            />
          ) : (
            <PlanDetail
              plan={selectedPlan}
              tickets={tickets}
              onRefresh={refresh}
              onAddTickets={() => setAddOpen(true)}
              onCreatePlan={() => setPlanOpen(true)}
            />
          )}
        </div>
      </div>

      <CreatePlanDialog
        open={planOpen}
        onOpenChange={setPlanOpen}
        defaults={{ projectId: projectParam || undefined }}
        onCreated={(plan) => {
          refresh();
          setSelectedPlanId(plan.id);
          toast.success(t(($) => $.planning.created_toast));
        }}
      />

      {selectedPlan && (
        <AddTicketsDialog
          open={addOpen}
          onOpenChange={(open) => {
            setAddOpen(open);
            if (!open) setAddQuery("");
          }}
          plan={selectedPlan}
          tickets={tickets}
          query={addQuery}
          onQueryChange={setAddQuery}
          onAdd={(ticketId) => {
            addPlanItem(selectedPlan.id, ticketId, false);
            refresh();
            toast.success(t(($) => $.planning.added_toast));
          }}
        />
      )}
    </TicketWorkbenchShell>
  );
}

function PlanDetail({
  plan,
  tickets,
  onRefresh,
  onAddTickets,
  onCreatePlan,
}: {
  plan: ProductPlan;
  tickets: Ticket[];
  onRefresh: () => void;
  onAddTickets: () => void;
  onCreatePlan: () => void;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const project = findProject(plan.projectId);
  const projectTickets = tickets.filter((ticket) => ticket.projectId === plan.projectId);
  const progress = getPlanProgress(plan, projectTickets);
  const items = [...plan.items].sort((a, b) => a.priorityOrder - b.priorityOrder);

  const moveItem = (ticketId: string, direction: -1 | 1) => {
    const index = items.findIndex((item) => item.ticketId === ticketId);
    const target = items[index + direction];
    const current = items[index];
    if (!target || !current) return;
    updatePlanItem(plan.id, current.ticketId, { priorityOrder: target.priorityOrder });
    updatePlanItem(plan.id, target.ticketId, { priorityOrder: current.priorityOrder });
    onRefresh();
  };

  return (
    <>
      <PageHeader>
        <div className="flex min-w-0 flex-1 items-center gap-2 self-stretch">
          <h1 className="flex min-w-0 items-center gap-2 px-2 text-body font-medium">
            <Milestone aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{plan.name}</span>
          </h1>
          <StatusBadge tone={PLAN_TONE[plan.status]}>
            <PlanStatusIcon status={plan.status} className="size-3" />
            {labels.planStatus[plan.status]}
          </StatusBadge>
          <span className="hidden px-1 text-caption text-muted-foreground lg:inline">
            {plan.startDate} - {plan.endDate}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="outline" className="h-7" onClick={onCreatePlan}>
            <Plus />
            {t(($) => $.planning.create_plan)}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-muted-foreground">
                  <PlanStatusIcon status={plan.status} className="size-3.5" />
                  {labels.planStatus[plan.status]}
                  <ChevronDown className="size-3" />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuGroup>
                {PLAN_STATUSES.map((status) => (
                  <DropdownMenuItem
                    key={status}
                    onClick={() => {
                      updatePlan(plan.id, (current) => ({ ...current, status }));
                      onRefresh();
                    }}
                    className="justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <PlanStatusIcon status={status} className="size-3.5" />
                      {labels.planStatus[status]}
                    </span>
                    {status === plan.status && <Check />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="outline" className="h-7" onClick={onAddTickets}>
            <Plus />
            {t(($) => $.planning.add_ticket)}
          </Button>
        </div>
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl space-y-6 p-6">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <section className="rounded-card border border-surface-border bg-surface p-5 shadow-surface">
              <h2 className="text-caption font-medium text-muted-foreground">
                {t(($) => $.planning.objective)}
              </h2>
              {plan.objective && (
                <ReadonlyContent
                  content={plan.objective}
                  className="mt-2 text-body-lg leading-relaxed text-foreground"
                />
              )}
              <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-caption text-muted-foreground">
                <div className="flex items-center gap-1.5">
                  <dt>{t(($) => $.planning.owner)}</dt>
                  <dd className="text-foreground">{plan.owner}</dd>
                </div>
                <div className="flex items-center gap-1.5">
                  <dt>{t(($) => $.common.project)}</dt>
                  <dd className="text-foreground">{project?.name}</dd>
                </div>
                <div className="flex items-center gap-1.5">
                  <dt>{t(($) => $.planning.period)}</dt>
                  <dd className="text-foreground">
                    {plan.startDate} - {plan.endDate}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-card border border-surface-border bg-surface p-5 shadow-surface">
              <h2 className="text-caption font-medium text-muted-foreground">
                {t(($) => $.planning.commitment_progress)}
              </h2>
              <div className="mt-2 flex items-end gap-2">
                <span className="text-display font-semibold leading-none tabular-nums">
                  {progress.committedPercent}%
                </span>
                <span className="pb-0.5 text-caption text-muted-foreground">
                  {t(($) => $.planning.committed_progress_detail, {
                    done: progress.committedDone,
                    total: progress.committedTotal,
                  })}
                </span>
              </div>
              <Progress value={progress.committedPercent} className="mt-4" />
              <div className="mt-4 grid grid-cols-2 gap-3 text-caption">
                <div className="rounded-lg border border-border bg-background px-3 py-2">
                  <p className="text-muted-foreground">{t(($) => $.planning.candidate_count)}</p>
                  <p className="mt-0.5 text-title-sm font-semibold tabular-nums">
                    {progress.candidateTotal}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background px-3 py-2">
                  <p className="text-muted-foreground">{t(($) => $.planning.deferred_count)}</p>
                  <p className="mt-0.5 text-title-sm font-semibold tabular-nums text-muted-foreground">
                    {progress.deferred}
                  </p>
                </div>
              </div>
            </section>
          </div>

          <section>
            <h2 className="text-title-sm font-semibold">{t(($) => $.planning.key_results)}</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {plan.keyResults.map((kr) => {
                const percent =
                  kr.target === 0 ? 0 : Math.min(100, Math.round((kr.current / kr.target) * 100));
                return (
                  <article
                    key={kr.id}
                    className="rounded-card border border-surface-border bg-surface p-4 shadow-surface"
                  >
                    <p className="text-body font-medium text-foreground">{kr.title}</p>
                    <div className="mt-3 flex items-baseline justify-between text-caption text-muted-foreground">
                      <span className="tabular-nums">
                        {kr.current} / {kr.target} {kr.unit}
                      </span>
                      <span className="font-medium tabular-nums text-foreground">{percent}%</span>
                    </div>
                    <Progress value={percent} className="mt-2" />
                  </article>
                );
              })}
            </div>
          </section>

          <section>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-title-sm font-semibold">
                {t(($) => $.planning.plan_tickets)}
                <span className="ml-2 rounded-xs bg-muted px-1 text-caption font-medium text-muted-foreground tabular-nums">
                  {items.length}
                </span>
              </h2>
              <Button size="sm" variant="outline" onClick={onAddTickets}>
                <Plus />
                {t(($) => $.planning.add_ticket)}
              </Button>
            </div>
            {items.length === 0 ? (
              <div className="mt-3 rounded-lg border border-dashed border-border px-4 py-10 text-center text-body text-muted-foreground">
                {t(($) => $.planning.no_items)}
              </div>
            ) : (
              <div className="mt-3 overflow-hidden rounded-lg border border-border bg-surface">
                {items.map((item, index) => {
                  const ticket = findMockTicket(item.ticketId);
                  if (!ticket) return null;
                  return (
                    <TicketRow
                      key={item.ticketId}
                      ticket={ticket}
                      parity={index % 2 === 0 ? "even" : "odd"}
                      showProject={false}
                      trailing={
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              updatePlanItem(plan.id, ticket.id, {
                                commitment: !item.commitment,
                              });
                              onRefresh();
                            }}
                            className={cn(
                              "inline-flex h-5 items-center rounded-md border px-2 text-caption font-medium transition-colors",
                              item.commitment
                                ? "border-brand/25 bg-brand/10 text-brand"
                                : "border-border bg-background text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {item.commitment
                              ? t(($) => $.planning.commitment)
                              : t(($) => $.planning.candidate)}
                          </button>
                          <button
                            type="button"
                            aria-label={t(($) => $.planning.move_up)}
                            disabled={index === 0}
                            onClick={() => moveItem(ticket.id, -1)}
                            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowUp className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={t(($) => $.planning.move_down)}
                            disabled={index === items.length - 1}
                            onClick={() => moveItem(ticket.id, 1)}
                            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowDown className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={t(($) => $.planning.remove_ticket)}
                            onClick={() => {
                              removePlanItem(plan.id, ticket.id);
                              onRefresh();
                              toast.success(t(($) => $.planning.removed_toast));
                            }}
                            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                          >
                            <X className="size-3.5" />
                          </button>
                        </>
                      }
                    />
                  );
                })}
              </div>
            )}
            <p className="mt-2 text-caption text-muted-foreground">
              {t(($) => $.planning.completion_rule)}
            </p>
          </section>
        </div>
      </div>
    </>
  );
}

function AddTicketsDialog({
  open,
  onOpenChange,
  plan,
  tickets,
  query,
  onQueryChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: ProductPlan;
  tickets: Ticket[];
  query: string;
  onQueryChange: (value: string) => void;
  onAdd: (ticketId: string) => void;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const [added, setAdded] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) setAdded(new Set(plan.items.map((item) => item.ticketId)));
  }, [open, plan.items]);

  const candidates = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tickets.filter((ticket) => {
      if (ticket.projectId !== plan.projectId) return false;
      if (added.has(ticket.id)) return false;
      if (!needle) return true;
      return `${ticket.ticketNumber} ${ticket.title}`.toLowerCase().includes(needle);
    });
  }, [added, plan.projectId, query, tickets]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <div className="border-b border-border px-4 py-3">
          <DialogTitle className="text-title-sm font-semibold">
            {t(($) => $.planning.add_ticket_title)}
          </DialogTitle>
          <DialogDescription className="mt-1 text-caption text-muted-foreground">
            {plan.name}
          </DialogDescription>
        </div>
        <div className="border-b border-border p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder={t(($) => $.planning.add_ticket_placeholder)}
              className="pl-8"
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {candidates.length === 0 ? (
            <p className="px-4 py-10 text-center text-body text-muted-foreground">
              {t(($) => $.planning.add_ticket_empty)}
            </p>
          ) : (
            <ul>
              {candidates.map((ticket) => (
                <li key={ticket.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onAdd(ticket.id);
                      setAdded((current) => new Set(current).add(ticket.id));
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left transition-colors hover:bg-surface-hover"
                  >
                    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                      {ticket.ticketNumber}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-body font-medium">
                      {ticket.title}
                    </span>
                    <span className="hidden shrink-0 text-caption text-muted-foreground sm:inline">
                      {labels.status[ticket.status]}
                    </span>
                    <Plus className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex justify-end border-t border-border px-4 py-3">
          <Button size="sm" onClick={() => onOpenChange(false)}>
            {t(($) => $.common.done)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
