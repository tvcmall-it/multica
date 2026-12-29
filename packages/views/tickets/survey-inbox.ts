"use client";

import { useEffect, useState } from "react";
import { ticketApi } from "./api";

export type SurveyInboxItem = {
  id: string;
  token: string;
  title: string;
  ticketId: string;
  ticketNumber: string;
  ticketTitle: string;
  createdAt: string;
  completed: boolean;
  completedAt?: string;
  expiresAt?: string;
};

let cachedItems: SurveyInboxItem[] | null = null;
let inflight: Promise<SurveyInboxItem[]> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function loadSurveyInboxItems(force = false): Promise<SurveyInboxItem[]> {
  if (!force && cachedItems !== null) return Promise.resolve(cachedItems);
  if (inflight) return inflight;
  inflight = ticketApi
    .listSurveys()
    .then((dtos) => {
      const next: SurveyInboxItem[] = [];
      for (const dto of dtos) {
        if (!dto?.id || !dto.token || dto.completed === true) continue;
        next.push({
          id: dto.id,
          token: dto.token,
          title:
            dto.title?.trim() ||
            (dto.ticket_number ? `${dto.ticket_number} 回访` : "回访"),
          ticketId: dto.ticket_id,
          ticketNumber: dto.ticket_number,
          ticketTitle: dto.ticket_title,
          createdAt: dto.created_at || new Date().toISOString(),
          completed: dto.completed === true,
          completedAt: dto.completed_at || undefined,
          expiresAt: dto.expires_at || undefined,
        });
      }
      cachedItems = next;
      emit();
      return next;
    })
    .catch(() => {
      if (cachedItems === null) cachedItems = [];
      emit();
      return cachedItems ?? [];
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function refreshSurveyInboxItems(): Promise<SurveyInboxItem[]> {
  return loadSurveyInboxItems(true);
}

export function resetSurveyInboxCache(): void {
  cachedItems = null;
  inflight = null;
  emit();
}

export function useSurveyInboxItems(enabled = true): {
  items: SurveyInboxItem[];
  loaded: boolean;
} {
  const [items, setItems] = useState<SurveyInboxItem[]>(cachedItems ?? []);
  const [loaded, setLoaded] = useState(cachedItems !== null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const sync = () => {
      if (!active) return;
      setItems(cachedItems ?? []);
      setLoaded(cachedItems !== null);
    };
    listeners.add(sync);
    sync();
    void loadSurveyInboxItems(cachedItems !== null);
    return () => {
      active = false;
      listeners.delete(sync);
    };
  }, [enabled]);

  return { items, loaded };
}
