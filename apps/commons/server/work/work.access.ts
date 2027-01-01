import type { Prisma, WorkspaceRole } from "../../app/generated/prisma/client";

import { ERROR_COPY } from "../../lib/work/labels";
import { parseKey } from "../../lib/work/keys";
import { capabilityAuthority } from "../enterprise/capabilities";
import { fullMemberWhere } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { canManageDecisions } from "../services/workspace.permissions";
import { TASK_WRITE_SELECT, type WritableTask } from "./task-write";

type Db = Prisma.TransactionClient;

// Who may read and change work (work FRD, Permissions; NFR-7). Every work
// query and mutation starts here. Members read and edit tasks, projects and
// cycles; managers (owners and admins) change the prefix, cycles, GitHub and
// rules. Someone outside the workspace gets NOT_FOUND, so a key or id from
// another workspace reveals nothing.

export async function requireWorkMember(db: Db, userId: string, workspaceId: string): Promise<WorkspaceRole> {
  // Full members only: a guest is refused like a non-member (H7 FR-2).
  const member = await db.workspaceMember.findFirst({
    where: fullMemberWhere(workspaceId, userId),
    select: { role: true },
  });
  if (!member) throw new AppError("NOT_FOUND", "Workspace not found.");
  return member.role;
}

export function isManager(role: WorkspaceRole): boolean {
  return canManageDecisions(role);
}

export async function requireManager(db: Db, userId: string, workspaceId: string, message = "Only a workspace owner or admin can change this."): Promise<WorkspaceRole> {
  const role = await requireWorkMember(db, userId, workspaceId);
  if (!isManager(role)) throw new AppError("FORBIDDEN", message);
  return role;
}

// The GitHub connection and its settings need MANAGE_INTEGRATIONS (H7 FR-17);
// with no policy rows that is an owner or admin, as before.
export async function requireIntegrationManager(db: Db, userId: string, workspaceId: string, message = "Only a workspace owner or admin can change this."): Promise<WorkspaceRole> {
  const role = await requireWorkMember(db, userId, workspaceId);
  if (!(await capabilityAuthority(db, workspaceId, userId, "MANAGE_INTEGRATIONS"))) throw new AppError("FORBIDDEN", message);
  return role;
}

export type TaskRef = { workspaceId?: string; taskId?: string; key?: string };

export type ResolvedTask = {
  task: WritableTask & { createdById: string | null };
  role: WorkspaceRole;
  prefix: string | null;
};

// A task by id, or by key in one workspace (aliases resolve too, FR-2). A
// key with no workspace is looked for in every workspace of the caller whose
// prefix or aliases match it (the current prefix wins). NOT_FOUND for tasks
// of workspaces the caller is not in.
export async function requireTask(db: Db, userId: string, ref: TaskRef): Promise<ResolvedTask> {
  const select = { ...TASK_WRITE_SELECT, createdById: true, workspace: { select: { taskPrefix: true } } } as const;
  if (ref.taskId) {
    const task = await db.task.findFirst({ where: { id: ref.taskId, ...(ref.workspaceId ? { workspaceId: ref.workspaceId } : {}) }, select });
    if (!task) throw new AppError("NOT_FOUND", "Task not found.");
    const role = await requireWorkMember(db, userId, task.workspaceId).catch(() => {
      throw new AppError("NOT_FOUND", "Task not found.");
    });
    const { workspace, ...rest } = task;
    return { task: rest, role, prefix: workspace.taskPrefix };
  }
  if (!ref.key) throw new AppError("BAD_REQUEST", "Name the task by its id or its key.");
  const memberships = await db.workspaceMember.findMany({
    where: fullMemberWhere(ref.workspaceId, userId),
    select: { role: true, workspace: { select: { id: true, taskPrefix: true, taskPrefixAliases: true } } },
  });
  // Current prefixes first, then aliases.
  const candidates = memberships
    .map((membership) => {
      const { workspace } = membership;
      const current = workspace.taskPrefix ? parseKey(ref.key!, [workspace.taskPrefix]) : null;
      const alias = current ? null : parseKey(ref.key!, workspace.taskPrefixAliases);
      const found = current ?? alias;
      return found ? { role: membership.role, workspace, number: found.number, current: Boolean(current) } : null;
    })
    .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null)
    .sort((a, b) => Number(b.current) - Number(a.current));
  for (const candidate of candidates) {
    const task = await db.task.findUnique({ where: { workspaceId_number: { workspaceId: candidate.workspace.id, number: candidate.number } }, select });
    if (task) {
      const { workspace, ...rest } = task;
      return { task: rest, role: candidate.role, prefix: workspace.taskPrefix };
    }
  }
  if (ref.workspaceId && !memberships.length) throw new AppError("NOT_FOUND", "Workspace not found.");
  throw new AppError("NOT_FOUND", ERROR_COPY.keyNotFound(ref.key.toUpperCase()));
}

// Delete a task: its creator or a manager (FR-9).
export function canDeleteTask(role: WorkspaceRole, task: { createdById: string | null }, userId: string): boolean {
  return isManager(role) || task.createdById === userId;
}

// Delete a project: its creator or a manager (FR-33).
export function canDeleteProject(role: WorkspaceRole, project: { createdById: string | null }, userId: string): boolean {
  return isManager(role) || project.createdById === userId;
}
