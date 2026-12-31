"use client";

import { Pencil } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { useForm, useWatch } from "react-hook-form";

import { TASK_DESCRIPTION_MAX, type TaskDetail } from "@repo/validators/task";
import { Markdown } from "@/components/common/Markdown";
import { MarkdownField } from "@/components/common/MarkdownField";
import { MentionTextarea } from "@/components/common/MentionTextarea";
import { Button } from "@/components/ui/Button";
import { SAVE_LABELS, useTaskEdit } from "./useTaskEdit";

// A task's description (work FRD, F3.1, FR-3, FR-12, FR-14): Markdown with
// @mentions, edited in place with Write and Preview and a visible save state.
// Ctrl or Cmd+Enter saves, Escape cancels. Members newly mentioned get one
// TASK_MENTION (the task service plans it). While someone edits, a
// teammate's change arrives live in the task but never replaces the draft;
// saving then is refused (expectedUpdatedAt) and the draft is kept.

const fieldClass = "min-h-48 w-full resize-y rounded-[10px] border border-control-border bg-surface px-3.5 py-3 text-sm leading-6 text-text-primary placeholder:text-text-muted hover:border-text-muted focus-visible:border-brand-link focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60";

type Values = { description: string };

function Editor({ workspaceId, task, onDone }: { workspaceId: string; task: TaskDetail; onDone: (saved: boolean) => void }) {
  const edit = useTaskEdit(workspaceId, task);
  const form = useForm<Values>({ defaultValues: { description: task.description } });
  const value = useWatch({ control: form.control, name: "description" }) ?? "";
  const tooLong = value.length > TASK_DESCRIPTION_MAX;
  const { setFocus } = form;

  useEffect(() => {
    setFocus("description");
  }, [setFocus]);

  const submit = form.handleSubmit(async ({ description }) => {
    if (tooLong) return;
    if (description === task.description) return onDone(false);
    if (await edit.save({ description })) onDone(true);
  });

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      onDone(false);
    }
  };

  const problem = tooLong ? `Keep the description under ${TASK_DESCRIPTION_MAX.toLocaleString("en")} characters.` : edit.state === "error" ? edit.error : null;
  return <form onSubmit={(event) => void submit(event)} onKeyDown={onKeyDown} noValidate className="min-w-0">
    <label htmlFor="task-description-input" className="sr-only">Description</label>
    <MarkdownField>
      <MentionTextarea
        workspaceId={workspaceId}
        registration={form.register("description")}
        value={value}
        onInsert={(next) => form.setValue("description", next, { shouldDirty: true })}
        id="task-description-input"
        rows={8}
        placeholder="Add more detail. Markdown and @mentions work."
        aria-invalid={Boolean(problem)}
        aria-describedby={problem ? "task-description-error" : undefined}
        disabled={edit.saving}
        className={fieldClass}
      />
    </MarkdownField>
    {problem ? <p id="task-description-error" role="alert" className="mt-1.5 text-xs text-danger">{problem}</p> : null}
    <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
      <span className="mr-auto text-xs text-text-muted">Ctrl+Enter to save · Esc to cancel</span>
      <Button size="sm" variant="ghost" onClick={() => onDone(false)} disabled={edit.saving}>Cancel</Button>
      <Button size="sm" variant="primary" type="submit" disabled={edit.saving || tooLong}>{edit.saving ? SAVE_LABELS.saving : "Save"}</Button>
    </div>
  </form>;
}

export function TaskDescription({ workspaceId, task }: { workspaceId: string; task: TaskDetail }) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2_500);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const text = task.description.trim();
  return <section aria-labelledby="task-description-heading" className="min-w-0">
    <div className="mb-2 flex min-w-0 items-center justify-between gap-3">
      <h2 id="task-description-heading" className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Description</h2>
      <div className="flex items-center gap-2">
        <span role="status" aria-live="polite" className="text-xs text-text-muted">{saved ? SAVE_LABELS.saved : ""}</span>
        {!editing && text ? <Button size="sm" variant="ghost" onClick={() => setEditing(true)} icon={<Pencil size={13} aria-hidden="true" />} aria-label="Edit description">Edit</Button> : null}
      </div>
    </div>
    {editing ? <Editor key={task.id} workspaceId={workspaceId} task={task} onDone={(done) => { setEditing(false); setSaved(done); }} />
      : text ? <div className="min-w-0 text-[0.9375rem] leading-7 text-text-primary wrap-anywhere"><Markdown text={task.description} /></div>
        : <button type="button" onClick={() => setEditing(true)} className="block w-full rounded-[10px] border border-dashed border-border px-4 py-5 text-left text-sm text-text-muted hover:border-text-muted hover:text-text-secondary focus-visible:outline-2 focus-visible:outline-focus-ring">
          Add a description…
        </button>}
  </section>;
}
