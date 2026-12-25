"use client";

import {
  useEffect,
  useState,
  type ReactElement,
} from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, RotateCcw } from "@multica/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Switch } from "@multica/ui/components/ui/switch";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";

export type TicketSidebarSection =
  | "properties"
  | "workflow"
  | "planning"
  | "execution"
  | "intake"
  | "reporter";

const TICKET_SIDEBAR_DEFAULT_ORDER: TicketSidebarSection[] = [
  "properties",
  "workflow",
  "planning",
  "execution",
  "intake",
  "reporter",
];

/** Sections that stay visible and keep their slots in the settings list. */
const TICKET_SIDEBAR_ALWAYS_SHOWN: readonly TicketSidebarSection[] = [
  "properties",
];

const TICKET_SIDEBAR_SECTIONS: TicketSidebarSection[] = TICKET_SIDEBAR_DEFAULT_ORDER;
const STORAGE_KEY = "multica.ticket-sidebar-sections.v1";

interface StoredSidebarSettings {
  order: TicketSidebarSection[];
  hidden: TicketSidebarSection[];
}

function isSection(value: unknown): value is TicketSidebarSection {
  return (
    typeof value === "string" &&
    (TICKET_SIDEBAR_SECTIONS as string[]).includes(value)
  );
}

function defaultSettings(): StoredSidebarSettings {
  return {
    order: [...TICKET_SIDEBAR_DEFAULT_ORDER],
    hidden: [],
  };
}

function normalize(raw: unknown): StoredSidebarSettings {
  const fallback = defaultSettings();
  if (!raw || typeof raw !== "object") return fallback;
  const input = raw as Partial<StoredSidebarSettings>;
  const order = Array.isArray(input.order)
    ? input.order.filter(isSection)
    : [];
  for (const id of TICKET_SIDEBAR_SECTIONS) {
    if (!order.includes(id)) order.push(id);
  }
  const hidden = Array.isArray(input.hidden)
    ? input.hidden.filter(
        (id): id is TicketSidebarSection =>
          isSection(id) && !TICKET_SIDEBAR_ALWAYS_SHOWN.includes(id),
      )
    : [];
  return { order: [...new Set(order)], hidden: [...new Set(hidden)] };
}

function readSettings(): StoredSidebarSettings {
  if (typeof window === "undefined") return defaultSettings();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : defaultSettings();
  } catch {
    return defaultSettings();
  }
}

export function useTicketSidebarSections() {
  const [settings, setSettings] = useState<StoredSidebarSettings>(() => readSettings());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Storage can be unavailable in private browsing; the in-memory order still works.
    }
  }, [settings]);

  const setOrder = (order: TicketSidebarSection[]) => {
    setSettings((current) => ({ ...current, order: normalize({ ...current, order }).order }));
  };

  const setHidden = (id: TicketSidebarSection, hidden: boolean) => {
    if (TICKET_SIDEBAR_ALWAYS_SHOWN.includes(id)) return;
    setSettings((current) => {
      const nextHidden = hidden
        ? Array.from(new Set([...current.hidden, id]))
        : current.hidden.filter((item) => item !== id);
      return normalize({ ...current, hidden: nextHidden });
    });
  };

  const reset = () => setSettings(defaultSettings());

  const baseline = defaultSettings();
  const customized =
    JSON.stringify(settings.order) !== JSON.stringify(baseline.order) ||
    JSON.stringify([...settings.hidden].sort()) !==
      JSON.stringify([...baseline.hidden].sort());

  return {
    order: settings.order,
    hidden: settings.hidden,
    setOrder,
    setHidden,
    reset,
    customized,
  };
}

function useTicketSidebarSectionLabels(): Record<TicketSidebarSection, string> {
  const { t } = useT("tickets");
  return {
    properties: t(($) => $.detail.properties),
    workflow: t(($) => $.detail.workflow_actions),
    planning: t(($) => $.detail.planning),
    execution: t(($) => $.detail.execution),
    intake: t(($) => $.detail.intake_info),
    reporter: t(($) => $.detail.reporter),
  };
}

// Keeps the settings button from overlapping the first section's header.
const DRAG_MODIFIERS = [restrictToVerticalAxis, restrictToParentElement];

export function TicketSidebarSettings({
  order,
  hidden,
  emptySections,
  onOrderChange,
  onHiddenChange,
  onReset,
  customized,
  trigger,
  side = "bottom",
  align = "end",
  unavailableSections = [],
}: {
  order: TicketSidebarSection[];
  hidden: TicketSidebarSection[];
  emptySections: ReadonlySet<TicketSidebarSection>;
  onOrderChange: (order: TicketSidebarSection[]) => void;
  onHiddenChange: (id: TicketSidebarSection, hidden: boolean) => void;
  onReset: () => void;
  customized: boolean;
  trigger: ReactElement;
  side?: "top" | "bottom";
  align?: "start" | "end";
  /** Sections hidden for the current role; excluded from customization. */
  unavailableSections?: readonly TicketSidebarSection[];
}) {
  const { t } = useT("tickets");
  const labels = useTicketSidebarSectionLabels();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const availableOrder = order.filter(
    (id) => !unavailableSections.includes(id),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = availableOrder.indexOf(active.id as TicketSidebarSection);
    const to = availableOrder.indexOf(over.id as TicketSidebarSection);
    if (from === -1 || to === -1) return;
    onOrderChange(arrayMove([...availableOrder], from, to));
  };

  return (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        side={side}
        align={align}
        className="max-h-(--available-height) w-72 gap-0 overflow-hidden p-1"
      >
        <div className="flex shrink-0 items-center gap-2 py-1 pr-1 pl-2">
          <span className="flex-1 text-label font-medium">
            {t(($) => $.detail.sidebar_settings.title)}
          </span>
          <button
            type="button"
            disabled={!customized}
            onClick={onReset}
            className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-caption text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          >
            <RotateCcw className="size-3" />
            {t(($) => $.detail.sidebar_settings.reset)}
          </button>
        </div>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={DRAG_MODIFIERS}
          onDragEnd={onDragEnd}
        >
          <SortableContext
            items={availableOrder}
            strategy={verticalListSortingStrategy}
          >
            <ul className="relative flex min-h-0 flex-col overflow-y-auto">
              {availableOrder.map((id) => {
                const locked = TICKET_SIDEBAR_ALWAYS_SHOWN.includes(id);
                const shown = !hidden.includes(id);
                const note = locked
                  ? t(($) => $.detail.sidebar_settings.always_shown)
                  : shown && emptySections.has(id)
                    ? t(($) => $.detail.sidebar_settings.empty)
                    : null;
                return (
                  <SectionRow
                    key={id}
                    id={id}
                    label={labels[id]}
                    note={note}
                    shown={shown}
                    locked={locked}
                    onShownChange={(next) => onHiddenChange(id, !next)}
                  />
                );
              })}
            </ul>
          </SortableContext>
        </DndContext>
        <p className="-mx-1 mt-1 shrink-0 border-t px-3 pt-2 pb-1.5 text-micro text-muted-foreground">
          {t(($) => $.detail.sidebar_settings.footer)}
        </p>
      </PopoverContent>
    </Popover>
  );
}

function SectionRow({
  id,
  label,
  note,
  shown,
  locked,
  onShownChange,
}: {
  id: TicketSidebarSection;
  label: string;
  note: string | null;
  shown: boolean;
  locked: boolean;
  onShownChange: (shown: boolean) => void;
}) {
  const { t } = useT("tickets");
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex h-8 shrink-0 items-center gap-1.5 rounded-md pr-3 pl-1 text-label",
        isDragging
          ? "relative z-10 bg-popover shadow-menu ring-1 ring-surface-border"
          : "hover:bg-accent/50",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        data-sidebar-settings-handle=""
        aria-label={t(($) => $.detail.sidebar_settings.drag_handle, { section: label })}
        className="flex size-5 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-faint-foreground outline-none hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
      >
        <GripVertical className="size-3.5" />
      </button>
      <span className={cn("min-w-0 flex-1 truncate", !shown && "text-muted-foreground")}>
        {label}
      </span>
      {note && (
        <span className="shrink-0 text-micro text-faint-foreground">{note}</span>
      )}
      <Switch
        size="sm"
        checked={shown}
        disabled={locked}
        onCheckedChange={onShownChange}
        aria-label={label}
      />
    </li>
  );
}
