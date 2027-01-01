"use client";

import { trpc } from "@/lib/trpc/api-client";

// Retention and exports (H7 FRD, F11; FR-70 to FR-75). data.changed refreshes
// these in every tab (lib/live/rules.ts); a change here shows at once.

export function useDataControls(workspaceId: string) {
  return trpc.dataControls.get.useQuery({ workspaceId }, { enabled: Boolean(workspaceId), retry: false });
}

export function useDataActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const saved = { onSuccess: (view: Parameters<ReturnType<typeof trpc.useUtils>["dataControls"]["get"]["setData"]>[1]) => utils.dataControls.get.setData({ workspaceId }, view) };
  return {
    setMessages: trpc.dataControls.setMessageRetention.useMutation(saved),
    setAudit: trpc.dataControls.setAuditRetention.useMutation(saved),
    startExport: trpc.dataControls.startExport.useMutation({ onSuccess: () => utils.dataControls.get.invalidate({ workspaceId }) }),
  };
}

// A refusal in words; the server's own message where it says what to do.
export function dataError(error: { message: string; data?: { code?: string } | null } | null | undefined, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  if (code === "FORBIDDEN") return "You no longer have permission to do this.";
  return (code === "CONFLICT" || code === "BAD_REQUEST") && error.message ? error.message : fallback;
}
