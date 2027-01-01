"use client";

import type { SsoView } from "@repo/validators/enterprise";

import { trpc } from "@/lib/trpc/api-client";

// Domains and single sign-on on the client (H7 TDD, Client). sso.changed
// refreshes the page in other tabs (lib/live/rules.ts); a change here shows
// at once from its own answer.
export function useSso(workspaceId: string) {
  return trpc.sso.get.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) });
}

export function useSsoActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => utils.sso.get.invalidate({ workspaceId });
  const show = (view: SsoView) => { utils.sso.get.setData({ workspaceId }, view); };
  return {
    addDomain: trpc.sso.addDomain.useMutation({ onSuccess: refresh }),
    checkDomain: trpc.sso.checkDomain.useMutation({ onSettled: refresh }),
    removeDomain: trpc.sso.removeDomain.useMutation({ onSuccess: refresh }),
    saveConnection: trpc.sso.saveConnection.useMutation({ onSuccess: show }),
    removeConnection: trpc.sso.removeConnection.useMutation({ onSuccess: show }),
    startTest: trpc.sso.startTest.useMutation(),
    setEnabled: trpc.sso.setEnabled.useMutation({ onSuccess: show }),
    setRequired: trpc.sso.setRequired.useMutation({ onSuccess: show }),
  };
}

type Failure = { data?: { code?: string } | null; message?: string } | null;

// The server's own words for what it refused; plain ones for the rest.
export function ssoError(error: Failure, fallback = "Could not save. Please try again."): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes at once. Wait a minute and try again.";
  if (code === "FORBIDDEN") return "Only the workspace owner can change single sign-on.";
  if ((code === "BAD_REQUEST" || code === "CONFLICT" || code === "NOT_FOUND") && error.message && !error.message.startsWith("[")) return error.message;
  return fallback;
}
