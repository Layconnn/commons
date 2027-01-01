"use client";

import { trpc } from "@/lib/trpc/api-client";

// SCIM settings (H7 FRD, F10; FR-64). sso.changed refreshes them in every tab
// (lib/live/rules.ts); here a change refreshes this tab at once.
export function useScim(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => { void utils.scim.get.invalidate({ workspaceId }); };
  return {
    view: trpc.scim.get.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) }),
    create: trpc.scim.createToken.useMutation({ onSuccess: refresh }),
    revoke: trpc.scim.revokeToken.useMutation({ onSuccess: refresh }),
  };
}

// A plain sentence for a token change that failed.
export function scimError(error: { data?: { code?: string } | null; message?: string } | null | undefined, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Please wait a moment and try again.";
  if (code === "FORBIDDEN") return "Only the workspace owner can change SCIM.";
  if ((code === "CONFLICT" || code === "NOT_FOUND" || code === "PRECONDITION_FAILED") && error.message) return error.message;
  return fallback;
}
