"use client";

import type { ReactNode } from "react";
import {
  Archive,
  CheckCircle2,
  CircleDot,
  FileText,
  Star,
  X,
} from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { cn } from "@multica/ui/lib/utils";
import { useLocale, useT } from "../../i18n";
import { AppLink } from "../../navigation";
import type { TicketSurveyRecordDTO, TicketSurveyStatus } from "../api";
import { InitialAvatar, StatusBadge } from "../labels";
import { ticketPaths } from "../routes";
import { surveyRecordStatus } from "./survey-status-filter-menu";

function MetaItem({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex min-w-0 items-center gap-1.5 text-caption font-medium text-foreground">
        {children}
      </dd>
    </div>
  );
}

function AnswerCard({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-surface p-3.5">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className="mt-2 text-body font-medium leading-relaxed text-foreground">
        {children}
      </div>
    </div>
  );
}

export function SurveyDetailDialog({
  record,
  open,
  onOpenChange,
}: {
  record: TicketSurveyRecordDTO | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useT("tickets");
  const locale = useLocale();
  if (!record) return null;

  const status = surveyRecordStatus(record);
  const statusLabel = (value: TicketSurveyStatus): string => {
    switch (value) {
      case "collected":
        return t(($) => $.survey_info.status_collected);
      case "archived":
        return t(($) => $.survey_info.status_archived);
      default:
        return t(($) => $.survey_info.status_collecting);
    }
  };
  const statusMeta = (value: TicketSurveyStatus) => {
    switch (value) {
      case "collected":
        return {
          tone: "success",
          icon: <CheckCircle2 className="size-3.5 shrink-0" />,
        };
      case "archived":
        return {
          tone: "muted",
          icon: <Archive className="size-3.5 shrink-0" />,
        };
      default:
        return {
          tone: "warning",
          icon: <CircleDot className="size-3.5 shrink-0" />,
        };
    }
  };
  const resolutionLabel = (value: string): string => {
    switch (value) {
      case "resolved":
        return t(($) => $.survey_info.resolution_resolved);
      case "partial":
        return t(($) => $.survey_info.resolution_partial);
      case "unresolved":
        return t(($) => $.survey_info.resolution_unresolved);
      default:
        return "";
    }
  };
  const valueLabel = (value: string): string => {
    switch (value) {
      case "above":
        return t(($) => $.survey_info.value_above);
      case "expected":
        return t(($) => $.survey_info.value_expected);
      case "below":
        return t(($) => $.survey_info.value_below);
      default:
        return "";
    }
  };
  const optimizationLabel = (value: string): string => {
    switch (value) {
      case "yes":
        return t(($) => $.survey_info.optimization_yes);
      case "no":
        return t(($) => $.survey_info.optimization_no);
      default:
        return "";
    }
  };
  const formatDateTime = (value?: string): string => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  };

  const unanswered = (
    <span className="font-normal text-muted-foreground">
      {t(($) => $.survey_info.unanswered)}
    </span>
  );
  const ownerName = record.owner_name?.trim() || t(($) => $.common.unassigned);
  const submitterName =
    record.submitter_name?.trim() || t(($) => $.common.unassigned);
  const headerStatus = statusMeta(status);
  const answersAvailable = record.completed;
  const resolution = answersAvailable
    ? resolutionLabel(record.q04_resolution)
    : "";
  const value = answersAvailable ? valueLabel(record.q05_value) : "";
  const optimization = answersAvailable
    ? optimizationLabel(record.q08_optimization)
    : "";
  const detail = answersAvailable ? record.q06_value_detail?.trim() ?? "" : "";
  const suggestion = answersAvailable ? record.q09_suggestion?.trim() ?? "" : "";
  const experience = answersAvailable ? record.q07_experience : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex max-h-[min(88vh,780px)] flex-col gap-0 overflow-hidden",
          "!top-1/2 !left-1/2 !-translate-x-1/2 !-translate-y-1/2",
          "!w-[calc(100%-2rem)] !max-w-2xl p-0",
        )}
      >
        <DialogHeader className="flex shrink-0 flex-row items-start justify-between gap-3 border-b border-border/60 px-5 py-3.5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
              <FileText className="size-4" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-body font-semibold text-foreground">
                {t(($) => $.survey_info.detail_title)}
              </DialogTitle>
              <DialogDescription className="mt-0.5 truncate text-caption text-muted-foreground">
                {record.ticket_number} · {record.ticket_title}
              </DialogDescription>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <StatusBadge tone={headerStatus.tone}>
              {headerStatus.icon}
              {statusLabel(status)}
            </StatusBadge>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t(($) => $.common.close)}
              onClick={() => onOpenChange(false)}
              className="text-muted-foreground"
            >
              <X />
            </Button>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="space-y-4">
            <section className="rounded-xl border border-border/70 bg-surface p-4">
              <div className="min-w-0">
                <AppLink
                  href={ticketPaths.ticketDetail(record.ticket_id)}
                  className="text-caption tabular-nums text-muted-foreground hover:text-foreground"
                >
                  {record.ticket_number || record.ticket_id}
                </AppLink>
                <h3 className="mt-1 text-body font-semibold leading-snug text-foreground">
                  {record.ticket_title || t(($) => $.survey_info.unanswered)}
                </h3>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                <MetaItem label={t(($) => $.survey_info.col_owner)}>
                  <InitialAvatar
                    name={ownerName}
                    className="size-5 shrink-0 text-micro"
                  />
                  <span className="truncate">{ownerName}</span>
                </MetaItem>
                <MetaItem label={t(($) => $.survey_info.col_submitter)}>
                  <InitialAvatar
                    name={submitterName}
                    className="size-5 shrink-0 text-micro"
                  />
                  <span className="truncate">{submitterName}</span>
                </MetaItem>
                <MetaItem label={t(($) => $.survey_info.detail_sent_at)}>
                  <span className="truncate tabular-nums">
                    {formatDateTime(record.created_at) || unanswered}
                  </span>
                </MetaItem>
                <MetaItem label={t(($) => $.survey_info.detail_completed_at)}>
                  <span className="truncate tabular-nums">
                    {record.completed && record.completed_at
                      ? formatDateTime(record.completed_at)
                      : unanswered}
                  </span>
                </MetaItem>
              </dl>
            </section>

            <section className="space-y-3">
              <h3 className="text-caption font-medium text-muted-foreground">
                {t(($) => $.survey_info.detail_answers)}
              </h3>
              {!record.completed && (
                <div className="rounded-lg border border-dashed border-border/70 bg-muted/30 px-3.5 py-3 text-caption leading-relaxed text-muted-foreground">
                  {t(($) => $.survey_info.detail_not_submitted)}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <AnswerCard label={t(($) => $.survey_info.col_resolution)}>
                  {resolution ? (
                    <StatusBadge
                      tone={
                        record.q04_resolution === "resolved"
                          ? "success"
                          : record.q04_resolution === "unresolved"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {resolution}
                    </StatusBadge>
                  ) : (
                    unanswered
                  )}
                </AnswerCard>
                <AnswerCard label={t(($) => $.survey_info.col_value)}>
                  {value ? (
                    <StatusBadge
                      tone={
                        record.q05_value === "above"
                          ? "success"
                          : record.q05_value === "below"
                            ? "warning"
                            : "info"
                      }
                    >
                      {value}
                    </StatusBadge>
                  ) : (
                    unanswered
                  )}
                </AnswerCard>
                <AnswerCard label={t(($) => $.survey_info.col_experience)}>
                  {experience > 0 ? (
                    <span className="inline-flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((score) => (
                        <Star
                          key={score}
                          className={cn(
                            "size-4",
                            score <= experience
                              ? "fill-current text-warning"
                              : "text-muted-foreground/30",
                          )}
                        />
                      ))}
                      <span className="ml-1 text-caption tabular-nums text-muted-foreground">
                        {`${experience}/5`}
                      </span>
                    </span>
                  ) : (
                    unanswered
                  )}
                </AnswerCard>
                <AnswerCard label={t(($) => $.survey_info.col_optimization)}>
                  {optimization ? (
                    <StatusBadge
                      tone={record.q08_optimization === "yes" ? "warning" : "success"}
                    >
                      {optimization}
                    </StatusBadge>
                  ) : (
                    unanswered
                  )}
                </AnswerCard>
              </div>
              <AnswerCard label={t(($) => $.survey_info.col_value_detail)}>
                {detail ? (
                  <p className="whitespace-pre-wrap break-words font-normal leading-relaxed">
                    {detail}
                  </p>
                ) : (
                  unanswered
                )}
              </AnswerCard>
              <AnswerCard label={t(($) => $.survey_info.col_suggestion)}>
                {suggestion ? (
                  <p className="whitespace-pre-wrap break-words font-normal leading-relaxed">
                    {suggestion}
                  </p>
                ) : (
                  unanswered
                )}
              </AnswerCard>
            </section>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end border-t border-border/60 px-5 py-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {t(($) => $.common.close)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
