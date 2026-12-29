import { notFound } from "next/navigation";
import { TicketDetailPage } from "@multica/views/tickets/ticket-detail-page";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (id === "inbox") notFound();
  return (
    <ErrorBoundary>
      <TicketDetailPage ticketId={id} />
    </ErrorBoundary>
  );
}
