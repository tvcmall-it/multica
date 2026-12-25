import { TicketTaskDetailPage } from "@multica/views/tickets/ticket-task-detail-page";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <ErrorBoundary>
      <TicketTaskDetailPage taskId={id} />
    </ErrorBoundary>
  );
}
