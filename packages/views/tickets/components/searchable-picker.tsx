"use client";

import { useState, type ReactElement, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Check, Search } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";

export interface SearchablePickerOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

/**
 * Searchable property menu copied from the picker behaviour in Multica's
 * issue creation and detail sidebars. Used by ticket property pills, detail
 * sidebar rows, and the requirement creation toolbar.
 */
export function SearchablePicker({
  title,
  searchPlaceholder,
  groups,
  selected,
  onSelect,
  trigger,
  align = "start",
  contentClassName,
}: {
  title?: string;
  searchPlaceholder?: string;
  groups: { label?: string; options: SearchablePickerOption[] }[];
  selected: string;
  onSelect: (value: string) => void;
  trigger: ReactElement;
  align?: "start" | "center" | "end";
  contentClassName?: string;
}) {
  const { t } = useT("tickets");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const filteredGroups = groups
    .map((group) => ({
      ...group,
      options: group.options.filter(
        (option) => !needle || option.label.toLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.options.length > 0);

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent
        align={align}
        className={cn("w-60 p-0", contentClassName)}
      >
        {searchPlaceholder && (
          <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="w-full bg-transparent text-caption text-foreground outline-none placeholder:text-muted-foreground"
              autoFocus
            />
          </div>
        )}
        {filteredGroups.length === 0 ? (
          <p className="px-3 py-3 text-center text-caption text-muted-foreground">
            {t(($) => $.common.none)}
          </p>
        ) : (
          <div className="max-h-64 overflow-y-auto p-1">
            {filteredGroups.map((group, groupIndex) => (
              <DropdownMenuGroup key={group.label ?? `group-${groupIndex}`}>
                {(group.label ?? (filteredGroups.length === 1 ? title : undefined)) && (
                  <DropdownMenuLabel>
                    {group.label ?? (filteredGroups.length === 1 ? title : undefined)}
                  </DropdownMenuLabel>
                )}
                {group.options.map((option) => (
                  <DropdownMenuItem
                    key={option.value || "none"}
                    onClick={() => onSelect(option.value)}
                    className="justify-between"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {option.icon}
                      <span className="truncate">{option.label}</span>
                    </span>
                    {option.value === selected && <Check />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
