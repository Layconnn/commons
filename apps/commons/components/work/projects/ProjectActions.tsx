"use client";

import { ArrowUpRight, CalendarDays, CheckCircle2, CircleDot, Link2, Pencil, Trash2, UserRound } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { ProjectDetail, ProjectStatusValue } from "@repo/validators/project";
import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import type { RowAction } from "@/components/ui/RowMenu";
import { DayField, SelectField } from "@/components/work/RowFields";
import { useCopyLink } from "@/components/work/useCopyLink";
import { PROJECT_STATUS_LABELS } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { CompleteProjectDialog } from "./CompleteProjectDialog";
import { ProjectForm } from "./ProjectForm";
import { dayInputValue } from "./projectUI";

// Everything a person can do to a project from a list (the Projects page and
// a decision's Delivery), each change in its own dialog. The dialogs read the
// project as it is now before they start.

type ActionProject = { id: string; name: string; status: string };
type Kind = "edit" | "status" | "lead" | "target" | "complete" | "delete";

export const projectHref = (workspaceId: string, projectId: string) => `/workspace/${workspaceId}/projects/${projectId}`;

export function useProjectMenu(workspaceId: string) {
  const [dialog, setDialog] = useState<{ kind: Kind; project: ActionProject } | null>(null);
  const { copyLink, notice } = useCopyLink();
  const item = (kind: Kind, label: string, icon: RowAction["icon"], project: ActionProject): RowAction => ({ key: kind, label, icon, danger: kind === "delete", onSelect: () => setDialog({ kind, project }) });
  return {
    openProject: (project: ActionProject): RowAction => ({ key: "open", label: "Open", icon: ArrowUpRight, href: projectHref(workspaceId, project.id) }),
    actions: (project: ActionProject): RowAction[] => [
      item("edit", "Edit", Pencil, project),
      item("status", "Change status", CircleDot, project),
      item("lead", "Change lead", UserRound, project),
      item("target", "Change target date", CalendarDays, project),
      ...(project.status === "COMPLETED" ? [] : [item("complete", "Complete", CheckCircle2, project)]),
      { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(projectHref(workspaceId, project.id)) },
      item("delete", "Delete", Trash2, project),
    ],
    /** Put once on the page, outside the list. */
    dialogs: <>{notice}{dialog ? <ProjectDialog key={`${dialog.kind}-${dialog.project.id}`} workspaceId={workspaceId} kind={dialog.kind} project={dialog.project} onClose={() => setDialog(null)} /> : null}</>,
  };
}

const TITLES: Record<Kind, string> = { edit: "Edit project", status: "Change status", lead: "Change lead", target: "Change target date", complete: "Complete project", delete: "Delete project" };

function ProjectDialog({ workspaceId, kind, project, onClose }: { workspaceId: string; kind: Kind; project: ActionProject; onClose: () => void }) {
  const query = trpc.project.get.useQuery({ workspaceId, projectId: project.id }, { retry: false });
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  if (!detail && query.data && !query.isFetching) setDetail(query.data);
  if (!detail) {
    return <Modal title={TITLES[kind]} description={project.name} onClose={onClose}>
      {query.error
        ? <ErrorState title="Could not load this project" description={query.error.message} onRetry={() => void query.refetch()} retrying={query.isFetching} />
        : <LoadingState label="Loading the project…" />}
    </Modal>;
  }
  const props = { workspaceId, project: detail, onClose };
  switch (kind) {
    case "edit": return <ProjectForm {...props} />;
    case "complete": return <CompleteProjectDialog {...props} />;
    case "status": return <StatusDialog {...props} />;
    case "lead": return <LeadDialog {...props} />;
    case "target": return <TargetDialog {...props} />;
    case "delete": return <DeleteDialog {...props} />;
  }
}

type DialogProps = { workspaceId: string; project: ProjectDetail; onClose: () => void };
type Changes = { status?: ProjectStatusValue; leadId?: string | null; targetDate?: string | null };

function ChangeDialog({ workspaceId, project, title, changes, onClose, children }: DialogProps & { title: string; changes: () => Changes; children: ReactNode }) {
  const utils = trpc.useUtils();
  const update = trpc.project.update.useMutation({
    onSuccess: () => {
      void utils.project.list.invalidate({ workspaceId });
      void utils.project.get.invalidate({ workspaceId, projectId: project.id });
    },
  });
  return <ActionModal title={title} description={project.name} confirmLabel="Save" busy={update.isPending} error={update.error?.message} onClose={onClose}
    onConfirm={() => update.mutate({ workspaceId, projectId: project.id, ...changes() }, { onSuccess: onClose })}>
    {children}
  </ActionModal>;
}

function StatusDialog(props: DialogProps) {
  const { project } = props;
  const [status, setStatus] = useState<string>(project.status);
  // Completing asks what to do with open tasks, so it has its own action.
  const statuses = (Object.keys(PROJECT_STATUS_LABELS) as ProjectStatusValue[]).filter((value) => value !== "COMPLETED" || project.status === "COMPLETED");
  return <ChangeDialog {...props} title={TITLES.status} changes={() => ({ status: status as ProjectStatusValue })}>
    <SelectField label="Status" value={status} onChange={setStatus} options={statuses.map((value) => ({ value, label: PROJECT_STATUS_LABELS[value] }))} />
  </ChangeDialog>;
}

function LeadDialog(props: DialogProps) {
  const { workspaceId, project } = props;
  const members = trpc.workspace.listMembers.useQuery({ workspaceId, take: 100 });
  const [leadId, setLeadId] = useState(project.lead?.id ?? "");
  const people = (members.data?.items ?? []).map((member) => ({ value: member.userId, label: member.user.name?.trim() || member.user.username })).sort((a, b) => a.label.localeCompare(b.label));
  const known = !project.lead || people.some((person) => person.value === project.lead!.id);
  return <ChangeDialog {...props} title={TITLES.lead} changes={() => ({ leadId: leadId || null })}>
    <SelectField label="Lead" value={leadId} onChange={setLeadId} options={[{ value: "", label: "No lead" }, ...people, ...(known ? [] : [{ value: project.lead!.id, label: project.lead!.label }])]} />
  </ChangeDialog>;
}

function TargetDialog(props: DialogProps) {
  const [day, setDay] = useState(dayInputValue(props.project.targetDate));
  return <ChangeDialog {...props} title={TITLES.target} changes={() => ({ targetDate: day || null })}>
    <DayField label="Target date" value={day} onChange={setDay} clearLabel="No target date" />
  </ChangeDialog>;
}

function DeleteDialog({ workspaceId, project, onClose }: DialogProps) {
  const utils = trpc.useUtils();
  const remove = trpc.project.delete.useMutation({ onSuccess: () => void utils.project.list.invalidate({ workspaceId }) });
  if (!project.viewer.canDelete) {
    return <Modal title="You can't delete this project" description={<>Only its creator, {project.createdBy.label}, or a workspace owner or admin can delete {project.name}.</>} onClose={onClose}>
      <div className="flex justify-end border-t border-border pt-4"><Button onClick={onClose}>Close</Button></div>
    </Modal>;
  }
  const count = Object.values(project.byStatus).reduce((sum, value) => sum + value, 0);
  return <ActionModal title={TITLES.delete} description={`Delete ${project.name}? Its ${count} ${count === 1 ? "task stays" : "tasks stay"}, with no project, and each task's history says so.`}
    confirmLabel="Delete project" busyLabel="Deleting…" danger busy={remove.isPending} error={remove.error?.message} onClose={onClose}
    onConfirm={() => remove.mutate({ workspaceId, projectId: project.id }, { onSuccess: onClose })} />;
}
