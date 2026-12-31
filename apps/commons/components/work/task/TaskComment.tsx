"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Bot, LoaderCircle, Pencil, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { TASK_COMMENT_MAX, type TaskCommentView } from "@repo/validators/task";
import { timeAgo } from "@/components/activity/RecentActivity";
import { Markdown } from "@/components/common/Markdown";
import { MarkdownField } from "@/components/common/MarkdownField";
import { MentionTextarea } from "@/components/common/MentionTextarea";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { trpc } from "@/lib/trpc/api-client";

// One comment in a task's activity, and the field comments are written in
// (work FRD, F4, FR-15): Markdown and @mentions, Ctrl or Cmd+Enter sends,
// Escape cancels an edit. Own comments: Edit ("(edited)") and Delete ("This
// comment was deleted."); managers delete any. A rule's comment shows its
// "Commons automation · <rule>" author with a bot mark. A refused send keeps
// the text and says why.

export const DELETED_COPY = "This comment was deleted.";

const schema = z.object({
  body: z.string().trim().min(1, "Write a comment.").max(TASK_COMMENT_MAX, `Keep comments under ${TASK_COMMENT_MAX.toLocaleString("en")} characters.`),
});
type Values = z.infer<typeof schema>;

const fieldClass = "w-full resize-y rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary placeholder:text-text-muted hover:border-text-muted focus-visible:border-brand-link focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60";
const iconButton = "grid size-8 place-items-center rounded-lg text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50";

// This tab refreshes at once; other tabs and members follow task.comments.
export function useTaskCommentActions(workspaceId: string, taskId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.allSettled([
    utils.taskComment.list.invalidate({ workspaceId, taskId }),
    utils.task.history.invalidate({ workspaceId, taskId }),
  ]);
  const options = { onSettled: refresh };
  return {
    create: trpc.taskComment.create.useMutation(options),
    edit: trpc.taskComment.edit.useMutation(options),
    remove: trpc.taskComment.delete.useMutation(options),
  };
}

export type TaskCommentComposerProps = {
  workspaceId: string;
  // The field's accessible name ("Comment", "Edit comment").
  label: string;
  submitLabel: string;
  initial?: string;
  autoFocus?: boolean;
  onSubmit: (body: string) => Promise<unknown>;
  onCancel?: () => void;
};

export function TaskCommentComposer({ workspaceId, label, submitLabel, initial = "", autoFocus = false, onSubmit, onCancel }: TaskCommentComposerProps) {
  const id = useId();
  const fieldId = `task-comment-${id}`;
  const errorId = `${fieldId}-error`;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { body: initial } });
  const [refused, setRefused] = useState<string | null>(null);
  const body = useWatch({ control: form.control, name: "body" }) ?? "";
  const busy = form.formState.isSubmitting;
  const { setFocus } = form;

  useEffect(() => {
    if (autoFocus) setFocus("body");
  }, [autoFocus, setFocus]);

  const submit = form.handleSubmit(async (values) => {
    setRefused(null);
    try {
      await onSubmit(values.body.trim());
      form.reset({ body: "" });
    } catch (error) {
      setRefused(error instanceof Error && error.message ? error.message : "Could not send this comment. Try again.");
    }
  });

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape" && onCancel && !event.defaultPrevented) {
      event.preventDefault();
      onCancel();
    }
  };

  const problem = form.formState.errors.body?.message ?? refused;
  return <form onSubmit={(event) => void submit(event)} onKeyDown={onKeyDown} noValidate className="min-w-0">
    <label htmlFor={fieldId} className="sr-only">{label}</label>
    <MarkdownField>
      <MentionTextarea
        workspaceId={workspaceId}
        registration={form.register("body")}
        value={body}
        onInsert={(value) => form.setValue("body", value, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })}
        id={fieldId}
        rows={3}
        maxLength={TASK_COMMENT_MAX}
        placeholder="Leave a comment. @ to mention."
        aria-invalid={Boolean(problem)}
        aria-describedby={problem ? errorId : undefined}
        disabled={busy}
        className={`${fieldClass} min-h-20`}
      />
    </MarkdownField>
    {problem ? <p id={errorId} role="alert" className="mt-1.5 text-xs text-danger">{problem}</p> : null}
    <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
      <span className="mr-auto hidden text-xs text-text-muted sm:inline">Ctrl+Enter to send</span>
      {onCancel ? <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button> : null}
      <Button size="sm" variant="primary" type="submit" disabled={busy} icon={busy ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : undefined}>{submitLabel}</Button>
    </div>
  </form>;
}

export function TaskComment({ workspaceId, taskId, comment }: { workspaceId: string; taskId: string; comment: TaskCommentView }) {
  const actions = useTaskCommentActions(workspaceId, taskId);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const created = new Date(comment.createdAt);
  const rule = Boolean(comment.author.ruleId);

  const remove = async () => {
    setProblem(null);
    try {
      await actions.remove.mutateAsync({ workspaceId, commentId: comment.id });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not delete this comment.");
    }
    setConfirming(false);
  };

  return <li id={`comment-${comment.id}`} className="group/comment relative flex min-w-0 gap-3" aria-label={`Comment by ${comment.author.label}`}>
    {rule ? <span aria-hidden="true" className="relative z-[1] mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-surface-active text-brand-link"><Bot size={16} /></span>
      : <UserAvatar name={comment.author.label} photo={comment.author.avatarKey} className="relative z-[1] mt-0.5 size-8 shrink-0" />}
    <div className="min-w-0 flex-1 rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5">
      <div className="flex min-w-0 items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 text-xs">
          <span className="font-semibold text-text-primary">{comment.author.label}</span>
          <time dateTime={created.toISOString()} title={created.toLocaleString("en")} className="text-text-muted">{timeAgo(created)}</time>
          {comment.editedAt && !comment.deleted ? <span className="text-text-muted">(edited)</span> : null}
        </div>
        {!comment.deleted && !editing && !confirming && (comment.viewer.canEdit || comment.viewer.canDelete) ? <div className="-my-1 -mr-1.5 flex shrink-0 items-center gap-0.5 sm:opacity-0 sm:group-hover/comment:opacity-100 sm:group-focus-within/comment:opacity-100">
          {comment.viewer.canEdit ? <button type="button" onClick={() => setEditing(true)} aria-label={`Edit comment by ${comment.author.label}`} title="Edit" className={iconButton}><Pencil size={14} aria-hidden="true" /></button> : null}
          {comment.viewer.canDelete ? <button type="button" onClick={() => setConfirming(true)} aria-label={`Delete comment by ${comment.author.label}`} title="Delete" className={iconButton}><Trash2 size={14} aria-hidden="true" /></button> : null}
        </div> : null}
      </div>
      {comment.deleted ? <p className="mt-0.5 text-sm italic text-text-muted">{DELETED_COPY}</p>
        : editing ? <div className="mt-2">
          <TaskCommentComposer
            workspaceId={workspaceId}
            label="Edit comment"
            submitLabel="Save"
            initial={comment.body}
            autoFocus
            onSubmit={async (body) => { await actions.edit.mutateAsync({ workspaceId, commentId: comment.id, body }); setEditing(false); }}
            onCancel={() => setEditing(false)}
          />
        </div>
          : <div className="mt-1 min-w-0 text-sm leading-6 text-text-primary wrap-anywhere"><Markdown text={comment.body} /></div>}
      {problem ? <p role="alert" className="mt-1 text-xs text-danger">{problem}</p> : null}
      {confirming ? <div role="group" aria-label="Delete this comment?" className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-text-secondary">Delete this comment?</span>
        <Button size="sm" variant="danger" onClick={() => void remove()} disabled={actions.remove.isPending}>Delete</Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep</Button>
      </div> : null}
    </div>
  </li>;
}
