"use client";

import { CircleHelp } from "lucide-react";

import { jumpToComment } from "@/components/comment/QuestionControls";
import { useDiscussionQuestions } from "@/hooks/useQuestions";

// The discussion's Open questions strip (signature depth FRD, F2 step 2,
// FR-4, FR-5): each unanswered question with who asked, linking to its
// reply. Hidden when there are none. It reads the same query as the replies'
// badges, so answering or reopening anywhere updates it live.
export function OpenQuestions({ workspaceId, discussionId }: { workspaceId: string; discussionId: string }) {
  const { data } = useDiscussionQuestions(workspaceId, discussionId);
  const open = data?.questions.filter((item) => !item.answer) ?? [];
  if (!open.length) return null;
  return <section aria-labelledby="open-questions-heading" className="canopy-rise border-t border-border py-6">
    <h2 id="open-questions-heading" className="type-card-title m-0 flex items-center gap-2">
      <CircleHelp size={18} aria-hidden="true" className="shrink-0 text-attention-text" />
      Open questions · {open.length}
    </h2>
    <ul className="mt-2 flex flex-col">
      {open.map((item) => <li key={item.commentId} className="min-w-0">
        <a
          href={`#comment-${item.commentId}`}
          onClick={(event) => jumpToComment(event, item.commentId)}
          className="flex min-h-9 min-w-0 flex-col justify-center rounded-sm py-1 pointer-coarse:min-h-11 sm:flex-row sm:items-baseline sm:justify-start sm:gap-3"
        >
          <span className="min-w-0 truncate text-text-primary underline decoration-1 underline-offset-4">{item.excerpt || "A question with files only"}</span>
          <span className="shrink-0 text-sm text-text-secondary">asked by {item.askerLabel}</span>
        </a>
      </li>)}
    </ul>
  </section>;
}
