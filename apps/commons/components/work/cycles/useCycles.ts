"use client";

import { trpc } from "@/lib/trpc/api-client";

// Data for the cycle screens (work FRD, F10, F11). Live: cycle.changed and
// task.changed refetch every cycle query in other tabs (lib/live/rules.ts);
// the tab that saves updates its own caches here.

type TrpcLikeError = { message?: string; data?: { code?: string } | null } | null | undefined;

export function cycleError(error: TrpcLikeError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  // Input checks answer with a list of issues, not a sentence.
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  if (code === "CONFLICT" || code === "FORBIDDEN" || code === "BAD_REQUEST" || code === "NOT_FOUND") return sentence ?? fallback;
  return fallback;
}

export function useCycleSettings(workspaceId: string) {
  return trpc.cycle.settings.useQuery({ workspaceId }, { staleTime: 30_000, retry: false });
}

export function useUpdateCycleSettings(workspaceId: string) {
  const utils = trpc.useUtils();
  return trpc.cycle.updateSettings.useMutation({
    onSuccess: (data) => {
      utils.cycle.settings.setData({ workspaceId }, data);
      void utils.cycle.list.invalidate({ workspaceId });
      void utils.cycle.get.invalidate();
      void utils.cycle.report.invalidate();
      void utils.cycle.trend.invalidate({ workspaceId });
    },
  });
}

export function useCycleList(workspaceId: string) {
  return trpc.cycle.list.useQuery({ workspaceId }, { staleTime: 15_000, retry: false });
}
