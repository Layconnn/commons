"use client";

import Link from "next/link";
import { FolderKanban } from "lucide-react";
import { useId, useState } from "react";

import { trpc } from "@/lib/trpc/api-client";

// A task's project in the rail (work FRD, FR-3, F3.1): the project's name
// with a link to its page, and a list of the workspace's projects to move
// the task to ("No project" allowed). The change goes through task.update,
// so it writes the task's history and every tab follows it (task.changed
// with the old and new project).
export type ProjectFieldProps = { workspaceId: string; taskId: string; projectId: string | null };

const NONE = "";

export function ProjectField({ workspaceId, taskId, projectId }: ProjectFieldProps) {
  const id = useId();
  const utils = trpc.useUtils();
  const projects = trpc.project.list.useQuery({ workspaceId }, { staleTime: 30_000 });
  const [error, setError] = useState<string | null>(null);
  const update = trpc.task.update.useMutation({
    onSuccess: () => {
      setError(null);
      void utils.task.get.invalidate({ workspaceId });
      void utils.project.list.invalidate({ workspaceId });
    },
    onError: (failure) => setError(failure.message),
  });
  const options = projects.data ?? [];
  const current = options.find((project) => project.id === projectId);

  return <div className="flex min-w-0 flex-col gap-1.5">
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={`${id}-project`} className="text-xs font-medium text-text-secondary">Project</label>
      {current ? <Link href={`/workspace/${workspaceId}/projects/${current.id}`} className="inline-flex min-w-0 items-center gap-1 text-xs text-brand-link underline-offset-4 hover:underline">
        <FolderKanban size={12} aria-hidden="true" /><span className="truncate">Open project</span>
      </Link> : null}
    </div>
    <select
      id={`${id}-project`}
      value={projectId ?? NONE}
      disabled={update.isPending || projects.isLoading}
      aria-describedby={error ? `${id}-error` : undefined}
      onChange={(event) => update.mutate({ workspaceId, taskId, projectId: event.target.value || null })}
      className="min-h-9 w-full min-w-0 rounded-[9px] border border-control-border bg-surface px-2.5 text-[0.8125rem] text-text-primary disabled:opacity-60"
    >
      <option value={NONE}>No project</option>
      {/* A project that is no longer listed (deleted meanwhile) still shows as chosen. */}
      {projectId && !current && !projects.isLoading ? <option value={projectId}>Project</option> : null}
      {options.map((project) => <option key={project.id} value={project.id}>{project.icon ? `${project.icon} ` : ""}{project.name}</option>)}
    </select>
    {error ? <p id={`${id}-error`} role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
  </div>;
}
