"use client";

import Link from "next/link";
import { AlertTriangle, CalendarDays, FolderKanban, Scale } from "lucide-react";

import type { ProjectListItem } from "@repo/validators/project";
import { UserAvatar } from "@/components/common/UserAvatar";
import { StatusPill } from "@/components/ui/Canopy";
import { PROJECT_STATUS_LABELS } from "@/lib/work/labels";

import { PROJECT_STATUS_TONES, formatDay, isLate, progressLabel, progressPercent } from "./projectUI";

// A project on the Projects page (work FRD, F8.1, FR-30): icon, name,
// status, lead, target date, progress ("12 of 20 tasks"), overdue tasks and
// the decisions it serves. The whole card opens the project.
export function ProjectCard({ workspaceId, project }: { workspaceId: string; project: ProjectListItem }) {
  const percent = progressPercent(project.progress);
  const late = isLate(project);
  const target = formatDay(project.targetDate);
  return <article className="canopy-lift group relative flex min-w-0 flex-col gap-4 rounded-[14px] border border-border-subtle bg-surface p-4 shadow-card transition-colors duration-150 hover:border-border">
    <div className="flex min-w-0 items-start gap-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-surface-subtle text-xl">
        {project.icon ?? <FolderKanban size={18} className="text-text-muted" />}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="m-0 text-[0.9375rem] font-semibold leading-6 text-text-primary">
          <Link href={`/workspace/${workspaceId}/projects/${project.id}`} className="break-words underline-offset-4 after:absolute after:inset-0 after:rounded-[14px] after:content-[''] hover:underline focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-focus-ring">
            {project.name}
          </Link>
        </h3>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <StatusPill tone={PROJECT_STATUS_TONES[project.status]}>{PROJECT_STATUS_LABELS[project.status]}</StatusPill>
          {project.overdue ? <span className="inline-flex items-center gap-1 text-xs font-medium text-danger">
            <AlertTriangle size={12} aria-hidden="true" />{project.overdue} overdue
          </span> : null}
        </div>
      </div>
    </div>

    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-text-secondary">{progressLabel(project.progress)}</span>
        {project.progress.total ? <span className="tabular-nums text-text-muted">{percent}%</span> : null}
      </div>
      <div role="progressbar" aria-label={`${project.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={progressLabel(project.progress)} className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-active">
        <div className="h-full rounded-full bg-brand-action transition-[width] duration-300 ease-out motion-reduce:transition-none" style={{ width: `${percent}%` }} />
      </div>
    </div>

    {project.decisions.length ? <ul aria-label="Decisions served" className="m-0 flex list-none flex-col gap-1 p-0">
      {project.decisions.slice(0, 2).map((decision) => <li key={decision.id} className="flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
        <Scale size={12} aria-hidden="true" className="shrink-0 text-text-muted" />
        {decision.number ? <span className="shrink-0 font-mono text-[11px] text-text-muted">D{decision.number}</span> : null}
        <span className="min-w-0 truncate">{decision.question}</span>
      </li>)}
      {project.decisions.length > 2 ? <li className="text-xs text-text-muted">and {project.decisions.length - 2} more</li> : null}
    </ul> : <p className="m-0 text-xs text-text-muted">No decisions linked</p>}

    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3 text-xs text-text-secondary">
      {project.lead ? <span className="inline-flex min-w-0 items-center gap-1.5">
        <UserAvatar name={project.lead.label} photo={project.lead.avatarKey} className="size-5 text-[9px]" />
        <span className="truncate"><span className="sr-only">Lead: </span>{project.lead.label}</span>
      </span> : <span className="text-text-muted">No lead</span>}
      {target ? <span className={`inline-flex items-center gap-1 ${late ? "font-medium text-danger" : ""}`}>
        <CalendarDays size={12} aria-hidden="true" /><span className="sr-only">{late ? "Past its target date, " : "Target date "}</span>{target}
      </span> : <span className="text-text-muted">No target date</span>}
    </div>
  </article>;
}
