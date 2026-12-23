"use client";

import type { ReactNode } from "react";
import { ChevronDown, CircleUser } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { InitialAvatar } from "../labels";
import {
  listMembers,
  type PermissionRole,
  type TeamMember,
} from "../permissions-data";
import { PillButton } from "./pill-button";
import { SearchablePicker } from "./searchable-picker";

export const ASSIGNABLE_MEMBER_ROLES: PermissionRole[] = [
  "owner",
  "admin",
  "product",
  "developer",
];

export interface TicketMemberPickerProps {
  /** Member name, or empty string for unassigned. */
  value: string;
  onChange: (value: string) => void;
  /** Roles allowed in the picker options. Defaults to owner/admin/product/developer. */
  allowedRoles?: PermissionRole[];
  allowUnassigned?: boolean;
  disabled?: boolean;
  /** Optional label shown before the value in the pill trigger, e.g. 负责人. */
  label?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  triggerVariant?: "pill" | "inline";
  className?: string;
}

/**
 * Unified person picker for ticket surfaces. Reads ticket members (the
 * Multica user extension rows, including their public.user avatar), filters
 * candidates by work role, and keeps the interaction consistent with
 * Multica's assignee picker.
 */
export function TicketMemberPicker({
  value,
  onChange,
  allowedRoles = ASSIGNABLE_MEMBER_ROLES,
  allowUnassigned = false,
  disabled = false,
  label,
  placeholder,
  searchPlaceholder,
  triggerVariant = "pill",
  className,
}: TicketMemberPickerProps) {
  const { t } = useT("tickets");
  const members = listMembers();
  const unassignedLabel = placeholder ?? t(($) => $.common.unassigned);
  const selectedMember = members.find(
    (member) =>
      member.name === value ||
      member.email === value ||
      member.id === value ||
      member.userId === value,
  );
  const unassigned = !value || value === "未分配" || value === "待分配";
  const displayName = unassigned ? unassignedLabel : selectedMember?.name || value;
  const resolvedSearchPlaceholder =
    searchPlaceholder ?? t(($) => $.detail.search_assignee);

  const seen = new Set<string>();
  const options = members
    .filter((member) => {
      if (!allowedRoles.includes(member.role)) return false;
      if (member.status === "suspended") return false;
      if (seen.has(member.name)) return false;
      seen.add(member.name);
      return true;
    })
    .map((member) => ({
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

  const groups: { label?: string; options: typeof options }[] = [];
  if (allowUnassigned) {
    groups.push({
      options: [
        {
          value: "",
          label: unassignedLabel,
          icon: <CircleUser className="size-3.5 text-muted-foreground" />,
        },
      ],
    });
  }
  if (options.length > 0) {
    groups.push({
      label: t(($) => $.detail.members_label),
      options,
    });
  }

  const avatar: ReactNode = unassigned ? (
    <CircleUser className="size-3.5 shrink-0 text-muted-foreground" />
  ) : (
    <InitialAvatar
      name={displayName}
      avatarUrl={selectedMember?.avatarUrl}
      className={cn(
        triggerVariant === "inline" ? "size-4.5 text-micro" : "size-5 text-[10px]",
      )}
    />
  );

  const trigger =
    triggerVariant === "inline" ? (
      <button
        type="button"
        disabled={disabled}
        className={cn(
          "-mx-1 inline-flex h-6 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1 text-body text-foreground transition-colors outline-none hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring data-popup-open:bg-accent disabled:cursor-default disabled:hover:bg-transparent",
          className,
        )}
      >
        {avatar}
        <span className="truncate">{displayName}</span>
        {!disabled && <ChevronDown className="size-3 shrink-0 text-muted-foreground" />}
      </button>
    ) : (
      <PillButton
        disabled={disabled}
        className={cn(disabled && "cursor-default opacity-100", className)}
      >
        {avatar}
        <span className="max-w-32 truncate">
          {label ? (
            <>
              <span className="text-muted-foreground">{label}</span>
              <span className="text-foreground"> · </span>
            </>
          ) : null}
          <span className="text-foreground">{displayName}</span>
        </span>
      </PillButton>
    );

  if (disabled) return trigger;

  return (
    <SearchablePicker
      title={label ?? t(($) => $.common.assignee)}
      searchPlaceholder={resolvedSearchPlaceholder}
      groups={groups}
      selected={unassigned ? "" : selectedMember?.name ?? value}
      onSelect={onChange}
      trigger={trigger}
    />
  );
}

export type { TeamMember };
