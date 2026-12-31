"use client";

import { Search } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";

import { PROJECT_DECISIONS_MAX, PROJECT_NAME_MAX, PROJECT_STATUSES, type ProjectDetail, type ProjectStatusValue } from "@repo/validators/project";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { PROJECT_STATUS_LABELS } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { dayInputValue, fieldClasses } from "./projectUI";

// New project and Edit project (work FRD, F8.1, FR-29, FR-32): name, icon
// (one emoji or none), description (Markdown), lead, status, target date and
// up to 10 decisions of the workspace. Creating writes PROJECT_CREATED and
// every tab's Projects page follows it; editing saves the fields with
// project.update and the decisions with project.setDecisions. Completing
// with open tasks goes through CompleteProjectDialog instead.
export type ProjectFormProps = {
  workspaceId: string;
  // Editing this project; creating when absent.
  project?: ProjectDetail;
  onClose: () => void;
  onSaved?: (projectId: string) => void;
};

export function ProjectForm({ workspaceId, project, onClose, onSaved }: ProjectFormProps) {
  const id = useId();
  const utils = trpc.useUtils();
  const editing = Boolean(project);
  const [name, setName] = useState(project?.name ?? "");
  const [icon, setIcon] = useState(project?.icon ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [leadId, setLeadId] = useState(project?.lead?.id ?? "");
  const [status, setStatus] = useState<ProjectStatusValue>(project?.status ?? "PLANNED");
  const [targetDate, setTargetDate] = useState(dayInputValue(project?.targetDate ?? null));
  const [decisionIds, setDecisionIds] = useState<string[]>(project?.decisions.map((decision) => decision.id) ?? []);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  const members = trpc.workspace.listMembers.useQuery({ workspaceId, take: 100 });
  const decisions = trpc.decision.listByWorkspace.useQuery({ workspaceId, take: 100 });
  const create = trpc.project.create.useMutation();
  const update = trpc.project.update.useMutation();
  const setDecisions = trpc.project.setDecisions.useMutation();
  const busy = create.isPending || update.isPending || setDecisions.isPending;

  const memberOptions = (members.data?.items ?? [])
    .map((member) => ({ id: member.userId, label: member.user.name?.trim() || member.user.username }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const decisionOptions = useMemo(() => {
    const known = (decisions.data?.items ?? []).map((decision) => ({ id: decision.id, question: decision.question, status: decision.status as string }));
    // Linked decisions beyond the first 100 still show, so they can be removed.
    for (const linked of project?.decisions ?? []) if (!known.some((decision) => decision.id === linked.id)) known.push({ id: linked.id, question: linked.question, status: "" });
    const words = query.trim().toLowerCase();
    return words ? known.filter((decision) => decision.question.toLowerCase().includes(words)) : known;
  }, [decisions.data, project, query]);

  const toggle = (decisionId: string) => setDecisionIds((current) => current.includes(decisionId)
    ? current.filter((value) => value !== decisionId)
    : current.length >= PROJECT_DECISIONS_MAX ? current : [...current, decisionId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError("Name the project."); return; }
    setError(null);
    const fields = {
      name: name.trim(),
      icon: icon.trim() || null,
      description,
      leadId: leadId || null,
      targetDate: targetDate || null,
    };
    try {
      if (!project) {
        const created = await create.mutateAsync({ workspaceId, ...fields, status, decisionIds });
        void utils.project.list.invalidate({ workspaceId });
        onSaved?.(created.id);
        onClose();
        return;
      }
      // Completing with open tasks asks first (F8.3): the page opens that dialog.
      await update.mutateAsync({ workspaceId, projectId: project.id, ...fields, ...(status !== project.status ? { status } : {}) });
      const before = project.decisions.map((decision) => decision.id);
      if (before.length !== decisionIds.length || before.some((decisionId) => !decisionIds.includes(decisionId))) {
        await setDecisions.mutateAsync({ workspaceId, projectId: project.id, decisionIds });
      }
      void utils.project.get.invalidate({ workspaceId, projectId: project.id });
      void utils.project.list.invalidate({ workspaceId });
      onSaved?.(project.id);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That didn't save. Try again.");
    }
  };

  const statuses = editing ? PROJECT_STATUSES.filter((value) => value !== "COMPLETED" || project?.status === "COMPLETED") : PROJECT_STATUSES;

  return <Modal title={editing ? "Edit project" : "New project"} description={editing ? undefined : "A project groups tasks toward one or more decisions."} onClose={onClose} busy={busy} initialFocus={`[id="${id}-name"]`}>
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-icon`} className="text-xs font-medium text-text-secondary">Icon</label>
          <input id={`${id}-icon`} value={icon} onChange={(event) => setIcon(Array.from(event.target.value).slice(0, 2).join(""))} placeholder="🚀" aria-describedby={`${id}-icon-hint`} className={`${fieldClasses} text-center text-lg`} />
          <span id={`${id}-icon-hint`} className="sr-only">One emoji, or leave it empty.</span>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-name`} className="text-xs font-medium text-text-secondary">Name</label>
          <input id={`${id}-name`} value={name} onChange={(event) => setName(event.target.value)} maxLength={PROJECT_NAME_MAX} required aria-invalid={error === "Name the project." || undefined} className={fieldClasses} />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-description`} className="text-xs font-medium text-text-secondary">Description <span className="font-normal text-text-muted">(Markdown)</span></label>
        <textarea id={`${id}-description`} value={description} onChange={(event) => setDescription(event.target.value)} rows={4} maxLength={10_000} className={`${fieldClasses} py-2 leading-6`} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-lead`} className="text-xs font-medium text-text-secondary">Lead</label>
          <select id={`${id}-lead`} value={leadId} onChange={(event) => setLeadId(event.target.value)} className={fieldClasses}>
            <option value="">No lead</option>
            {leadId && !memberOptions.some((member) => member.id === leadId) ? <option value={leadId}>{project?.lead?.label ?? "Current lead"}</option> : null}
            {memberOptions.map((member) => <option key={member.id} value={member.id}>{member.label}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-status`} className="text-xs font-medium text-text-secondary">Status</label>
          <select id={`${id}-status`} value={status} onChange={(event) => setStatus(event.target.value as ProjectStatusValue)} className={fieldClasses}>
            {statuses.map((value) => <option key={value} value={value}>{PROJECT_STATUS_LABELS[value]}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-target`} className="text-xs font-medium text-text-secondary">Target date</label>
          <input id={`${id}-target`} type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} className={fieldClasses} />
        </div>
      </div>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="mb-1 text-xs font-medium text-text-secondary">Decisions served <span className="font-normal text-text-muted">({decisionIds.length} of {PROJECT_DECISIONS_MAX})</span></legend>
        <div className="relative">
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Find a decision" placeholder="Find a decision" className={`${fieldClasses} pl-8`} />
        </div>
        <ul className="m-0 flex max-h-44 list-none flex-col gap-0.5 overflow-y-auto rounded-[10px] border border-border-subtle p-1">
          {decisions.isLoading ? <li className="px-2 py-2 text-xs text-text-muted">Loading decisions…</li> : null}
          {!decisions.isLoading && !decisionOptions.length ? <li className="px-2 py-2 text-xs text-text-muted">{query ? "No decision matches." : "No decisions in this workspace yet."}</li> : null}
          {decisionOptions.map((decision) => {
            const checked = decisionIds.includes(decision.id);
            const full = !checked && decisionIds.length >= PROJECT_DECISIONS_MAX;
            return <li key={decision.id}>
              <label className={`flex min-h-9 items-start gap-2.5 rounded-lg px-2 py-1.5 text-[0.8125rem] ${full ? "opacity-55" : "cursor-pointer hover:bg-surface-hover"}`}>
                <input type="checkbox" checked={checked} disabled={full} onChange={() => toggle(decision.id)} className="mt-0.5 size-4 shrink-0 accent-[var(--brand-action)]" />
                <span className="min-w-0 flex-1 break-words text-text-primary">{decision.question}</span>
                {decision.status === "SUPERSEDED" ? <span className="shrink-0 text-xs text-text-muted">Replaced</span> : null}
              </label>
            </li>;
          })}
        </ul>
      </fieldset>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Create project"}</Button>
      </div>
    </form>
  </Modal>;
}
