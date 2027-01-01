"use client";

import { Menu } from "@chakra-ui/react";
import { CircleCheck, CircleHelp, GitPullRequestArrow, RotateCcw } from "lucide-react";
import Link from "next/link";
import type { MouseEvent } from "react";

import { commentActionError } from "@/components/comment/commentErrors";
import { StatusPill } from "@/components/ui/Canopy";
import { menuItemClasses } from "@/components/ui/overlay";
import { useDiscussionQuestions, useQuestionActions, useQuestionError, type DiscussionQuestion } from "@/hooks/useQuestions";

// Open questions on a reply (signature depth FRD, F2, FR-4 to FR-7): its
// badge, the answer it points to, "Promoted to a decision" (FR-1), and the
// menu items that mark, answer and reopen. Everything reads the discussion's
// one question query, so a change in another tab shows on every reply.

type CommentRef = { id: string; authorId: string | null | undefined; parentCommentId: string | null };
type Viewer = { id: string | undefined; canManageOthers: boolean };

const short = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);

// Moves to a reply already on the page; otherwise the link's hash does.
export function jumpToComment(event: MouseEvent<HTMLAnchorElement>, commentId: string) {
  if (showComment(commentId)) event.preventDefault();
}

// Scrolls to a reply on the page and focuses it; false when it is not there.
export function showComment(commentId: string) {
  const item = document.getElementById(`comment-${commentId}`);
  if (!item) return false;
  item.scrollIntoView?.({ block: "center" });
  item.querySelector<HTMLElement>("article")?.focus({ preventScroll: true });
  return true;
}

const linkClasses = "inline-flex min-h-6 items-center font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2";

function QuestionBadge({ question, workspaceId }: { question: DiscussionQuestion; workspaceId: string }) {
  if (!question.answer) {
    return <StatusPill tone="attention"><CircleHelp size={12} aria-hidden="true" /> Question · Open</StatusPill>;
  }
  if (question.answer.kind === "comment") {
    const answerId = question.answer.commentId;
    return <>
      <StatusPill tone="decided"><CircleCheck size={12} aria-hidden="true" /> Question · Answered</StatusPill>
      <a href={`#comment-${answerId}`} onClick={(event) => jumpToComment(event, answerId)} className={linkClasses}>See the answer</a>
    </>;
  }
  if (question.answer.kind === "removed") {
    return <>
      <StatusPill tone="decided"><CircleCheck size={12} aria-hidden="true" /> Question · Answered</StatusPill>
      <span className="text-text-muted">The answer was deleted</span>
    </>;
  }
  const decision = question.answer.decision;
  return <>
    <StatusPill tone="decided"><CircleCheck size={12} aria-hidden="true" /> Answered by a decision</StatusPill>
    {decision
      ? <Link href={`/workspace/${workspaceId}/decisions/${decision.id}`} className={`${linkClasses} max-w-full truncate`}>{short(decision.question, 80)}</Link>
      : <span className="text-text-muted">The proposal was deleted</span>}
  </>;
}

// Below a reply's text: its question state, whether it answers a question,
// and the decisions promoted from it. A proposal still open has its own card
// under the reply (ProposalCard).
export function CommentSignals({ workspaceId, discussionId, commentId }: { workspaceId: string; discussionId: string; commentId: string }) {
  const { data } = useDiscussionQuestions(workspaceId, discussionId);
  const failure = useQuestionError(commentId);
  const question = data?.questions.find((item) => item.commentId === commentId);
  const answers = data?.questions.filter((item) => item.answer?.kind === "comment" && item.answer.commentId === commentId) ?? [];
  const promotions = data?.promotions.filter((item) => item.commentId === commentId && item.status !== "PROPOSED") ?? [];
  const problem = failure
    ? failure.data?.code === "CONFLICT" || failure.data?.code === "BAD_REQUEST" ? failure.message : commentActionError(failure, "The question could not be updated. Please try again.")
    : null;
  if (!question && !answers.length && !promotions.length && !problem) return null;
  return <div className="mt-2 space-y-1.5">
    {question || answers.length || promotions.length ? <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
      {question ? <QuestionBadge question={question} workspaceId={workspaceId} /> : null}
      {answers.map((item) => <span key={item.commentId} className="inline-flex min-w-0 items-center gap-2">
        <StatusPill tone="neutral"><CircleCheck size={12} aria-hidden="true" /> Marked as the answer</StatusPill>
        <a href={`#comment-${item.commentId}`} onClick={(event) => jumpToComment(event, item.commentId)} className={`${linkClasses} max-w-[16rem] truncate`}>to “{short(item.excerpt, 48)}”</a>
      </span>)}
      {promotions.map((item) => <span key={item.decisionId} className="inline-flex min-w-0 max-w-full items-center gap-2">
        <StatusPill tone="proposal"><GitPullRequestArrow size={12} aria-hidden="true" /> Promoted to a decision</StatusPill>
        <Link href={`/workspace/${workspaceId}/decisions/${item.decisionId}`} className={`${linkClasses} min-w-0 truncate`}>{short(item.question, 80)}</Link>
      </span>)}
    </div> : null}
    {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}
  </div>;
}

// The reply menu's question items. Mark as question: the reply's author or a
// manager (FR-4). Mark as answer: on another reply, for each open question
// the viewer may answer, the question it replies to first (FR-5). Reopen: the
// asker or a manager (FR-7). The server checks each again.
export function QuestionMenuItems({ workspaceId, discussionId, comment, viewer }: { workspaceId: string; discussionId: string; comment: CommentRef; viewer: Viewer }) {
  const { data } = useDiscussionQuestions(workspaceId, discussionId);
  const { mark, answer, reopen } = useQuestionActions(workspaceId, discussionId);
  if (!data) return null;
  const own = data.questions.find((item) => item.commentId === comment.id);
  const canMark = !own && Boolean(viewer.id && (comment.authorId === viewer.id || viewer.canManageOthers));
  const answerable = data.questions.filter((item) => item.canAnswer && item.commentId !== comment.id);
  const parent = answerable.find((item) => item.commentId === comment.parentCommentId);
  const targets = parent ? [parent] : answerable.slice(0, 3);
  const itemClasses = `${menuItemClasses} cursor-pointer`;
  return <>
    {canMark ? <Menu.Item value="question-mark" onSelect={() => mark.mutate({ workspaceId, commentId: comment.id })} unstyled className={itemClasses}>
      <CircleHelp size={15} aria-hidden="true" /> Mark as question
    </Menu.Item> : null}
    {own?.canReopen ? <Menu.Item value="question-reopen" onSelect={() => reopen.mutate({ workspaceId, commentId: comment.id })} unstyled className={itemClasses}>
      <RotateCcw size={15} aria-hidden="true" /> Reopen question
    </Menu.Item> : null}
    {targets.map((item) => <Menu.Item key={item.commentId} value={`question-answer-${item.commentId}`} onSelect={() => answer.mutate({ workspaceId, questionCommentId: item.commentId, answerCommentId: comment.id })} unstyled className={itemClasses}>
      <CircleCheck size={15} aria-hidden="true" />
      <span className="min-w-0 truncate">{parent ? "Mark as answer" : `Mark as answer to “${short(item.excerpt, 36)}”`}</span>
    </Menu.Item>)}
  </>;
}
