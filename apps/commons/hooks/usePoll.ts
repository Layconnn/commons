"use client";

import { trpc } from "@/lib/trpc/api-client";

// Polls (real time FRD, F10; FR-35 to FR-40). The card refreshes through the
// poll.changed live rule (poll.get by pollId); mutations write their result
// straight into the cache so the voter sees it at once.

export function usePoll(workspaceId: string, pollId: string) {
  return trpc.poll.get.useQuery({ workspaceId, pollId }, { enabled: Boolean(workspaceId && pollId), retry: false });
}

export function usePollActions(workspaceId: string, pollId: string) {
  const utils = trpc.useUtils();
  const keep = (data: Awaited<ReturnType<typeof utils.poll.get.fetch>>) => utils.poll.get.setData({ workspaceId, pollId }, data);
  return {
    vote: trpc.poll.vote.useMutation({ onSuccess: keep }),
    close: trpc.poll.close.useMutation({
      onSuccess: (data) => {
        keep(data);
        void utils.activity.listByWorkspace.invalidate({ workspaceId });
      },
    }),
  };
}

export function useCreatePoll(workspaceId: string) {
  const utils = trpc.useUtils();
  return trpc.poll.create.useMutation({
    onSuccess: (poll) => {
      utils.poll.get.setData({ workspaceId, pollId: poll.id }, poll);
      // The poll reply joins its thread at once for its author (FR-40).
      if (poll.discussionId) void utils.comment.listByDiscussion.invalidate({ discussionId: poll.discussionId });
    },
  });
}

export function usePollConvertDraft(workspaceId: string, pollId: string | null) {
  return trpc.poll.convertDraft.useQuery({ workspaceId, pollId: pollId ?? "" }, { enabled: Boolean(workspaceId && pollId), retry: false, staleTime: Infinity });
}
