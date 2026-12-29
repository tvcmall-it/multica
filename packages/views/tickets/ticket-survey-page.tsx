"use client";

import { BreadcrumbHeader } from "../layout/breadcrumb-header";
import { useT } from "../i18n";
import { ticketPaths } from "./routes";
import { TicketWorkbenchShell } from "./workbench-shell";
import { SurveyPage } from "./survey-page";
import { refreshSurveyInboxItems } from "./survey-inbox";

export function TicketSurveyPage({ token }: { token: string }) {
  const { t } = useT("tickets");
  const surveyLabel = (
    t as unknown as (path: string, options?: unknown) => string
  )("survey.short_title", { defaultValue: "满意度调查" });
  return (
    <TicketWorkbenchShell active="tickets">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <BreadcrumbHeader
          segments={[
            { href: ticketPaths.tickets(), label: t(($) => $.nav.tickets) },
          ]}
          leaf={
            <span className="truncate font-medium text-foreground">
              {surveyLabel}
            </span>
          }
        />
        <div className="min-h-0 flex-1 overflow-hidden">
          <SurveyPage
            token={token}
            inline
            onSubmitted={() => {
              void refreshSurveyInboxItems();
            }}
          />
        </div>
      </div>
    </TicketWorkbenchShell>
  );
}
