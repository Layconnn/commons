"use client";

import { Plus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useState } from "react";

import type { ProjectStatusValue } from "@repo/validators/project";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { EMPTY_COPY } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { ProjectCard } from "./ProjectCard";
import { ProjectForm } from "./ProjectForm";
import { fieldClasses } from "./projectUI";

// The Projects page (work FRD, F8.1, FR-29, FR-30): every project of the
// workspace as cards with status, lead, target date, progress, overdue tasks
// and decisions, filtered by status and lead, Active first then by target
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
      {list.length ? <ul aria-label="Projects" className="canopy-stagger @container m-0 list-none border-y border-border p-0">
        {list.map((project) => <li key={project.id} className="min-w-0 border-t border-border first:border-t-0"><ProjectCard workspaceId={workspaceId} project={project} /></li>)}
      </ul> : null}
    </div>

    {creating || requested ? <ProjectForm workspaceId={workspaceId} onClose={closeForm} onSaved={(projectId) => router.push(`/workspace/${workspaceId}/projects/${projectId}`)} /> : null}
  </div>;
}
