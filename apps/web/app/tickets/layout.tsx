import type { ReactNode } from "react";
import { RequireTicketAuth } from "@multica/views/tickets";

export default function Layout({ children }: { children: ReactNode }) {
  return <RequireTicketAuth>{children}</RequireTicketAuth>;
}
