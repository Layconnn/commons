"use client";

import { useMutationState } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { TRPCClientErrorLike } from "@trpc/client";

import type { AppRouter } from "@/server/api/root";
import { trpc } from "@/lib/trpc/api-client";

export type DiscussionQuestions = inferRouterOutputs<AppRouter>["question"]["listByDiscussion"];
export type DiscussionQuestion = DiscussionQuestions["questions"][number];

// One query per discussion for the strip and every reply's badges and menu
// (signature depth FRD, FR-1, FR-4 to FR-6); live notices refresh it.
export function useDiscussionQuestions(workspaceId: string, discussionId: string, enabled = true) {
  return trpc.question.listByDiscussion.useQuery(
    { workspaceId, discussionId, state: "all" },
    { enabled: enabled && Boolean(workspaceId && discussionId) },
  );
}

export function useQuestionActions(workspaceId: string, discussionId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    utils.question.listByDiscussion.invalidate({ workspaceId, discussionId }),
    utils.question.openCount.invalidate({ workspaceId }),
    utils.home.pulse.invalidate(),
  ]);
  // A rejection may mean the question or comment changed: show what is true now.
  const options = { onSuccess: refresh, onError: refresh };
  return {
    mark: trpc.question.mark.useMutation(options),
    answer: trpc.question.answer.useMutation(options),
    reopen: trpc.question.reopen.useMutation(options),
  };
}

type QuestionError = TRPCClientErrorLike<AppRouter>;

// The latest failed question change on one comment, wherever it was started
// (its menu), so the comment can say what went wrong next to it.
export function useQuestionError(commentId: string): QuestionError | null {
  const errors = useMutationState({
    filters: {
      predicate: (mutation) => {
        const path = mutation.options.mutationKey?.[0];
        if (!Array.isArray(path) || path[0] !== "question") return false;
        const variables = mutation.state.variables as { commentId?: string; questionCommentId?: string; answerCommentId?: string } | undefined;
        return variables?.commentId === commentId || variables?.answerCommentId === commentId;
      },
    },
    select: (mutation) => ({ status: mutation.state.status, error: mutation.state.error as QuestionError | null, at: mutation.state.submittedAt }),
  });
  const latest = errors.reduce<(typeof errors)[number] | null>((last, item) => (!last || item.at >= last.at ? item : last), null);
  return latest?.status === "error" ? latest.error : null;
}
