import { TicketsPermissionsPage } from "@multica/views/tickets";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";

export default function Page() {
  return (
    <ErrorBoundary>
      <TicketsPermissionsPage />
    </ErrorBoundary>
  );
}
