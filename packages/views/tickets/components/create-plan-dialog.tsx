"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { Switch } from "@multica/ui/components/ui/switch";
import {
  CalendarClock,
  CalendarDays,
  ChevronRight,
  FolderKanban,
  Maximize2,
  Minimize2,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { createShortcutChord } from "@multica/core/shortcuts";
import { useAuthStore } from "@multica/core/auth";
import {
  ContentEditor,
  TitleEditor,
  type ContentEditorRef,
  type TitleEditorRef,
} from "../../editor";
import { useT } from "../../i18n";
import { ShortcutKeycaps } from "../../common/shortcut-keycaps";
import { InitialAvatar, useTicketLabels } from "../labels";
import { createPlan, listProjects } from "../mock-data";
import { listMembers, type PermissionRole } from "../permissions-data";
import { PlanStatusIcon, PlanTypeIcon } from "../plan-icons";
import type { PlanStatus, PlanType, ProductPlan } from "../types";
import { DateOnlyPicker } from "./date-only-picker";
import { SearchablePicker } from "./searchable-picker";
import { PillButton } from "./pill-button";
import { uploadTicketEditorFile } from "./ticket-editor-upload";

export interface CreatePlanDialogDefaults {
  projectId?: string;
}

const PLAN_STATUSES: PlanStatus[] = ["draft", "approved", "active"];
const PLAN_TYPES: PlanType[] = ["monthly", "quarterly"];
const OWNER_ROLES: PermissionRole[] = ["owner", "admin", "product", "developer"];

const SEND_SHORTCUT = createShortcutChord("Enter", { primary: true });

function defaultDates(type: PlanType): { start: string; end: string } {
  return type === "quarterly"
    ? { start: "2027-01-01", end: "2027-03-31" }
    : { start: "2026-12-01", end: "2026-12-31" };
}

export function CreatePlanDialog({
  open,
  onOpenChange,
  onCreated,
  defaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (plan: ProductPlan) => void;
  defaults?: CreatePlanDialogDefaults;
}) {
  const { t } = useT("tickets");
  const labels = useTicketLabels();
  const authUser = useAuthStore((state) => state.user);
  const projects = listProjects();
  const members = listMembers();
  const currentMember =
    members.find(
      (member) =>
        (authUser?.email && member.email.toLowerCase() === authUser.email.toLowerCase()) ||
        (authUser?.name && member.name === authUser.name),
    ) ?? null;
  const currentUserName =
    currentMember?.name || authUser?.name || authUser?.email || "";
  const canPickOwner = Boolean(currentMember && OWNER_ROLES.includes(currentMember.role));
  const ownerMembers = members.filter(
    (member) => member.status === "active" && OWNER_ROLES.includes(member.role),
  );
  const ownerOptions = ownerMembers.map((member) => ({
    value: member.name,
    label: member.name,
    icon: (
      <InitialAvatar
        name={member.name}
        avatarUrl={member.avatarUrl}
        className="size-5 text-[10px]"
      />
    ),
  }));
  const [expanded, setExpanded] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);
  const [nameSeed, setNameSeed] = useState("");
  const nameValueRef = useRef("");
  const [hasName, setHasName] = useState(false);
  const [objective, setObjective] = useState("");
  const [projectId, setProjectId] = useState(defaults?.projectId ?? projects[0]?.id ?? "");
  const [planType, setPlanType] = useState<PlanType>("monthly");
  const [status, setStatus] = useState<PlanStatus>("draft");
  const [owner, setOwner] = useState(() => currentUserName);
  const selectedOwnerMember = members.find((member) => member.name === owner);
  const [startDate, setStartDate] = useState("2026-12-01");
  const [endDate, setEndDate] = useState("2026-12-31");
  const [formResetKey, setFormResetKey] = useState(0);
  const nameEditorRef = useRef<TitleEditorRef>(null);
  const objectiveEditorRef = useRef<ContentEditorRef>(null);

  useEffect(() => {
    if (!open) return;
    const project = projects.find((item) => item.id === defaults?.projectId) ?? projects[0];
    setFormResetKey((key) => key + 1);
    setNameSeed("");
    nameValueRef.current = "";
    setHasName(false);
    setObjective("");
    setProjectId(project?.id ?? "");
    setPlanType("monthly");
    setStatus("draft");
    setOwner(currentUserName);
    const dates = defaultDates("monthly");
    setStartDate(dates.start);
    setEndDate(dates.end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaults?.projectId]);

  const changeType = (next: PlanType) => {
    setPlanType(next);
    const dates = defaultDates(next);
    setStartDate(dates.start);
    setEndDate(dates.end);
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const latestName = (nameEditorRef.current?.getText() ?? nameValueRef.current).trim();
    if (!latestName || !projectId) return;
    const pendingObjective = objectiveEditorRef.current?.flushPendingUpdate?.();
    const latestObjective = (
      pendingObjective ??
      objectiveEditorRef.current?.getMarkdown() ??
      objective
    ).trim();
    const created = createPlan({
      name: latestName,
      projectId,
      planType,
      startDate,
      endDate,
      objective: latestObjective,
      owner,
      status,
    });
    onCreated?.(created);
    if (keepOpen) {
      setNameSeed("");
      nameValueRef.current = "";
      setHasName(false);
      setObjective("");
      setFormResetKey((key) => key + 1);
      return;
    }
    onOpenChange(false);
  };

  const projectName = projects.find((project) => project.id === projectId)?.name ?? "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        animateSize
        showCloseButton={false}
        className={cn(
          "flex flex-col gap-0 overflow-hidden",
          "!top-1/2 !left-1/2 !-translate-x-1/2",
          "!w-full !max-w-[calc(100%-1.5rem)] p-0",
          expanded
            ? "!h-5/6 !-translate-y-1/2 sm:!max-w-4xl"
            : "!h-96 !-translate-y-1/2 sm:!max-w-2xl",
        )}
      >
        <DialogTitle className="sr-only">{t(($) => $.planning.create_plan_title)}</DialogTitle>
        <DialogDescription className="sr-only">
          {t(($) => $.planning.empty_desc)}
        </DialogDescription>

        <div className="flex shrink-0 items-center justify-between px-5 pt-3 pb-2">
          <div className="flex items-center gap-1.5 text-caption">
            <span className="text-muted-foreground">{t(($) => $.create.workspace_name)}</span>
            <ChevronRight className="size-3 text-faint-foreground" />
            <span className="font-medium">{t(($) => $.planning.create_plan_title)}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              aria-label={
                expanded
                  ? t(($) => $.create.collapse_tooltip)
                  : t(($) => $.create.expand_tooltip)
              }
              className="cursor-pointer rounded-sm p-1.5 opacity-70 transition-all hover:bg-accent/60 hover:opacity-100"
            >
              {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={t(($) => $.common.close)}
              className="cursor-pointer rounded-sm p-1.5 opacity-70 transition-all hover:bg-accent/60 hover:opacity-100"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 px-5 pb-2">
            <TitleEditor
              key={`plan-title-${formResetKey}`}
              ref={nameEditorRef}
              autoFocus
              defaultValue={nameSeed}
              placeholder={t(($) => $.planning.name_placeholder)}
              className="text-title font-semibold"
              onChange={(value) => {
                nameValueRef.current = value;
                setHasName(Boolean(value.trim()));
              }}
              onSubmitShortcut={() => submit()}
            />
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-5">
            <ContentEditor
              key={`plan-desc-${formResetKey}`}
              ref={objectiveEditorRef}
              defaultValue={objective}
              placeholder={t(($) => $.planning.objective_placeholder)}
              ariaLabel={t(($) => $.planning.objective)}
              onUpdate={(markdown) => setObjective(markdown)}
              onSubmit={() => submit()}
              onUploadFile={uploadTicketEditorFile}
              enableSlashCommands
              slashCommandMode="blocks"
              disableMentions
              debounceMs={300}
              className="min-h-24"
            />
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
            <PlanPill
              valueIcon={<FolderKanban className="size-3.5 text-muted-foreground" />}
              label={t(($) => $.common.project)}
              value={projectName}
              options={projects.map((project) => ({
                value: project.id,
                label: project.name,
                icon: <FolderKanban className="size-3.5 text-muted-foreground" />,
              }))}
              onChange={setProjectId}
            />
            <PlanPill
              valueIcon={<PlanTypeIcon type={planType} />}
              label={t(($) => $.common.type)}
              value={labels.planType[planType]}
              options={PLAN_TYPES.map((value) => ({
                value,
                label: labels.planType[value],
                icon: <PlanTypeIcon type={value} />,
              }))}
              onChange={(value) => changeType(value as PlanType)}
            />
            <PlanPill
              valueIcon={<PlanStatusIcon status={status} />}
              label={t(($) => $.common.status)}
              value={labels.planStatus[status]}
              options={PLAN_STATUSES.map((value) => ({
                value,
                label: labels.planStatus[value],
                icon: <PlanStatusIcon status={value} />,
              }))}
              onChange={(value) => setStatus(value as PlanStatus)}
            />
            {canPickOwner ? (
              <SearchablePicker
                title={t(($) => $.planning.owner)}
                searchPlaceholder={t(($) => $.detail.search_assignee)}
                groups={[
                  {
                    label: t(($) => $.detail.members_label),
                    options: ownerOptions,
                  },
                ]}
                selected={owner}
                onSelect={setOwner}
                trigger={
                  <PillButton>
                    <InitialAvatar
                      name={owner || "?"}
                      avatarUrl={selectedOwnerMember?.avatarUrl}
                      className="size-5 text-[10px]"
                    />
                    <span className="max-w-32 truncate">
                      <span className="text-muted-foreground">
                        {t(($) => $.planning.owner)}
                      </span>
                      <span className="text-foreground"> · {owner}</span>
                    </span>
                  </PillButton>
                }
              />
            ) : (
              <PillButton disabled className="cursor-default opacity-100">
                <InitialAvatar
                  name={owner || "?"}
                  avatarUrl={selectedOwnerMember?.avatarUrl}
                  className="size-5 text-[10px]"
                />
                <span className="max-w-32 truncate">
                  <span className="text-muted-foreground">
                    {t(($) => $.planning.owner)}
                  </span>
                  <span className="text-foreground"> · {owner}</span>
                </span>
              </PillButton>
            )}
            <DateOnlyPicker
              label={t(($) => $.planning.start_date)}
              value={startDate || null}
              onChange={(value) => setStartDate(value ?? "")}
              icon={<CalendarClock className="size-3.5 shrink-0 text-muted-foreground" />}
              placeholder={t(($) => $.planning.no_start_date)}
              emptyLabel={t(($) => $.planning.no_start_date)}
            />
            <DateOnlyPicker
              label={t(($) => $.planning.end_date)}
              value={endDate || null}
              onChange={(value) => setEndDate(value ?? "")}
              icon={<CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />}
              placeholder={t(($) => $.planning.no_end_date)}
              emptyLabel={t(($) => $.planning.no_end_date)}
            />
          </div>

          <div className="grid shrink-0 grid-cols-[auto_1fr] items-center gap-x-2 gap-y-2.5 border-t px-4 py-3 sm:flex sm:flex-wrap">
            <span className="min-h-7 truncate text-caption text-muted-foreground sm:mr-auto">
              {t(($) => $.planning.create_hint)}
            </span>
            <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
              <Switch size="sm" checked={keepOpen} onCheckedChange={setKeepOpen} />
              {t(($) => $.create.create_another)}
            </label>
            <Button
              type="submit"
              size="sm"
              disabled={!hasName || !projectId}
              className="justify-self-end"
            >
              {t(($) => $.planning.create_submit)}
              <ShortcutKeycaps
                shortcut={SEND_SHORTCUT}
                decorative
                className="ml-1 max-sm:hidden"
              />
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PlanPill({
  valueIcon,
  label,
  value,
  options,
  onChange,
}: {
  valueIcon: ReactNode;
  label: string;
  value: string;
  options: { value: string; label: string; icon?: ReactNode }[];
  onChange: (value: string) => void;
}) {
  const selectedOption = options.find((option) => option.label === value);
  const selected = selectedOption?.value ?? value;
  return (
    <SearchablePicker
      title={label}
      groups={[{ options }]}
      selected={selected}
      onSelect={onChange}
      trigger={
        <PillButton>
          {selectedOption?.icon ?? valueIcon}
          <span className="max-w-32 truncate">
            <span className="text-muted-foreground">{label}</span>
            {value ? <span className="text-foreground"> · {value}</span> : null}
          </span>
        </PillButton>
      }
    />
  );
}
