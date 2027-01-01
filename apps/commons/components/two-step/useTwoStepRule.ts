"use client";

import { trpc } from "@/lib/trpc/api-client";

// A workspace's two-step rule on the client (H7 TDD, Required two-step).
// twostep.changed refreshes both in other tabs (lib/live/rules.ts).
export function useTwoStepRule(workspaceId: string) {
  return trpc.twoStepRule.get.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) });
}

export function useSetTwoStepRule(workspaceId: string) {
  const utils = trpc.useUtils();
  return trpc.twoStepRule.set.useMutation({
    onSuccess: (view) => {
      utils.twoStepRule.get.setData({ workspaceId }, view);
      void utils.twoStepRule.people.invalidate({ workspaceId });
      void utils.security.twoStep.invalidate();
    },
  });
}

type Failure = { data?: { code?: string } | null; message: string } | null;

// The server's own words for what it refused; plain ones for the rest.
export function twoStepRuleError(error: Failure): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes at once. Wait a minute and try again.";
  if (code === "FORBIDDEN") return "Only the workspace owner can change this.";
  if ((code === "BAD_REQUEST" || code === "CONFLICT") && !error.message.startsWith("[")) return error.message;
  return "Could not save. Please try again.";
}
