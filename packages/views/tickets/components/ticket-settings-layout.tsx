"use client";

import {
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Bot,
  Info,
  Search,
  Settings as SettingsIcon,
  X,
} from "@multica/ui/icons";
import { Card, CardContent } from "@multica/ui/components/ui/card";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { isImeComposing } from "@multica/core/utils";
import { cn } from "@multica/ui/lib/utils";
import { AppLink, useOptionalNavigation } from "../../navigation";
import { useT } from "../../i18n";
import { ticketPaths } from "../routes";

export type TicketSettingsTab = "runtime" | "requirements";

export const TICKET_SETTINGS_ANCHOR_ATTR = "data-ticket-settings-anchor";

/**
 * Copied from packages/views/settings/components/settings-layout.tsx and
 * adapted for the ticket module so the ticket settings pages share the
 * official Multica settings visual language without touching that module.
 */
export function TicketSettingsTab({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-7">
      <div className="flex min-w-0 items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="font-heading text-display-sm font-medium tracking-tight text-foreground">
              {title}
            </h2>
          </div>
          {description ? (
            <p className="mt-1 max-w-2xl text-label leading-5 text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? <div className="shrink-0 pt-0.5">{actions}</div> : null}
      </div>
      {children}
    </div>
  );
}

export function TicketSettingsSection({
  title,
  description,
  action,
  anchor,
  children,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  anchor?: string;
  children: ReactNode;
  className?: string;
}) {
  const headingId = useId();
  return (
    <section
      className={cn("scroll-mt-6 space-y-2.5", className)}
      aria-labelledby={title ? headingId : undefined}
      {...(anchor ? { [TICKET_SETTINGS_ANCHOR_ATTR]: anchor } : {})}
    >
      {title || description || action ? (
        <div className="flex min-w-0 items-end justify-between gap-4">
          <div className="min-w-0">
            {title ? (
              <h3
                id={headingId}
                className="text-body font-semibold text-foreground"
              >
                {title}
              </h3>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-caption leading-5 text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function TicketSettingsCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("gap-0 py-0 shadow-surface", className)}>
      <CardContent className="divide-y divide-surface-border px-0">
        {children}
      </CardContent>
    </Card>
  );
}

export function TicketSettingsInfoNote({
  icon,
  children,
  className,
}: {
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="note"
      className={cn(
        "flex items-center justify-between gap-4 rounded-card border border-surface-border bg-muted/45 px-3.5 py-2.5 text-caption text-muted-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        {icon ?? (
          <Info
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}

const SETTINGS_CONTROL_WIDTHS = {
  text: "sm:w-64",
  "select-wide": "sm:w-72",
  select: "sm:w-44",
  code: "sm:w-36",
  none: "sm:max-w-none",
} as const;

type TicketSettingsControlSize = keyof typeof SETTINGS_CONTROL_WIDTHS;

export function TicketSettingsRow({
  label,
  description,
  children,
  className,
  size,
  align = "center",
  anchor,
}: {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  size?: TicketSettingsControlSize;
  align?: "center" | "start";
  anchor?: string;
}) {
  return (
    <div
      {...(anchor ? { [TICKET_SETTINGS_ANCHOR_ATTR]: anchor } : {})}
      className={cn(
        "flex min-h-14 scroll-mt-6 gap-4 px-4 py-2.5 transition-colors duration-200 ease-ui-out motion-reduce:transition-none data-[flash=true]:bg-surface-selected sm:justify-between sm:gap-6",
        size ? "flex-col sm:flex-row" : "flex-row justify-between",
        align === "center"
          ? size
            ? "sm:items-center"
            : "items-center"
          : size
            ? "sm:items-start"
            : "items-start",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="text-label font-medium leading-5 text-foreground">
          {label}
        </div>
        {description ? (
          <div className="mt-0.5 text-caption leading-4 text-muted-foreground">
            {description}
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          "shrink-0 sm:w-auto sm:max-w-[56%]",
          size ? "w-full" : "w-auto max-w-[56%]",
          size ? SETTINGS_CONTROL_WIDTHS[size] : undefined,
        )}
      >
        {children}
      </div>
    </div>
  );
}

interface TicketSettingsSearchEntry {
  tab: TicketSettingsTab;
  anchor?: string;
  title: string;
  description?: string;
  keywords?: readonly string[];
}

interface TicketSettingsSearchResult extends TicketSettingsSearchEntry {
  snippet?: string;
}

const SNIPPET_LEAD = 6;
const SNIPPET_LENGTH = 16;
const ELLIPSIS = "...";

function descriptionSnippet(description: string, needle: string): string {
  const at = description.toLocaleLowerCase().indexOf(needle);
  if (at < 0 || at + needle.length <= SNIPPET_LENGTH) return description;
  const start = Math.max(0, at - SNIPPET_LEAD);
  return `${ELLIPSIS}${description.slice(start)}`;
}

function textMatchScore(text: string, needle: string): number {
  const lower = text.toLocaleLowerCase();
  if (lower === needle) return 100;
  if (lower.startsWith(needle)) return 80;
  const idx = lower.indexOf(needle);
  if (idx < 0) return 0;
  const prev = lower[idx - 1];
  if (prev && /[\s\-_/.·(&]/.test(prev)) return 60;
  return 40;
}

/** Copied from the official settings search ranking, scoped to ticket tabs. */
function searchTicketSettings(
  entries: readonly TicketSettingsSearchEntry[],
  query: string,
): TicketSettingsSearchResult[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const scored: {
    result: TicketSettingsSearchResult;
    score: number;
    isPage: boolean;
    order: number;
  }[] = [];
  const seen = new Set<string>();
  for (let order = 0; order < entries.length; order++) {
    const entry = entries[order]!;
    const key = `${entry.tab}#${entry.anchor ?? ""}`;
    if (seen.has(key)) continue;
    let score = textMatchScore(entry.title, needle);
    if (entry.keywords) {
      for (const keyword of entry.keywords) {
        const keywordScore = textMatchScore(keyword, needle);
        if (keywordScore > score) score = keywordScore;
      }
    }
    const inDescription =
      !!entry.description &&
      entry.description.toLocaleLowerCase().includes(needle);
    if (score === 0 && inDescription) score = 20;
    if (score === 0) continue;
    seen.add(key);
    scored.push({
      result: {
        ...entry,
        snippet: entry.description
          ? inDescription
            ? descriptionSnippet(entry.description, needle)
            : entry.description
          : undefined,
      },
      score,
      isPage: !entry.anchor,
      order,
    });
  }
  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.isPage) - Number(a.isPage) ||
        a.order - b.order,
    )
    .map((item) => item.result);
}

function settingsTabHref(tab: TicketSettingsTab, anchor?: string): string {
  const params = new URLSearchParams();
  params.set("tab", tab);
  if (anchor) params.set("section", anchor);
  return `${ticketPaths.ticketSettings()}?${params.toString()}`;
}

const SETTINGS_NAV_ITEM_CLASS =
  "flex min-h-7 items-center gap-2.5 rounded-nav-item px-2.5 py-1 text-label transition-[background-color,color,box-shadow] duration-150 ease-ui-out outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none";

/** Copied from the official SettingsPage sidebar navigation + search. */
export function TicketSettingsSidebar({
  activeTab,
}: {
  activeTab: TicketSettingsTab;
}) {
  const { t } = useT("tickets");
  const navigation = useOptionalNavigation();
  const [query, setQuery] = useState("");
  const [activeResult, setActiveResult] = useState(0);

  const items: Array<{
    value: TicketSettingsTab;
    label: string;
    icon: typeof Bot;
  }> = [
    {
      value: "runtime",
      label: t(($) => $.settings.runtime_section),
      icon: Bot,
    },
    {
      value: "requirements",
      label: t(($) => $.nav.settings_requirements),
      icon: SettingsIcon,
    },
  ];

  const entries = useMemo<TicketSettingsSearchEntry[]>(
    () => [
      {
        tab: "runtime",
        anchor: "runtime",
        title: t(($) => $.settings.runtime_section),
        description: t(($) => $.settings.description),
        keywords: ["Agent runtime", "runtime", "运行环境", "智能体运行环境"],
      },
      {
        tab: "runtime",
        anchor: "workspace",
        title: t(($) => $.settings.workspace_label),
        description: t(($) => $.settings.workspace_hint),
        keywords: ["workspace", "Agent workspace", "工作区", "智能体工作区"],
      },
      {
        tab: "runtime",
        anchor: "actor",
        title: t(($) => $.settings.actor_label),
        description: t(($) => $.settings.actor_hint),
        keywords: ["service account", "actor", "服务账号"],
      },
      {
        tab: "runtime",
        anchor: "allowlist",
        title: t(($) => $.settings.allowlist_label),
        description: t(($) => $.settings.allowlist_hint),
        keywords: ["allowed agents", "agents", "允许的智能体", "智能体"],
      },
      {
        tab: "requirements",
        anchor: "requirements",
        title: t(($) => $.nav.settings_requirements),
        description: t(($) => $.settings.defaults_section),
        keywords: ["Requirements", "需求"],
      },
      {
        tab: "requirements",
        anchor: "default-agent",
        title: t(($) => $.settings.default_agent_label),
        description: t(($) => $.settings.default_agent_hint),
        keywords: ["default agent", "agent", "默认智能体", "智能体"],
      },
      {
        tab: "requirements",
        anchor: "requirement-collector",
        title: t(($) => $.settings.requirement_collector_label),
        description: t(($) => $.settings.requirement_collector_hint),
        keywords: [
          "requirement collector agent",
          "collector",
          "需求收集智能体",
        ],
      },
    ],
    [t],
  );
  const results = useMemo(
    () => searchTicketSettings(entries, query),
    [entries, query],
  );

  const pageLabel = (tab: TicketSettingsTab) =>
    tab === "runtime"
      ? t(($) => $.settings.runtime_section)
      : t(($) => $.nav.settings_requirements);

  const panel = (
    <div className="relative mx-2 mb-3 hidden shrink-0 md:block">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <input
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveResult(0);
        }}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActiveResult((current) =>
              Math.min(current + 1, Math.max(results.length - 1, 0)),
            );
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveResult((current) => Math.max(current - 1, 0));
          } else if (event.key === "Enter") {
            event.preventDefault();
            const result = results[activeResult];
            if (result) {
              navigation?.push(settingsTabHref(result.tab, result.anchor));
            }
          } else if (event.key === "Escape" && query) {
            event.preventDefault();
            setQuery("");
          }
        }}
        placeholder={t(($) => $.settings.search)}
        aria-label={t(($) => $.settings.search)}
        aria-controls={query ? "ticket-settings-search-results" : undefined}
        className="h-8 w-full rounded-lg border border-transparent bg-muted/65 pl-8 pr-7 text-label outline-none transition-[background-color,border-color] duration-150 ease-ui-out placeholder:text-muted-foreground hover:bg-muted/85 focus-visible:border-ring focus-visible:bg-surface focus-visible:ring-1 focus-visible:ring-ring motion-reduce:transition-none [&::-webkit-search-cancel-button]:hidden"
      />
      {query ? (
        <TooltipHint label={t(($) => $.settings.search_clear)}>
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label={t(($) => $.settings.search_clear)}
            className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </TooltipHint>
      ) : null}
    </div>
  );

  return (
    <>
      {panel}
      <nav
        aria-label={t(($) => $.nav.settings)}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-6"
      >
        {query ? (
          <div className="space-y-1">
            <p
              className="px-3 pb-1 text-caption text-muted-foreground"
              role="status"
            >
              {results.length > 0
                ? t(($) => $.settings.search_results, { count: results.length })
                : t(($) => $.settings.search_empty)}
            </p>
            <ul
              id="ticket-settings-search-results"
              role="listbox"
              aria-label={t(($) => $.settings.search)}
            >
              {results.map((result, position) => (
                <li key={`${result.tab}#${result.anchor ?? ""}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={position === activeResult}
                    onClick={() => {
                      setActiveResult(position);
                      navigation?.push(
                        settingsTabHref(result.tab, result.anchor),
                      );
                    }}
                    onMouseMove={() => setActiveResult(position)}
                    className={cn(
                      "w-full rounded-lg px-3 py-2 text-left transition-colors duration-100 ease-ui-out outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none",
                      position === activeResult
                        ? "bg-surface-selected text-surface-selected-foreground"
                        : "hover:bg-surface-hover",
                    )}
                  >
                    <span className="block truncate text-label font-medium text-foreground">
                      {result.title}
                    </span>
                    {result.snippet ? (
                      <span className="mt-0.5 block truncate text-caption text-muted-foreground">
                        {result.snippet}
                      </span>
                    ) : null}
                    <span className="mt-0.5 block truncate text-caption text-muted-foreground">
                      {pageLabel(result.tab)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <section aria-labelledby="ticket-settings-group">
            <div className="mb-1 flex h-5 min-w-0 items-center px-2.5">
              <h2
                id="ticket-settings-group"
                className="min-w-0 truncate font-sans text-caption leading-4 font-medium text-faint-foreground"
              >
                {t(($) => $.nav.section_settings)}
              </h2>
            </div>
            <ul className="space-y-px">
              {items.map((item) => {
                const isActive = activeTab === item.value;
                const Icon = item.icon;
                return (
                  <li key={item.value}>
                    <AppLink
                      href={settingsTabHref(item.value)}
                      data-mc="nav-item"
                      data-active={isActive ? "true" : "false"}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        SETTINGS_NAV_ITEM_CLASS,
                        isActive
                          ? "bg-surface font-medium text-foreground shadow-surface ring-1 ring-surface-border"
                          : "text-nav-item hover:bg-nav-item-hover hover:text-nav-item-hover-foreground",
                      )}
                    >
                      <Icon
                        className={cn(
                          "size-4 shrink-0",
                          isActive
                            ? "text-foreground"
                            : "text-muted-foreground",
                        )}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {item.label}
                      </span>
                    </AppLink>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </nav>
    </>
  );
}
