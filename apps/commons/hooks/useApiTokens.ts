"use client";

import { trpc } from "@/lib/trpc/api-client";

// API tokens (H7 FR-32, FR-33). Other tabs and other admins' pages refresh
// through "apitoken.changed" (lib/live/rules.ts).
export function useMyApiTokens() {
  const utils = trpc.useUtils();
  const refresh = () => utils.apiToken.listMine.invalidate();
  return {
    list: trpc.apiToken.listMine.useQuery(),
    create: trpc.apiToken.createPersonal.useMutation({ onSuccess: refresh }),
    revoke: trpc.apiToken.revokeMine.useMutation({ onSettled: refresh }),
  };
}

export function useWorkspaceApiTokens(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => utils.apiToken.listWorkspace.invalidate({ workspaceId });
  return {
    list: trpc.apiToken.listWorkspace.useQuery({ workspaceId }),
    create: trpc.apiToken.createWorkspace.useMutation({ onSuccess: refresh }),
    revoke: trpc.apiToken.revokeWorkspace.useMutation({ onSettled: refresh }),
  };
}

// What to say when creating fails: the server's own words when they help
// (the limit, no access), else a general line.
export function tokenProblem(error: { message: string; data?: { code?: string } | null } | null): string | null {
  if (!error) return null;
  return error.data?.code === "PRECONDITION_FAILED" || error.data?.code === "FORBIDDEN" ? error.message
    : error.data?.code === "TOO_MANY_REQUESTS" ? "That's a lot of new tokens. Try again in a while."
      : "Could not create the token. Try again.";
}
