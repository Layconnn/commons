"use client";

import { useState } from "react";

import type { TaskCommentView, TaskHistoryItem } from "@repo/validators/task";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { trpc } from "@/lib/trpc/api-client";
import { TaskComment, TaskCommentComposer, useTaskCommentActions } from "./TaskComment";
import { TaskHistoryLine } from "./TaskHistoryLine";

// A task's activity (work FRD, F3.4, F4, FR-15, FR-16): comments and history
// in time order, "Comments only", and the comment box at the bottom.
//
// Live: task.comments refetches the comments and history, task.changed the
// history (lib/live/rules.ts), so a teammate's comment or change appears
// here without a reload while a draft in the box stays as it is. A rule's
// comment is one entry: its "commented" history line is not repeated.

export type TaskActivityProps = { workspaceId: string; taskId: string };

export type ActivityEntry =
  | { type: "comment"; id: string; at: number; comment: TaskCommentView }
  | { type: "history"; id: string; at: number; item: TaskHistoryItem };

// Oldest first; on the same instant, history before the comment it explains.
export function mergeActivity(comments: TaskCommentView[], history: TaskHistoryItem[], commentsOnly = false): ActivityEntry[] {
  const entries: ActivityEntry[] = comments.map((comment) => ({ type: "comment", id: `c-${comment.id}`, at: new Date(comment.createdAt).getTime(), comment }));
  if (!commentsOnly) {
    for (const item of history) {
      if (item.field === "comment") continue;
      entries.push({ type: "history", id: `h-${item.id}`, at: new Date(item.at).getTime(), item });
    }
  }
  return entries.sort((a, b) => a.at - b.at || (a.type === b.type ? a.id.localeCompare(b.id) : a.type === "history" ? -1 : 1));
}

export function TaskActivity({ workspaceId, taskId }: TaskActivityProps) {
  const [commentsOnly, setCommentsOnly] = useState(false);
  const input = { workspaceId, taskId };
  const comments = trpc.taskComment.list.useQuery(input, { retry: false, staleTime: 15_000 });
  const history = trpc.task.history.useInfiniteQuery(input, { retry: false, staleTime: 15_000, getNextPageParam: (page) => page.nextCursor ?? undefined });
  const actions = useTaskCommentActions(workspaceId, taskId);

  const historyItems = history.data?.pages.flatMap((page) => page.items) ?? [];
  const entries = mergeActivity(comments.data ?? [], historyItems, commentsOnly);
  const loading = comments.isPending || (!commentsOnly && history.isPending);
  const count = comments.data?.filter((comment) => !comment.deleted).length ?? 0;

  return <section aria-labelledby="task-activity-heading" className="min-w-0">
    <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-3">
      <h2 id="task-activity-heading" className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">
        Activity{count ? <span className="ml-2 normal-case tracking-normal text-text-secondary">{count} {count === 1 ? "comment" : "comments"}</span> : null}
      </h2>
      <button
        type="button"
        role="switch"
        aria-checked={commentsOnly}
        onClick={() => setCommentsOnly((value) => !value)}
        className="inline-flex min-h-8 items-center gap-2 rounded-lg px-2 text-xs font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <span aria-hidden="true" className={`relative inline-block h-4 w-7 rounded-full transition-colors duration-150 ${commentsOnly ? "bg-brand-action" : "bg-surface-active"}`}>
          <span className={`absolute top-0.5 size-3 rounded-full bg-surface shadow-sm transition-transform duration-150 ${commentsOnly ? "translate-x-3.5" : "translate-x-0.5"}`} />
        </span>
        Comments only
      </button>
    </div>

    {!commentsOnly && history.hasNextPage ? <div className="mb-3">
      <Button size="sm" variant="ghost" onClick={() => void history.fetchNextPage()} disabled={history.isFetchingNextPage}>
        {history.isFetchingNextPage ? "Loading earlier history…" : "Show earlier history"}
      </Button>
    </div> : null}

    {comments.error ? <ErrorState title="Could not load comments" description="Please try again in a moment." onRetry={() => void comments.refetch()} retrying={comments.isFetching} />
      : loading ? <LoadingState label="Loading activity…" />
        : entries.length ? <ol aria-label={commentsOnly ? "Comments" : "Comments and history"} className="relative flex min-w-0 flex-col gap-3 before:absolute before:bottom-2 before:left-4 before:top-2 before:w-px before:bg-border-subtle">
          {entries.map((entry) => entry.type === "comment"
            ? <TaskComment key={entry.id} workspaceId={workspaceId} taskId={taskId} comment={entry.comment} />
            : <TaskHistoryLine key={entry.id} item={entry.item} />)}
        </ol>
          : <p className="text-sm text-text-muted">{commentsOnly ? "No comments yet. Start the conversation below." : "Nothing here yet."}</p>}
    {!commentsOnly && history.error ? <p className="mt-3 text-xs text-text-muted">History couldn&apos;t load right now. Comments still work.</p> : null}

    <div className="mt-6">
      <TaskCommentComposer
        workspaceId={workspaceId}
        label="Comment"
        submitLabel="Comment"
        onSubmit={(body) => actions.create.mutateAsync({ workspaceId, taskId, body })}
      />
    </div>
  </section>;
}
