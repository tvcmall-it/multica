"use client";

import { useQuery } from "@tanstack/react-query";
import {
  agentListOptions,
  memberListOptions,
  squadListOptions,
} from "@multica/core/workspace/queries";
import { getTicketAgentSettings } from "./mock-data";

/**
 * Workspace context for ticket comment @mentions.
 *
 * Ticket pages sit outside the workspace shell, so they do not populate the
 * workspace queries the shared mention picker reads. Hydrate the workspace
 * configured in ticket agent settings and hand its id to the editor's mention
 * suggestion as an explicit scope.
 */
export function useTicketMentionWorkspace(): string {
  const wsId = getTicketAgentSettings().workspaceId || "";
  useQuery({ ...memberListOptions(wsId), enabled: Boolean(wsId) });
  useQuery({ ...agentListOptions(wsId), enabled: Boolean(wsId) });
  useQuery({ ...squadListOptions(wsId), enabled: Boolean(wsId) });
  return wsId;
}
