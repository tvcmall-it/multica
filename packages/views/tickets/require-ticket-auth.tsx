"use client";

import { useEffect, type ReactNode } from "react";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useAuthStore } from "@multica/core/auth";
import { paths } from "@multica/core/paths";
import { useNavigation } from "../navigation";

export function RequireTicketAuth({ children }: { children: ReactNode }) {
  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const { pathname, searchParams, replace } = useNavigation();
  const search = searchParams.toString();

  useEffect(() => {
    if (isLoading || user) return;
    const next = search ? `${pathname}?${search}` : pathname;
    replace(`${paths.login()}?next=${encodeURIComponent(next)}`);
  }, [isLoading, pathname, replace, search, user]);

  if (isLoading || !user) {
    return (
      <div className="flex h-full items-center justify-center bg-background">
        <Spinner className="size-5 text-muted-foreground" />
      </div>
    );
  }

  return <>{children}</>;
}
