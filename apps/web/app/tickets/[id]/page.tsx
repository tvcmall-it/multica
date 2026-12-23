import { TicketDetailPage } from "@multica/views/tickets";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <ErrorBoundary>
      <TicketDetailPage ticketId={id} />
    </ErrorBoundary>
  );
}
