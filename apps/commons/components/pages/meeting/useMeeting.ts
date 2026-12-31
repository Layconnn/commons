"use client";

import { trpc } from "@/lib/trpc/api-client";

// Meeting notes and action items (knowledge FRD, F14; FR-64 to FR-69). This
// tab refreshes at once after a change; other tabs and members follow through
// lib/live/rules.ts: page.content (meeting.items, pageTask.forDecision),
// page.tasks (pageTask.mine, home.needsYou, personal) and the decision kinds
// (follow-ups and the panel's decision statuses). The ticks and follow-up
// links themselves reach open editors on the page channel.

export function useMeetingItems(pageId: string, enabled = true) {
  return trpc.meeting.items.useQuery({ pageId }, { enabled: enabled && Boolean(pageId), retry: false, staleTime: 10_000 });
}

export function useMyActionItems(includeDone: boolean) {
  return trpc.pageTask.mine.useQuery({ includeDone }, { retry: false });
}

export function useDecisionFollowUps(workspaceId: string, decisionId: string) {
  return trpc.pageTask.forDecision.useQuery({ workspaceId, decisionId }, { enabled: Boolean(workspaceId && decisionId), retry: false });
}

function useRefresh() {
  const utils = trpc.useUtils();
  return (pageId?: string) => {
    void utils.pageTask.mine.invalidate();
    void utils.pageTask.forDecision.invalidate();
    void utils.home.needsYou.invalidate();
    if (pageId) void utils.meeting.items.invalidate({ pageId });
  };
}

export function useTaskDone() {
  const refresh = useRefresh();
  return trpc.pageTask.setDone.useMutation({ onSuccess: (item) => refresh(item.pageId) });
}

export function useMeetingActions(pageId: string) {
  const refresh = useRefresh();
  const utils = trpc.useUtils();
  return {
    propose: trpc.meeting.propose.useMutation({
      onSuccess: () => {
        refresh(pageId);
        void utils.decision.listByWorkspace.invalidate();
      },
    }),
    setFollowUp: trpc.meeting.setFollowUp.useMutation({ onSuccess: () => refresh(pageId) }),
  };
}

type TrpcLikeError = { message?: string; data?: { code?: string } | null } | null | undefined;

// A sentence for a failed call; input checks answer with a list of issues,
// not a sentence, so they get the fallback.
export function meetingError(error: TrpcLikeError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  if (code === "CONFLICT" || code === "FORBIDDEN" || code === "BAD_REQUEST" || code === "NOT_FOUND") return sentence ?? fallback;
  if (code === "SERVICE_UNAVAILABLE") return "Action items aren't available here yet.";
  return fallback;
}
