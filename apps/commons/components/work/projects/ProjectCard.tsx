"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

import type { ProjectListItem } from "@repo/validators/project";
import { UserAvatar } from "@/components/common/UserAvatar";
import { StatusPill } from "@/components/ui/Canopy";
import { PROJECT_STATUS_LABELS } from "@/lib/work/labels";

import { PROJECT_STATUS_TONES, formatDay, isLate, progressLabel, progressPercent } from "./projectUI";

// A project on the Projects page (work FRD, F8.1, FR-30): icon, name,
// status, lead, target date, progress ("12 of 20 tasks"), overdue tasks and
// the decisions it serves, in columns once the list is wide enough. The whole
// row opens the project.
export function ProjectCard({ workspaceId, project }: { workspaceId: string; project: ProjectListItem }) {
  const percent = progressPercent(project.progress);
  const late = isLate(project);
  const target = formatDay(project.targetDate);
  return <article className="group relative grid min-w-0 gap-x-10 gap-y-4 py-6 @3xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.2fr)] @3xl:items-start">
    <div className="min-w-0">
      <h3 className="type-card-title m-0">
        <Link href={`/workspace/${workspaceId}/projects/${project.id}`} className="wrap-anywhere underline-offset-4 after:absolute after:inset-0 after:content-[''] group-hover:underline focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-focus-ring">
          {project.icon ? <span aria-hidden="true" className="mr-2">{project.icon}</span> : null}{project.name}
        </Link>
      </h3>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-text-secondary">
        <StatusPill tone={PROJECT_STATUS_TONES[project.status]}>{PROJECT_STATUS_LABELS[project.status]}</StatusPill>
        {project.lead ? <span className="inline-flex min-w-0 items-center gap-1.5">
          <UserAvatar name={project.lead.label} photo={project.lead.avatarKey} className="size-6" />
          <span className="truncate"><span className="sr-only">Lead: </span>{project.lead.label}</span>
        </span> : <span className="text-text-muted">No lead</span>}
        {target ? <span className={late ? "font-semibold text-danger" : ""}>
          {late ? <span className="sr-only">Past its target date, </span> : null}{late ? "Was due" : "Target date"} {target}
        </span> : <span className="text-text-muted">No target date</span>}
      </div>
    </div>

    <div className="min-w-0 @3xl:pt-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-text-secondary">{progressLabel(project.progress)}</span>
        {project.progress.total ? <span className="tabular-nums text-text-muted">{percent}%</span> : null}
      </div>
      <div role="progressbar" aria-label={`${project.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={progressLabel(project.progress)} className="mt-2 h-1.5 overflow-hidden bg-surface-active">
        <div className="h-full bg-brand-action transition-[width] duration-300 ease-out motion-reduce:transition-none" style={{ width: `${percent}%` }} />
      </div>
      {project.overdue ? <p className="m-0 mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-danger">
        <AlertTriangle size={13} aria-hidden="true" />{project.overdue} overdue
      </p> : null}
    </div>

    {project.decisions.length ? <ul aria-label="Decisions served" className="m-0 flex min-w-0 list-none flex-col gap-1 p-0 @3xl:pt-1">
      {project.decisions.slice(0, 2).map((decision) => <li key={decision.id} className="flex min-w-0 items-baseline gap-2 text-sm text-text-secondary">
        {decision.number ? <span className="shrink-0 tabular-nums text-text-muted">D{decision.number}</span> : null}
        <span className="min-w-0 truncate">{decision.question}</span>
      </li>)}
      {project.decisions.length > 2 ? <li className="text-sm text-text-muted">and {project.decisions.length - 2} more</li> : null}
    </ul> : <p className="m-0 text-sm text-text-muted @3xl:pt-1">No decisions linked</p>}
  </article>;
}
