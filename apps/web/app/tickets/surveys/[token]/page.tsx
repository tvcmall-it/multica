import { TicketSurveyPage } from "@multica/views/tickets";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";

export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return (
    <ErrorBoundary>
      <TicketSurveyPage token={decodeURIComponent(token)} />
    </ErrorBoundary>
  );
}
