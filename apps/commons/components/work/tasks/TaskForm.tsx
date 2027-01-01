"use client";

import { CheckCircle2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";

import { TASK_TITLE_MAX, TASK_DESCRIPTION_MAX, type CreateTaskResult, type TaskEstimate, type TaskPriorityValue, type TaskStatusValue } from "@repo/validators/task";
import { MarkdownField } from "@/components/common/MarkdownField";
import { MentionTextarea } from "@/components/common/MentionTextarea";
import { Modal } from "@/components/common/Modal";
import { TeamSelect } from "@/components/teams/TeamSelect";
import { Button } from "@/components/ui/Button";
import { taskError, useTaskActions } from "@/hooks/useTask";

import { AssigneeMenu } from "./AssigneeMenu";
import { DecisionPicker } from "./DecisionPicker";
import { DueDateMenu } from "./DueDateMenu";
import { EstimateMenu } from "./EstimateMenu";
import { PriorityMenu } from "./PriorityMenu";
import { StatusMenu } from "./StatusMenu";

// The task form (work FRD, F1, FR-1, FR-17, FR-34): a dialog on wider screens
// and a sheet on phones. "Which decision does this serve?" comes first;
// context fills what it can (a project, its only decision, a cycle, a
// status column, a message or comment as the source). Create (or Ctrl/Cmd+
// Enter) shows "COM-42 created" with Open; with "Create more" checked the
// form stays open for the next one, keeping the chips.
export type TaskFormDefaults = {
  title?: string;
  description?: string;
  status?: TaskStatusValue;
  priority?: TaskPriorityValue;
  assigneeId?: string | null;
  dueOn?: string | null;
  decisionId?: string | null;
  projectId?: string | null;
  cycleId?: string | null;
  source?: { kind: "MESSAGE" | "COMMENT"; id: string };
};

export type TaskFormProps = {
  workspaceId: string;
  open: boolean;
  onClose: () => void;
  defaults?: TaskFormDefaults;
  onCreated?: (task: CreateTaskResult) => void;
};

type Draft = { title: string; description: string };
type Chips = { status: TaskStatusValue; priority: TaskPriorityValue; assigneeId: string | null; dueOn: string | null; estimate: TaskEstimate | null; decisionId: string | null; teamId: string | null };

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const TOAST_MS = 8_000;

const chipsFrom = (defaults: TaskFormDefaults = {}): Chips => ({
  status: defaults.status ?? "TODO",
  priority: defaults.priority ?? "NONE",
  assigneeId: defaults.assigneeId ?? null,
  dueOn: defaults.dueOn ?? null,
  estimate: null,
  decisionId: defaults.decisionId ?? null,
  teamId: null,
});

// "COM-42 created" with Open: a polite notice that stays a few seconds.
function CreatedNotice({ workspaceId, task, onDismiss }: { workspaceId: string; task: CreateTaskResult; onDismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, TOAST_MS);
    return () => clearTimeout(timer);
  }, [onDismiss]);
  return <div role="status" className="fixed inset-x-4 bottom-4 z-[60] mx-auto flex max-w-md items-center gap-3 rounded-xl border border-border-subtle bg-surface px-4 py-3 text-sm text-text-primary shadow-card sm:inset-x-auto sm:right-6 sm:mx-0">
    <CheckCircle2 size={17} aria-hidden="true" className="shrink-0 text-success" />
    <p className="m-0 min-w-0 flex-1"><span className="font-mono text-[0.8125rem] font-semibold">{task.key}</span> created</p>
    <Link href={`/workspace/${workspaceId}/tasks/${task.key}`} className="font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">Open</Link>
    <button type="button" onClick={onDismiss} aria-label="Dismiss" className="grid size-7 place-items-center rounded-md text-text-secondary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"><X size={14} aria-hidden="true" /></button>
  </div>;
}

function TaskFormDialog({ workspaceId, onClose, defaults, onCreated, onNotice }: Omit<TaskFormProps, "open"> & { onNotice: (task: CreateTaskResult) => void }) {
  const ids = { title: useId(), description: useId(), problem: useId(), more: useId() };
  const { create } = useTaskActions(workspaceId);
  const form = useForm<Draft>({ defaultValues: { title: defaults?.title ?? "", description: defaults?.description ?? "" } });
  const [chips, setChips] = useState<Chips>(() => chipsFrom(defaults));
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [created, setCreated] = useState<CreateTaskResult | null>(null);
  const keyRef = useRef(newKey());
  const description = form.watch("description");
  const set = <K extends keyof Chips>(key: K) => (value: Chips[K]) => setChips((current) => ({ ...current, [key]: value }));

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (create.isPending) return;
    const title = form.getValues("title").trim();
    if (!title) { setProblem("Give the task a title."); document.getElementById(ids.title)?.focus(); return; }
    if (title.length > TASK_TITLE_MAX) { setProblem(`Keep the title under ${TASK_TITLE_MAX} characters.`); return; }
    setProblem(null);
    create.mutate({
      workspaceId, title, description: form.getValues("description"), status: chips.status, priority: chips.priority,
      assigneeId: chips.assigneeId, dueOn: chips.dueOn, estimate: chips.estimate, decisionId: chips.decisionId,
      projectId: defaults?.projectId ?? null, cycleId: defaults?.cycleId ?? null,
      ...(chips.teamId ? { teamId: chips.teamId } : {}),
      ...(defaults?.source ? { source: defaults.source } : {}),
      idempotencyKey: keyRef.current,
    }, {
      onSuccess: (task) => {
        keyRef.current = newKey();
        onCreated?.(task);
        if (more) {
          setCreated(task);
          form.reset({ title: "", description: "" });
          requestAnimationFrame(() => document.getElementById(ids.title)?.focus());
        } else {
          onNotice(task);
          onClose();
        }
      },
    });
  };

  const error = problem ?? taskError(create.error, "Could not create the task. Please try again.");

  return <Modal title="New task" onClose={onClose} busy={create.isPending} size="wide" initialFocus="[data-task-title]">
    <form
      onSubmit={submit}
      noValidate
      aria-label="New task"
      onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); } }}
      className="space-y-4"
    >
      <div>
        <p className="m-0 mb-1.5 text-sm font-medium text-text-primary">Which decision does this serve?</p>
        <DecisionPicker workspaceId={workspaceId} value={chips.decisionId} onChange={set("decisionId")} />
      </div>
      <div>
        <label htmlFor={ids.title} className="text-sm font-medium text-text-primary">Title</label>
        <input
          id={ids.title}
          data-task-title=""
          {...form.register("title", { onChange: () => setProblem(null) })}
          maxLength={TASK_TITLE_MAX}
          autoComplete="off"
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? ids.problem : undefined}
          placeholder="What needs doing?"
          className="mt-1.5 min-h-11 w-full rounded-[10px] border border-control-border bg-surface px-3 text-[0.9375rem] text-text-primary placeholder:text-text-muted !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25"
        />
      </div>
      <div>
        <label htmlFor={ids.description} className="text-sm font-medium text-text-primary">Description <span className="font-normal text-text-muted">(optional)</span></label>
        <div className="mt-1.5">
          <MarkdownField>
            <MentionTextarea
              id={ids.description}
              workspaceId={workspaceId}
              registration={form.register("description")}
              value={description}
              onInsert={(value) => form.setValue("description", value, { shouldDirty: true })}
              rows={4}
              maxLength={TASK_DESCRIPTION_MAX}
              placeholder="Add details, @ to mention someone"
              className="w-full rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary placeholder:text-text-muted !outline-none focus-visible:border-focus-ring"
            />
          </MarkdownField>
        </div>
      </div>
      <div role="group" aria-label="Task details" className="flex flex-wrap gap-2">
        <StatusMenu status={chips.status} onChange={set("status")} />
        <PriorityMenu priority={chips.priority} onChange={set("priority")} />
        <AssigneeMenu workspaceId={workspaceId} assigneeId={chips.assigneeId} onChange={set("assigneeId")} />
        <DueDateMenu dueOn={chips.dueOn} onChange={set("dueOn")} open />
        <EstimateMenu estimate={chips.estimate} onChange={set("estimate")} />
        {/* H7 slots (task form): enterprise rows fill their own component's body. */}
        <TeamSelect variant="chip" workspaceId={workspaceId} value={chips.teamId} onChange={set("teamId")} />
        {/* /H7 slots */}
      </div>
      {error ? <p id={ids.problem} role="alert" className="m-0 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      {created ? <p role="status" className="m-0 text-sm text-text-secondary">
        <span className="font-mono font-semibold text-text-primary">{created.key}</span> created. <Link href={`/workspace/${workspaceId}/tasks/${created.key}`} className="font-medium text-brand-link underline-offset-4 hover:underline">Open</Link>
      </p> : null}
      <div className="flex flex-col-reverse gap-3 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between">
        <label htmlFor={ids.more} className="inline-flex min-h-6 items-center gap-2 text-sm text-text-secondary">
          <input id={ids.more} type="checkbox" checked={more} onChange={(event) => setMore(event.target.checked)} className="size-4 accent-[var(--color-brand-link)]" />
          Create more
        </label>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="ghost" onClick={onClose} disabled={create.isPending}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={create.isPending}>{create.isPending ? "Creating…" : "Create task"}</Button>
        </div>
      </div>
    </form>
  </Modal>;
}

export function TaskForm({ workspaceId, open, onClose, defaults, onCreated }: TaskFormProps) {
  const [notice, setNotice] = useState<CreateTaskResult | null>(null);
  return <>
    {open ? <TaskFormDialog workspaceId={workspaceId} onClose={onClose} defaults={defaults} onCreated={onCreated} onNotice={setNotice} /> : null}
    {notice ? <CreatedNotice key={notice.id} workspaceId={workspaceId} task={notice} onDismiss={() => setNotice(null)} /> : null}
  </>;
}

// Whether a key press belongs to something the person is typing in.
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || Boolean(target.closest("[contenteditable=true], [role=combobox], [role=listbox]"));
}

// The C shortcut on the Tasks page, a project, a cycle or a decision record
// (F1.1): opens the form unless the person is typing or a dialog is open.
export function useCreateTaskShortcut(onOpen: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "c" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat || event.defaultPrevented) return;
      if (isTypingTarget(event.target) || document.querySelector("[role=dialog][aria-modal=true]")) return;
      event.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpen, enabled]);
}
