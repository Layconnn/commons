"use client";

import { Check, Copy, Pencil } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { TASK_TITLE_MAX, type TaskDetail } from "@repo/validators/task";
import { Button } from "@/components/ui/Button";
import { STATUS_LABELS } from "@/lib/work/labels";
import { SAVE_LABELS, useTaskEdit } from "./useTaskEdit";

// A task's header (work FRD, F3.1, FR-14): breadcrumbs (Tasks › project),
// the key with Copy key, and the title, edited in place with a visible save
// state. Enter saves, Escape cancels; a teammate's rename arrives live while
// the title is not being edited, and never replaces a draft.

const iconButton = "grid size-8 shrink-0 place-items-center rounded-lg text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring";
const fieldClass = "w-full rounded-[10px] border border-control-border bg-surface px-3 py-1.5 font-serif text-[1.75rem] leading-tight tracking-[-0.01em] text-text-primary placeholder:text-text-muted hover:border-text-muted focus-visible:border-brand-link focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60 sm:text-[2rem]";

// "Copied" for a moment after a copy, announced politely.
export function useCopied(): [boolean, (text: string) => Promise<void>] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopied(false);
    }
  };
  return [copied, copy];
}

function CopyKey({ taskKey }: { taskKey: string }) {
  const [copied, copy] = useCopied();
  return <>
    <button type="button" onClick={() => void copy(taskKey)} aria-label={`Copy key ${taskKey}`} title="Copy key" className="inline-grid size-6 place-items-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
      {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
    </button>
    <span className="sr-only" role="status">{copied ? `Copied ${taskKey}` : ""}</span>
  </>;
}

function TaskTitle({ workspaceId, task }: { workspaceId: string; task: TaskDetail }) {
  const edit = useTaskEdit(workspaceId, task);
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== null;

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const start = () => {
    edit.reset();
    setDraft(task.title);
  };
  const cancel = () => {
    setDraft(null);
    edit.reset();
  };
  const commit = async () => {
    if (draft === null) return;
    const title = draft.trim();
    if (!title) return;
    if (title === task.title) return cancel();
    if (await edit.save({ title })) setDraft(null);
  };

  const status = SAVE_LABELS[edit.state];
  return <div className="min-w-0 flex-[1_1_24rem]">
    {editing ? <form onSubmit={(event) => { event.preventDefault(); void commit(); }} className="flex min-w-0 flex-col gap-2">
      <label htmlFor="task-title-input" className="sr-only">Task title</label>
      <input
        ref={input}
        id="task-title-input"
        value={draft}
        maxLength={TASK_TITLE_MAX}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); cancel(); } }}
        aria-invalid={!draft.trim() || edit.state === "error"}
        aria-describedby="task-title-help"
        disabled={edit.saving}
        className={fieldClass}
      />
      <div id="task-title-help" className="flex flex-wrap items-center gap-2 text-xs">
        <Button size="sm" variant="primary" type="submit" disabled={edit.saving || !draft.trim()}>Save</Button>
        <Button size="sm" variant="ghost" onClick={cancel} disabled={edit.saving}>Cancel</Button>
        {!draft.trim() ? <span className="text-danger">Give the task a title.</span> : <span className="text-text-muted">Enter to save · Esc to cancel</span>}
      </div>
    </form> : <div className="group/title flex min-w-0 items-start gap-1.5">
      <h1 id="task-title" className="type-canopy-title min-w-0 text-[2rem] wrap-anywhere sm:text-[2.35rem]">{task.title}</h1>
      <button type="button" onClick={start} aria-label="Edit title" title="Edit title" className={`${iconButton} mt-2 sm:opacity-0 sm:group-hover/title:opacity-100 sm:focus-visible:opacity-100`}>
        <Pencil size={15} aria-hidden="true" />
      </button>
    </div>}
    <p role="status" aria-live="polite" className={`mt-1 min-h-4 text-xs ${edit.state === "error" ? "text-danger" : "text-text-muted"}`}>
      {edit.state === "error" ? `${status}: ${edit.error}` : status}
    </p>
  </div>;
}

export function TaskHeader({ workspaceId, task, actions }: { workspaceId: string; task: TaskDetail; actions: ReactNode }) {
  return <header className="canopy-rise border-b border-border-subtle pb-4">
    <nav aria-label="Breadcrumb" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
      <Link href={`/workspace/${workspaceId}/tasks`} className="text-brand-link underline-offset-4 hover:underline">Tasks</Link>
      {task.project ? <><span aria-hidden="true">›</span><Link href={`/workspace/${workspaceId}/projects/${task.project.id}`} className="min-w-0 truncate text-brand-link underline-offset-4 hover:underline">{task.project.name}</Link></> : null}
      <span aria-hidden="true">›</span>
      <span className="inline-flex items-center gap-1">
        <span aria-current="page" className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-secondary">{task.key}</span>
        <CopyKey taskKey={task.key} />
      </span>
      <span aria-hidden="true">·</span>
      <span>{STATUS_LABELS[task.status]}</span>
    </nav>
    <div className="mt-2 flex min-w-0 flex-wrap items-start justify-between gap-3">
      <TaskTitle key={task.id} workspaceId={workspaceId} task={task} />
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  </header>;
}
