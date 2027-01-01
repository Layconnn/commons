"use client";

import { Menu } from "@chakra-ui/react";
import { ListPlus, LoaderCircle, UserRound } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";

import { TASK_TITLE_MAX, type FollowUpCandidate } from "@repo/validators/task";
import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { menuItemClasses } from "@/components/ui/overlay";
import { useDecisionDetail } from "@/hooks/useDecision";
import { trpc } from "@/lib/trpc/api-client";

import { deliveryError, useDeliveryActions, useFollowUpCandidates } from "./useDelivery";

// "Create tasks from follow-ups" (work FRD, F5.1, F5.2; FR-18, FR-19): one
// draft per follow-up line not yet turned into a task, each with an include
// box, an editable title, an assignee (none by default; "Assign all to the
// owner") and a due date, plus a shared project and cycle when those exist.
// "Create N tasks" creates them in one go; pressing it twice creates each
// once (one idempotency key per line on the server, and one per dialog).

type Draft = { line: string; include: boolean; title: string; assigneeId: string; dueOn: string };

const fieldClasses = "w-full min-w-0 rounded-sm border border-control-border bg-surface px-2.5 py-1.5 text-sm text-text-primary placeholder:text-text-muted disabled:opacity-60";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function draftsFrom(candidates: readonly FollowUpCandidate[]): Draft[] {
  return candidates.map((candidate) => ({ line: candidate.line, include: true, title: candidate.line.slice(0, TASK_TITLE_MAX), assigneeId: "", dueOn: "" }));
}

function useMemberOptions(workspaceId: string) {
  const members = trpc.workspace.listMembers.useQuery({ workspaceId, take: 100 }, { enabled: Boolean(workspaceId), retry: false });
  return useMemo(() => (members.data?.items ?? [])
    .map((member) => ({ id: member.user.id, label: member.user.name?.trim() || member.user.username }))
    .sort((a, b) => a.label.localeCompare(b.label)), [members.data]);
}

export type FollowUpsDialogProps = { workspaceId: string; decisionId: string; onClose: () => void; onCreated?: (count: number) => void };

export function FollowUpsDialog({ workspaceId, decisionId, onClose, onCreated }: FollowUpsDialogProps) {
  const candidates = useFollowUpCandidates(workspaceId, decisionId);
  const decision = useDecisionDetail(workspaceId, decisionId);
  const members = useMemberOptions(workspaceId);
  const projects = trpc.project.list.useQuery({ workspaceId }, { retry: false });
  const cycles = trpc.cycle.list.useQuery({ workspaceId }, { retry: false });
  const { createFromFollowUps: create } = useDeliveryActions();
  // The member's edits; until the first one, the drafts are the candidates as listed.
  const [edited, setDrafts] = useState<Draft[] | null>(null);
  const drafts = edited ?? (candidates.data ? draftsFrom(candidates.data) : null);
  const [projectId, setProjectId] = useState("");
  const [cycleId, setCycleId] = useState("");
  const [attempted, setAttempted] = useState(false);
  // One key per dialog, made on the first press: a double press or a retry
  // after a lost answer is one request.
  const idempotencyKey = useRef<string | null>(null);
  const baseId = useId();

  const ownerId = decision.data?.ownerId ?? null;
  const ownerIsMember = Boolean(ownerId && members.some((member) => member.id === ownerId));
  const chosen = (drafts ?? []).filter((draft) => draft.include);
  const untitled = chosen.some((draft) => !draft.title.trim());
  const busy = create.isPending;
  const update = (index: number, patch: Partial<Draft>) => setDrafts(drafts?.map((draft, at) => (at === index ? { ...draft, ...patch } : draft)) ?? null);
  const cycleOptions = cycles.data?.enabled ? [...(cycles.data.current ? [cycles.data.current] : []), ...cycles.data.upcoming] : [];

  const submit = () => {
    setAttempted(true);
    if (!chosen.length || untitled || busy) return;
    idempotencyKey.current ??= `fu-${crypto.randomUUID()}`;
    create.mutate({
      workspaceId,
      decisionId,
      drafts: chosen.map((draft) => ({ line: draft.line, title: draft.title.trim(), assigneeId: draft.assigneeId || null, dueOn: draft.dueOn || null })),
      projectId: projectId || null,
      cycleId: cycleId || null,
      idempotencyKey: idempotencyKey.current,
    }, {
      onSuccess: (tasks) => {
        onCreated?.(tasks.length);
        onClose();
      },
    });
  };
  const error = deliveryError(create.error, "The tasks could not be created. Please try again.");

  return <DialogLayer><Modal title="Create tasks from follow-ups" description="Each line you keep becomes a task serving this decision." onClose={onClose} busy={busy} size="wide">
    {candidates.isLoading ? <p role="status" className="py-6 text-sm text-text-muted">Loading follow-ups…</p> : null}
    {candidates.error ? <p role="alert" className="mt-4 text-sm text-danger">{deliveryError(candidates.error, "The follow-ups could not be loaded.")}</p> : null}
    {drafts && !drafts.length ? <p className="mt-4 text-sm leading-6 text-text-secondary">Every follow-up line already has a task.</p> : null}
    {drafts?.length ? <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate className="mt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-xs text-text-muted">{plural(chosen.length, "line")} of {drafts.length} chosen</p>
        {ownerIsMember ? <Button size="sm" variant="ghost" disabled={busy} icon={<UserRound size={14} aria-hidden="true" />} onClick={() => setDrafts(drafts?.map((draft) => ({ ...draft, assigneeId: ownerId! })) ?? null)}>
          Assign all to the owner
        </Button> : null}
      </div>
      <ul aria-label="Follow-up drafts" className="mt-2 flex list-none flex-col gap-2 p-0">
        {drafts.map((draft, index) => {
          const id = `${baseId}-${index}`;
          return <li key={draft.line} className={`rounded-xl border px-3 py-3 ${draft.include ? "border-border-subtle bg-surface" : "border-dashed border-border-subtle bg-surface-subtle"}`}>
            <div className="flex min-w-0 items-start gap-2.5">
              <input id={`${id}-include`} type="checkbox" checked={draft.include} disabled={busy} onChange={(event) => update(index, { include: event.target.checked })} aria-label={`Include: ${draft.line}`} className="mt-2 size-4 shrink-0 accent-[var(--color-brand-link)]" />
              <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_9.5rem]">
                <div className="min-w-0">
                  <label htmlFor={`${id}-title`} className="sr-only">Title for “{draft.line}”</label>
                  <input id={`${id}-title`} value={draft.title} maxLength={TASK_TITLE_MAX} disabled={busy || !draft.include} onChange={(event) => update(index, { title: event.target.value })} aria-invalid={attempted && draft.include && !draft.title.trim() ? true : undefined} className={fieldClasses} />
                </div>
                <div className="min-w-0">
                  <label htmlFor={`${id}-assignee`} className="sr-only">Assignee for “{draft.line}”</label>
                  <select id={`${id}-assignee`} value={draft.assigneeId} disabled={busy || !draft.include} onChange={(event) => update(index, { assigneeId: event.target.value })} className={fieldClasses}>
                    <option value="">No assignee</option>
                    {members.map((member) => <option key={member.id} value={member.id}>{member.label}</option>)}
                  </select>
                </div>
                <div className="min-w-0">
                  <label htmlFor={`${id}-due`} className="sr-only">Due date for “{draft.line}”</label>
                  <input id={`${id}-due`} type="date" value={draft.dueOn} disabled={busy || !draft.include} onChange={(event) => update(index, { dueOn: event.target.value })} className={fieldClasses} />
                </div>
              </div>
            </div>
          </li>;
        })}
      </ul>
      {projects.data?.length || cycleOptions.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {projects.data?.length ? <div>
          <label htmlFor={`${baseId}-project`} className="mb-1 block text-xs font-medium text-text-secondary">Project for all</label>
          <select id={`${baseId}-project`} value={projectId} disabled={busy} onChange={(event) => setProjectId(event.target.value)} className={fieldClasses}>
            <option value="">No project</option>
            {projects.data.filter((project) => project.status !== "COMPLETED" && project.status !== "CANCELED").map((project) => <option key={project.id} value={project.id}>{project.icon ? `${project.icon} ` : ""}{project.name}</option>)}
          </select>
        </div> : null}
        {cycleOptions.length ? <div>
          <label htmlFor={`${baseId}-cycle`} className="mb-1 block text-xs font-medium text-text-secondary">Cycle for all</label>
          <select id={`${baseId}-cycle`} value={cycleId} disabled={busy} onChange={(event) => setCycleId(event.target.value)} className={fieldClasses}>
            <option value="">No cycle</option>
            {cycleOptions.map((cycle) => <option key={cycle.id} value={cycle.id}>Cycle {cycle.number}{cycle.state === "current" ? " (current)" : ""}</option>)}
          </select>
        </div> : null}
      </div> : null}
      {attempted && !chosen.length ? <p role="alert" className="mt-3 text-sm text-danger">Choose at least one line.</p> : null}
      {attempted && untitled ? <p role="alert" className="mt-3 text-sm text-danger">Give every chosen task a title.</p> : null}
      {error ? <p role="alert" className="mt-3 rounded-sm border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || !chosen.length} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <ListPlus size={16} aria-hidden="true" />}>
          {busy ? "Creating…" : `Create ${plural(chosen.length, "task")}`}
        </Button>
      </div>
    </form> : null}
  </Modal></DialogLayer>;
}

// The record action (F5.1), in the record's "More" menu: shown while the
// decision has follow-up lines without tasks and is not replaced.
export function FollowUpsAction({ workspaceId, decisionId }: { workspaceId: string; decisionId: string }) {
  const decision = useDecisionDetail(workspaceId, decisionId);
  const replaced = decision.data?.status === "SUPERSEDED";
  const candidates = useFollowUpCandidates(workspaceId, decisionId, Boolean(decision.data) && !replaced);
  const [open, setOpen] = useState(false);
  const dialog = open ? <FollowUpsDialog workspaceId={workspaceId} decisionId={decisionId} onClose={() => setOpen(false)} /> : null;
  // The dialog stays put if its lines get tasks elsewhere while it is open.
  if (replaced || !candidates.data?.length) return dialog;
  return <>
    {/* The menu closes and returns focus to its button first; then the dialog opens. */}
    <Menu.Item value="follow-ups" onSelect={() => window.setTimeout(() => setOpen(true), 0)} unstyled className={`${menuItemClasses} cursor-pointer`}>
      <ListPlus size={15} aria-hidden="true" /> Create tasks from follow-ups
    </Menu.Item>
    {dialog}
  </>;
}
