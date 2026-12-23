"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useAuthStore } from "@multica/core/auth";
import { paths } from "@multica/core/paths";
import { useNavigation } from "../navigation";
import { hydrateTicketDataFromApi, watchTicketEvents } from "./api-sync";

export function RequireTicketAuth({ children }: { children: ReactNode }) {
  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const { pathname, searchParams, replace } = useNavigation();
  const search = searchParams.toString();
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const userId = user?.id ?? null;

  useEffect(() => {
    if (isLoading || user) return;
    const next = search ? `${pathname}?${search}` : pathname;
    replace(`${paths.login()}?next=${encodeURIComponent(next)}`);
  }, [isLoading, pathname, replace, search, user]);

  useEffect(() => {
    if (isLoading || !userId) {
      setReady(false);
      return;
    }
    let active = true;
    void hydrateTicketDataFromApi().finally(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, [isLoading, userId]);

  useEffect(() => {
    if (isLoading || !userId) return;
    return watchTicketEvents(() => {
      void hydrateTicketDataFromApi(true).then((ok) => {
        if (ok) setRevision((value) => value + 1);
      });
    });
  }, [isLoading, userId]);

  if (isLoading || !user || !ready) {
    return (
      <div className="flex h-full items-center justify-center bg-background">
        <Spinner className="size-5 text-muted-foreground" />
      </div>
    );
  }

  return <Fragment key={revision}>{children}</Fragment>;
}
