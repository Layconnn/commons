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
  return <section aria-labelledby="open-questions-heading" className="canopy-rise mt-6 rounded-2xl border border-l-[3px] border-border-subtle border-l-attention bg-surface px-4 py-3.5 sm:px-5">
    <h2 id="open-questions-heading" className="flex items-center gap-2 text-sm font-semibold text-text-primary">
      <CircleHelp size={16} aria-hidden="true" className="text-attention-text" />
      Open questions · {open.length}
    </h2>
    <ul className="mt-2 flex flex-col gap-1">
      {open.map((item) => <li key={item.commentId} className="min-w-0">
        <a
          href={`#comment-${item.commentId}`}
          onClick={(event) => jumpToComment(event, item.commentId)}
          className="-mx-2 flex min-h-10 min-w-0 flex-col justify-center rounded-lg px-2 py-1 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring sm:flex-row sm:items-center sm:gap-2"
        >
          <span className="min-w-0 truncate text-sm text-text-primary">{item.excerpt || "A question with files only"}</span>
          <span className="shrink-0 text-xs text-text-muted">asked by {item.askerLabel}</span>
        </a>
      </li>)}
    </ul>
  </section>;
}
