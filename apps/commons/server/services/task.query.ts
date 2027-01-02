import type { TaskFilters, TaskListItem, TaskTab } from "@repo/validators/task";
import type { Prisma } from "../../app/generated/prisma/client";

import { formatKey } from "../../lib/work/keys";
import { OPEN_STATUSES } from "../../lib/work/statuses";
import { addDays } from "../../lib/work/task-order";
import { activityActorLabel } from "./activity.service";
import { fullMemberWhere } from "../enterprise/membership";

// One client type (the root client is passed as it): calls on a union of the
// two can exceed TypeScript's comparison depth in the production type check.
type Db = Prisma.TransactionClient;

// Task reads shared by the Tasks page, My tasks, the board (row 5) and the
// Delivery section (row 4) (work TDD, Tasks and delivery; FRD FR-5, FR-8).
// taskWhere turns the page's tab and filters into one Prisma filter, always
// inside one workspace; toTaskListItems turns rows into the list item every
// work screen shows, with keys, assignees, decisions, projects, cycles and
// the most advanced pull request in a fixed number of batched queries.

export type TaskViewer = {
  userId: string;
  // The viewer's calendar day (their zone), at 00:00 UTC like stored dates.
  today: Date;
};

const QUERY_MAX = 200;

export function taskWhere(workspaceId: string, tab: TaskTab, filters: TaskFilters, viewer: TaskViewer): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [{ workspaceId }];
  // Tabs (F2.1): Active is open and not Backlog.
  if (tab === "active") and.push({ status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] } });
  if (tab === "backlog") and.push({ status: "BACKLOG" });
  if (filters.statuses?.length) and.push({ status: { in: filters.statuses } });
  if (filters.priorities?.length) and.push({ priority: { in: filters.priorities } });
  if (filters.assignee) and.push({ assigneeId: filters.assignee === "me" ? viewer.userId : filters.assignee === "none" ? null : filters.assignee });
  if (filters.decision) and.push({ decisionId: filters.decision === "none" ? null : filters.decision });
  if (filters.project) and.push({ projectId: filters.project === "none" ? null : filters.project });
  if (filters.cycle) {
    if (filters.cycle === "none") and.push({ cycleId: null });
    // The cycle running now (H5 row 6 creates cycles; none yet means none match).
    else if (filters.cycle === "current") and.push({ cycle: { startedAt: { not: null }, completedAt: null } });
    else and.push({ cycleId: filters.cycle });
  }
  if (filters.due === "overdue") and.push({ dueOn: { lt: viewer.today }, status: { in: [...OPEN_STATUSES] } });
  if (filters.due === "week") and.push({ dueOn: { gte: viewer.today, lt: addDays(viewer.today, 7) } });
  if (filters.due === "none") and.push({ dueOn: null });
  // The owning team (H7 FR-12).
  if (filters.team) and.push({ teamId: filters.team === "none" ? null : filters.team });
  const query = filters.query?.trim().slice(0, QUERY_MAX);
  if (query) and.push({ title: { contains: query, mode: "insensitive" } });
  return { AND: and };
}

// What the list item needs from a task row.
export const TASK_LIST_SELECT = {
  id: true, workspaceId: true, number: true, title: true, status: true, priority: true, estimate: true, position: true,
  assigneeId: true, dueOn: true, decisionId: true, projectId: true, cycleId: true, createdAt: true, updatedAt: true,
} as const satisfies Prisma.TaskSelect;

export type TaskListRow = Prisma.TaskGetPayload<{ select: typeof TASK_LIST_SELECT }>;

type PullState = NonNullable<TaskListItem["pullRequest"]>;
// The state the row icon shows when a task has several pull requests.
const PULL_RANK: Record<PullState["state"], number> = { MERGED: 5, OPEN: 4, DRAFT: 3, CLOSED: 2, UNKNOWN: 1 };

function bestPull(current: PullState | undefined, next: PullState): PullState {
  if (!current) return next;
  const rank = (pull: PullState) => PULL_RANK[pull.state] * 2 + (pull.reviewRequested ? 1 : 0);
  return rank(next) > rank(current) ? next : current;
}

export async function toTaskListItems(db: Db, rows: readonly TaskListRow[]): Promise<TaskListItem[]> {
  if (!rows.length) return [];
  const ids = (pick: (row: TaskListRow) => string | null) => [...new Set(rows.map(pick).filter((id): id is string => Boolean(id)))];
  const assigneeIds = ids((row) => row.assigneeId);
  const workspaceIds = ids((row) => row.workspaceId);
  const decisionIds = ids((row) => row.decisionId);
  const projectIds = ids((row) => row.projectId);
  const cycleIds = ids((row) => row.cycleId);
  const [workspaces, users, members, decisions, projects, cycles, pulls] = await Promise.all([
    db.workspace.findMany({ where: { id: { in: workspaceIds } }, select: { id: true, taskPrefix: true } }),
    assigneeIds.length ? db.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true, username: true, avatarKey: true } }) : [],
    assigneeIds.length ? db.workspaceMember.findMany({ where: { ...fullMemberWhere(), workspaceId: { in: workspaceIds }, userId: { in: assigneeIds } }, select: { workspaceId: true, userId: true } }) : [],
    decisionIds.length ? db.decision.findMany({ where: { id: { in: decisionIds }, deletedAt: null }, select: { id: true, number: true, question: true, status: true } }) : [],
    projectIds.length ? db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true, icon: true } }) : [],
    cycleIds.length ? db.cycle.findMany({ where: { id: { in: cycleIds } }, select: { id: true, number: true } }) : [],
    db.gitHubLink.findMany({ where: { taskId: { in: rows.map((row) => row.id) }, kind: "PULL_REQUEST" }, select: { taskId: true, state: true, reviewRequested: true } }),
  ]);
  const prefix = new Map(workspaces.map((workspace) => [workspace.id, workspace.taskPrefix]));
  const user = new Map(users.map((row) => [row.id, row]));
  const membership = new Set(members.map((row) => `${row.workspaceId}:${row.userId}`));
  const decision = new Map(decisions.map((row) => [row.id, row]));
  const project = new Map(projects.map((row) => [row.id, row]));
  const cycle = new Map(cycles.map((row) => [row.id, row]));
  const pull = new Map<string, PullState>();
  for (const link of pulls) {
    if (link.taskId) pull.set(link.taskId, bestPull(pull.get(link.taskId), { state: link.state, reviewRequested: link.reviewRequested }));
  }
  return rows.map((row) => {
    const assignee = row.assigneeId ? user.get(row.assigneeId) : undefined;
    const linked = row.decisionId ? decision.get(row.decisionId) : undefined;
    const inProject = row.projectId ? project.get(row.projectId) : undefined;
    const inCycle = row.cycleId ? cycle.get(row.cycleId) : undefined;
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      key: formatKey(prefix.get(row.workspaceId) ?? "TASK", row.number),
      number: row.number,
      title: row.title,
      status: row.status,
      priority: row.priority,
      estimate: row.estimate,
      position: row.position,
      // A closed task keeps a member who left (FR-79): "Former member" once erased.
      assignee: row.assigneeId
        ? { id: row.assigneeId, label: assignee ? activityActorLabel(assignee) : "Former member", avatarKey: assignee?.avatarKey ?? null, member: membership.has(`${row.workspaceId}:${row.assigneeId}`) }
        : null,
      dueOn: row.dueOn,
      decision: linked ? { id: linked.id, number: linked.number, question: linked.question, status: linked.status } : null,
      project: inProject ? { id: inProject.id, name: inProject.name, icon: inProject.icon } : null,
      cycle: inCycle ? { id: inCycle.id, number: inCycle.number } : null,
      pullRequest: pull.get(row.id) ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}
