"use client";

import { CheckCircle2, CornerDownRight, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";

import type { CommentThreadView, PageCommentView } from "@repo/validators/page-comment";
import { timeAgo } from "@/components/activity/RecentActivity";
import { Markdown } from "@/components/common/Markdown";
import { GuestLabel } from "@/components/common/GuestLabel";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { CommentComposer } from "./CommentComposer";
import { usePageCommentActions } from "./useComments";

// One thread in the comments panel (knowledge FRD, F9, FR-34 to FR-37): the
// quote it is anchored to, its comments with "(edited)" and "This comment was
// deleted.", a reply field, and Resolve or Reopen. Selecting the quote shows
// the text in the page.

export const DELETED_COPY = "This comment was deleted.";

export type ThreadPlace = "attached" | "detached" | "unknown";

const iconButton = "grid size-9 pointer-coarse:size-11 place-items-center rounded-lg text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50";

function Comment({ comment, workspaceId, pageId }: { comment: PageCommentView; workspaceId: string; pageId: string }) {
  const actions = usePageCommentActions(pageId);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const deleted = Boolean(comment.deletedAt);
  const created = new Date(comment.createdAt);

  const remove = async () => {
    setProblem(null);
    try {
      await actions.remove.mutateAsync({ commentId: comment.id });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not delete this comment.");
      setConfirming(false);
    }
  };

  return <li className="group/comment flex min-w-0 gap-2.5" aria-label={`Comment by ${comment.author.label}`}>
    <UserAvatar name={comment.author.label} className="mt-0.5 size-7 shrink-0" />
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs">
        <span className="font-semibold text-text-primary">{comment.author.label}</span>
        {/* H7 slots (author): enterprise rows fill their own component's body. */}
        <GuestLabel member={comment.author} />
        {/* /H7 slots */}
        <time dateTime={created.toISOString()} title={created.toLocaleString("en")} className="text-text-muted">{timeAgo(created)}</time>
        {comment.editedAt && !deleted ? <span className="text-text-muted">(edited)</span> : null}
      </div>
      {deleted ? <p className="mt-0.5 text-sm italic text-text-muted">{DELETED_COPY}</p>
        : editing ? <div className="mt-1.5">
          <CommentComposer
            workspaceId={workspaceId}
            label="Edit comment"
            submitLabel="Save"
            initial={comment.body}
            autoFocus
            onSubmit={async (body) => { await actions.edit.mutateAsync({ commentId: comment.id, body }); setEditing(false); }}
            onCancel={() => setEditing(false)}
          />
        </div>
          : <div className="mt-0.5 min-w-0 text-sm leading-6 text-text-primary wrap-anywhere"><Markdown text={comment.body} /></div>}
      {problem ? <p role="alert" className="mt-1 text-xs text-danger">{problem}</p> : null}
      {confirming ? <div role="group" aria-label="Delete this comment?" className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-text-secondary">Delete this comment?</span>
        <Button size="sm" variant="danger" onClick={() => void remove()} disabled={actions.remove.isPending}>Delete</Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep</Button>
      </div> : null}
    </div>
    {!deleted && !editing && !confirming && (comment.can.edit || comment.can.delete) ? <div className="flex shrink-0 items-start gap-0.5 opacity-100 sm:opacity-0 sm:group-hover/comment:opacity-100 sm:group-focus-within/comment:opacity-100">
      {comment.can.edit ? <button type="button" onClick={() => setEditing(true)} aria-label={`Edit comment by ${comment.author.label}`} className={iconButton}><Pencil size={14} aria-hidden="true" /></button> : null}
      {comment.can.delete ? <button type="button" onClick={() => setConfirming(true)} aria-label={`Delete comment by ${comment.author.label}`} className={iconButton}><Trash2 size={14} aria-hidden="true" /></button> : null}
    </div> : null}
  </li>;
}

export function CommentThread({ thread, workspaceId, place, active, onShow }: {
  thread: CommentThreadView;
  workspaceId: string;
  place: ThreadPlace;
  active: boolean;
  // Shows the thread's text in the page (attached threads with an editor).
  onShow?: () => void;
}) {
  const actions = usePageCommentActions(thread.pageId);
  const [problem, setProblem] = useState<string | null>(null);
  const resolved = Boolean(thread.resolvedAt);
  const quote = thread.quote || "Comment on a block";
  const toggle = async () => {
    setProblem(null);
    try {
      if (resolved) await actions.reopen.mutateAsync({ threadId: thread.id });
      else await actions.resolve.mutateAsync({ threadId: thread.id });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not update this thread.");
    }
  };
  const busy = actions.resolve.isPending || actions.reopen.isPending;

  return <article
    id={`thread-${thread.id}`}
    aria-label={`Thread on “${quote.length > 60 ? `${quote.slice(0, 59)}…` : quote}”`}
    aria-current={active ? "true" : undefined}
    className={`min-w-0 border-t bg-surface py-4 transition-colors duration-150 ${active ? "border-l-[3px] border-l-attention border-t-border pl-3" : "border-border"}`}
  >
    <div className="flex min-w-0 items-start gap-2">
      {onShow && place === "attached" ? <button type="button" onClick={onShow} className="min-w-0 flex-1 rounded-md border-l-2 border-attention bg-attention-soft px-2 py-1 text-left text-xs leading-5 text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
        <span className="sr-only">Show in page: </span><span className="line-clamp-3 whitespace-pre-line wrap-anywhere">{quote}</span>
      </button> : <p className={`min-w-0 flex-1 rounded-md border-l-2 px-2 py-1 text-xs leading-5 text-text-secondary ${place === "detached" ? "border-border bg-surface-subtle" : "border-attention bg-attention-soft"}`}>
        <span className="line-clamp-3 whitespace-pre-line wrap-anywhere">{quote}</span>
      </p>}
      {thread.can.resolve ? <button type="button" onClick={() => void toggle()} disabled={busy} aria-label={resolved ? `Reopen thread on “${quote}”` : `Resolve thread on “${quote}”`} title={resolved ? "Reopen" : "Resolve"} className={iconButton}>
        {resolved ? <RotateCcw size={15} aria-hidden="true" /> : <CheckCircle2 size={15} aria-hidden="true" />}
      </button> : null}
    </div>
    {resolved ? <p className="mt-2 text-xs text-text-muted">Resolved{thread.resolvedByLabel ? ` by ${thread.resolvedByLabel}` : ""}{thread.resolvedAt ? ` · ${timeAgo(thread.resolvedAt)}` : ""}</p> : null}
    {problem ? <p role="alert" className="mt-2 text-xs text-danger">{problem}</p> : null}
    <ol className="mt-3 flex min-w-0 flex-col gap-3">
      {thread.comments.map((comment) => <Comment key={comment.id} comment={comment} workspaceId={workspaceId} pageId={thread.pageId} />)}
    </ol>
    {thread.can.reply ? <div className="mt-3 flex min-w-0 items-start gap-2">
      <CornerDownRight size={14} aria-hidden="true" className="mt-3 shrink-0 text-text-muted" />
      <div className="min-w-0 flex-1">
        <CommentComposer
          workspaceId={workspaceId}
          label={`Reply to thread on “${quote}”`}
          submitLabel="Reply"
          placeholder="Reply…"
          compact
          onSubmit={(body) => actions.reply.mutateAsync({ threadId: thread.id, body })}
        />
      </div>
    </div> : null}
  </article>;
}
