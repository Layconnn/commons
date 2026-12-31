"use client";

import { useId, useState, type FormEvent } from "react";

import { TASK_PREFIX_PATTERN } from "@repo/validators/task";
import { WorkspaceSection } from "@/components/workspace/WorkspaceSettings";
import { Button } from "@/components/ui/Button";
import { taskError, useTaskActions, useTaskPrefix } from "@/hooks/useTask";

// The task prefix in workspace settings (work FRD, FR-2): COM in COM-42.
// Everyone sees it; owners and admins change it. Old prefixes keep working
// as aliases (Cmd-K, search, GitHub), so links and branch names never break.

const field = "min-h-10 w-full rounded-[10px] border border-control-border bg-surface px-3 font-mono text-sm uppercase text-text-primary !outline-none focus-visible:border-focus-ring disabled:opacity-70";
const notice = "rounded-[10px] border-l-2 px-3 py-2 text-sm";

export function PrefixSetting({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const prefix = useTaskPrefix(workspaceId);
  const { setPrefix } = useTaskActions(workspaceId);
  const ids = { input: useId(), hint: useId(), problem: useId() };
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const current = prefix.data?.prefix ?? prefix.data?.proposed ?? "";
  const value = draft ?? current;
  const changed = value.trim().toUpperCase() !== current;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (setPrefix.isPending || !changed) return;
    const next = value.trim().toUpperCase();
    if (!TASK_PREFIX_PATTERN.test(next)) { setProblem("Use 2 to 5 letters or digits, starting with a letter."); return; }
    setProblem(null);
    setSaved(false);
    setPrefix.mutate({ workspaceId, prefix: next }, { onSuccess: () => { setDraft(null); setSaved(true); } });
  };
  const shown = problem ?? taskError(setPrefix.error, "Could not save the prefix. Try again.");
  const aliases = prefix.data?.aliases ?? [];

  return <WorkspaceSection id="task-prefix-title" title="Task keys" intro="Tasks are numbered in order with this prefix, like COM-42. Keys never change number; an old prefix keeps working everywhere.">
    <form onSubmit={submit} noValidate aria-label="Task prefix" className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
      <label htmlFor={ids.input} className="text-sm font-medium text-text-primary">Prefix</label>
      <div className="mt-1.5 flex flex-wrap items-center gap-3">
        <input
          id={ids.input}
          value={value}
          disabled={!canManage || !prefix.data}
          maxLength={5}
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(event) => { setDraft(event.target.value.toUpperCase()); setProblem(null); setSaved(false); }}
          aria-describedby={[ids.hint, shown ? ids.problem : null].filter(Boolean).join(" ")}
          aria-invalid={Boolean(problem)}
          className={`${field} max-w-[9rem]`}
        />
        <span aria-hidden="true" className="font-mono text-sm text-text-muted">{(value.trim() || "COM").toUpperCase()}-42</span>
      </div>
      <p id={ids.hint} className="m-0 mt-1.5 text-xs text-text-muted">
        2 to 5 letters or digits, starting with a letter.{prefix.data && !prefix.data.prefix ? " Set when the first task is created." : ""}
        {aliases.length ? <> Old prefixes still work: <span className="font-mono">{aliases.join(", ")}</span>.</> : null}
      </p>
      {shown ? <p id={ids.problem} role="alert" className={`${notice} mt-3 border-danger bg-surface-subtle text-danger`}>{shown}</p> : null}
      {saved && !shown ? <p role="status" className={`${notice} mt-3 border-success bg-callout text-text-primary`}>Saved. New keys use {current}; old ones still open.</p> : null}
      {canManage
        ? <div className="mt-4 flex justify-end border-t border-border-subtle pt-4"><Button type="submit" variant="primary" disabled={setPrefix.isPending || !changed}>{setPrefix.isPending ? "Saving..." : "Save prefix"}</Button></div>
        : <p className="m-0 mt-4 border-t border-border-subtle pt-4 text-[0.8125rem] text-text-muted">Only admins and the owner can change the prefix.</p>}
    </form>
  </WorkspaceSection>;
}
