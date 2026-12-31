"use client";

import { useId, useState, type FormEvent } from "react";

import type { CompleteProjectInput, ProjectDetail } from "@repo/validators/project";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { ERROR_COPY } from "@/lib/work/labels";
import { OPEN_STATUSES } from "@/lib/work/statuses";
import { trpc } from "@/lib/trpc/api-client";

import { fieldClasses } from "./projectUI";

// Completing a project (work FRD, F8.3, FR-32): with open tasks it asks
// whether to cancel them, leave them open or move them to another project,
// and project.complete applies the choice in the same change. Without open
// tasks it simply confirms.
export function openTaskCount(project: Pick<ProjectDetail, "byStatus">): number {
  return OPEN_STATUSES.reduce((sum, status) => sum + project.byStatus[status], 0);
}

type Choice = CompleteProjectInput["openTasks"]["action"];

export function CompleteProjectDialog({ workspaceId, project, onClose }: { workspaceId: string; project: ProjectDetail; onClose: () => void }) {
  const id = useId();
  const utils = trpc.useUtils();
  const open = openTaskCount(project);
  const [choice, setChoice] = useState<Choice>("leave");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const projects = trpc.project.list.useQuery({ workspaceId, statuses: ["PLANNED", "ACTIVE", "PAUSED"] }, { enabled: open > 0 });
  const others = (projects.data ?? []).filter((candidate) => candidate.id !== project.id);
  const complete = trpc.project.complete.useMutation({
    onSuccess: () => {
      void utils.project.get.invalidate({ workspaceId, projectId: project.id });
      void utils.project.list.invalidate({ workspaceId });
      void utils.task.board.invalidate({ workspaceId });
      onClose();
    },
    onError: (failure) => setError(failure.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (choice === "move" && !target) { setError("Choose the project to move them to."); return; }
    setError(null);
    const openTasks: CompleteProjectInput["openTasks"] = choice === "move" ? { action: "move", projectId: target } : { action: choice };
    complete.mutate({ workspaceId, projectId: project.id, openTasks });
  };

  const options: { value: Choice; label: string; hint: string }[] = [
    { value: "cancel", label: `Cancel ${open === 1 ? "it" : `the ${open} tasks`}`, hint: "They move to Canceled and stop counting toward progress." },
    { value: "leave", label: `Leave ${open === 1 ? "it" : "them"} open`, hint: "They stay in this project as they are." },
    { value: "move", label: "Move to another project", hint: "They keep their status in the project you choose." },
  ];

  return <Modal title="Complete project" description={open ? ERROR_COPY.completeProject(open) : `Mark ${project.name} as completed?`} onClose={onClose} busy={complete.isPending}>
    <form onSubmit={submit} className="flex flex-col gap-4">
      {open ? <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="sr-only">What happens to the open tasks</legend>
        {options.map((option) => <label key={option.value} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border px-3 py-2.5 text-sm transition-colors duration-150 ${choice === option.value ? "border-brand-link bg-callout" : "border-border-subtle hover:bg-surface-hover"}`}>
          <input type="radio" name={`${id}-choice`} value={option.value} checked={choice === option.value} onChange={() => setChoice(option.value)} className="mt-1 size-4 shrink-0 accent-[var(--brand-action)]" />
          <span className="min-w-0">
            <span className="block font-medium text-text-primary">{option.label}</span>
            <span className="block text-xs leading-5 text-text-secondary">{option.hint}</span>
          </span>
        </label>)}
        {choice === "move" ? <div className="flex flex-col gap-1 pl-1">
          <label htmlFor={`${id}-target`} className="text-xs font-medium text-text-secondary">Project</label>
          <select id={`${id}-target`} value={target} onChange={(event) => setTarget(event.target.value)} className={fieldClasses}>
            <option value="">Choose a project</option>
            {others.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.icon ? `${candidate.icon} ` : ""}{candidate.name}</option>)}
          </select>
          {!projects.isLoading && !others.length ? <p className="m-0 text-xs text-text-muted">There is no other open project yet.</p> : null}
        </div> : null}
      </fieldset> : null}
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={complete.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={complete.isPending}>{complete.isPending ? "Completing…" : "Complete project"}</Button>
      </div>
    </form>
  </Modal>;
}
