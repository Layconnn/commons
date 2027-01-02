"use client";

import { AlertTriangle, FolderKanban, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useState } from "react";

import type { ProjectStatusValue } from "@repo/validators/project";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { EMPTY_COPY, PROJECT_STATUS_LABELS } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { projectHref, useProjectMenu } from "./ProjectActions";
import { ProjectForm } from "./ProjectForm";
import { fieldClasses, formatDay, isLate, progressLabel, progressPercent } from "./projectUI";

// The Projects page (work FRD, F8.1, FR-29, FR-30): every project of the
// workspace in a table with status, lead, target date, progress, overdue tasks
// and decisions, each with its menu of actions, filtered by status and lead, Active first then by target
// date. New project opens the form (also from Cmd-K, ?new=1; useSearchParams
// needs the route's Suspense boundary). Full content
// width. Live: project.changed and task.changed refetch project.list
// (lib/live/rules.ts), so a teammate's new project or finished task shows
// at once.

type StatusFilter = "all" | "open" | ProjectStatusValue;

const STATUS_FILTERS: { value: StatusFilter; label: string; statuses?: ProjectStatusValue[] }[] = [
  { value: "open", label: "Open", statuses: ["PLANNED", "ACTIVE", "PAUSED"] },
  { value: "ACTIVE", label: "Active", statuses: ["ACTIVE"] },
  { value: "PLANNED", label: "Planned", statuses: ["PLANNED"] },
  { value: "PAUSED", label: "Paused", statuses: ["PAUSED"] },
  { value: "COMPLETED", label: "Completed", statuses: ["COMPLETED"] },
  { value: "CANCELED", label: "Canceled", statuses: ["CANCELED"] },
  { value: "all", label: "All" },
];

export function ProjectsPage({ workspaceId }: { workspaceId: string }) {
  const id = useId();
  const router = useRouter();
  const [status, setStatus] = useState<StatusFilter>("open");
  const [lead, setLead] = useState("");
  const menu = useProjectMenu(workspaceId);
  const [creating, setCreating] = useState(false);
  const statuses = STATUS_FILTERS.find((filter) => filter.value === status)?.statuses;
  const projects = trpc.project.list.useQuery({ workspaceId, ...(statuses ? { statuses } : {}), ...(lead ? { leadId: lead } : {}) }, { placeholderData: (previous) => previous });
  const everything = trpc.project.list.useQuery({ workspaceId }, { staleTime: 30_000 });
  const members = trpc.workspace.listMembers.useQuery({ workspaceId, take: 100 });
  const workspace = trpc.workspace.getById.useQuery({ workspaceId }, { staleTime: 60_000 });

  // Cmd-K's "New project" (?new=1) opens the form; closing it clears the address.
  const params = useSearchParams();
  const requested = params.get("new") === "1";
  const closeForm = () => {
    setCreating(false);
    if (requested) router.replace(`/workspace/${workspaceId}/projects`, { scroll: false });
  };

  const all = everything.data ?? [];
  const active = all.filter((project) => project.status === "ACTIVE").length;
  const leads = (members.data?.items ?? []).map((member) => ({ id: member.userId, label: member.user.name?.trim() || member.user.username })).sort((a, b) => a.label.localeCompare(b.label));
  const list = projects.data ?? [];
  const filtered = status !== "open" || Boolean(lead);

  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow={workspace.data?.name ?? "Work"}
      title="Projects"
      meta={everything.data ? <div className={metaLine}>
        <span>{all.length} {all.length === 1 ? "project" : "projects"}</span>
        <span className={metaDot}>{active} active</span>
      </div> : null}
      actions={<Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setCreating(true)}>New project</Button>}
    />

    <section aria-label="Project filters" className="canopy-rise mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="min-w-0 overflow-x-auto">
        <SegmentedControl<StatusFilter> label="Status" value={status} onChange={setStatus} options={STATUS_FILTERS.map(({ value, label }) => ({ value, label }))} />
      </div>
      <div className="flex min-w-0 items-center gap-2 sm:ml-auto">
        <label htmlFor={`${id}-lead`} className="shrink-0 text-sm text-text-secondary">Lead</label>
        <select id={`${id}-lead`} value={lead} onChange={(event) => setLead(event.target.value)} className={`${fieldClasses} sm:w-48`}>
          <option value="">Anyone</option>
          <option value="none">No lead</option>
          {leads.map((member) => <option key={member.id} value={member.id}>{member.label}</option>)}
        </select>
      </div>
    </section>

    <div className="mt-6 min-w-0" aria-busy={projects.isFetching || undefined}>
      {projects.isLoading ? <LoadingState label="Loading projects…" /> : null}
      {projects.error ? <ErrorState title="Projects didn't load" description={projects.error.message} onRetry={() => void projects.refetch()} retrying={projects.isFetching} /> : null}
      {projects.data && !list.length ? <div className="canopy-rise flex flex-col items-start gap-3 border-y border-border py-10">
        <h2 className="type-section-title m-0">{filtered ? "No projects match these filters" : "No projects yet"}</h2>
        <p className="m-0 max-w-[60ch] text-text-secondary">{filtered ? "Try another status or lead." : EMPTY_COPY.projects}</p>
        {!filtered ? <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setCreating(true)}>New project</Button> : null}
      </div> : null}
      {list.length ? <DataTable
        label="Projects"
        rows={list}
        rowKey={(project) => project.id}
        rowName={(project) => project.name}
        button={menu.openProject}
        actions={menu.actions}
        columns={[
          { key: "project", header: "Project", cell: (project) => <RowTitle icon={project.icon ? <span aria-hidden="true">{project.icon}</span> : <FolderKanban size={16} aria-hidden="true" />}>
            <Link href={projectHref(workspaceId, project.id)} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{project.name}</Link>
          </RowTitle> },
          { key: "status", header: "Status", width: "w-28", from: "sm", cell: (project) => PROJECT_STATUS_LABELS[project.status] },
          { key: "progress", header: "Progress", width: "w-36", from: "lg", detail: (project) => `${progressLabel(project.progress)}${project.progress.total ? `, ${progressPercent(project.progress)}%` : ""}`, cell: (project) => <>
            {project.overdue ? <span className="mr-1.5 inline-flex align-[-2px] text-danger" title={`${project.overdue} overdue`}><AlertTriangle size={14} aria-hidden="true" /><span className="sr-only">{project.overdue} overdue, </span></span> : null}{progressLabel(project.progress)}
          </> },
          { key: "target", header: "Target date", width: "w-32", from: "lg", cell: (project) => project.targetDate
            ? <span className={isLate(project) ? "font-semibold text-danger" : ""}>{isLate(project) ? <span className="sr-only">Past its target date, </span> : null}{formatDay(project.targetDate)}</span>
            : <span className="text-text-muted">No date</span> },
          { key: "lead", header: "Lead", width: "w-40", from: "xl", detail: (project) => project.lead?.label ?? "No lead", cell: (project) => project.lead
            ? <span className="flex min-w-0 items-center gap-2"><UserAvatar name={project.lead.label} photo={project.lead.avatarKey} className="size-6" /><span className="truncate">{project.lead.label}</span></span>
            : <span className="text-text-muted">No lead</span> },
          { key: "overdue", header: "Overdue", from: "details", cell: (project) => project.overdue === 1 ? "1 task" : `${project.overdue} tasks` },
          { key: "decisions", header: "Decisions", from: "details", cell: (project) => project.decisions.length
            ? project.decisions.map((decision) => <span key={decision.id} className="block">{decision.number ? `D${decision.number} · ` : ""}{decision.question}</span>)
            : "No decisions linked" },
        ]}
      /> : null}
    </div>

    {menu.dialogs}
    {creating || requested ? <ProjectForm workspaceId={workspaceId} onClose={closeForm} onSaved={(projectId) => router.push(`/workspace/${workspaceId}/projects/${projectId}`)} /> : null}
  </div>;
}
