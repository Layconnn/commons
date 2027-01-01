import type { BoardColumn, BoardResult, MoveTaskInput, TaskBoardInput, TaskFilters, TaskListItem } from "@repo/validators/task";
import { Prisma } from "../../app/generated/prisma/client";

import { cardValue, columnKey, columnLabel } from "../../lib/work/board";
import { formatKey } from "../../lib/work/keys";
import { MAX_BOARD } from "../../lib/work/limits";
import { OPEN_STATUSES, PRIORITY_ORDER, boardStatuses } from "../../lib/work/statuses";
import { positionBetween } from "../../lib/pages/order";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import type { WorkActor } from "../work/actor";
import { applyTaskChanges, emitTaskChanged, type TaskChanges } from "../work/task-write";
import { requireTask, requireWorkMember } from "../work/work.access";
import { memberLabel } from "./activity.service";
import { fullMemberWhere } from "../enterprise/membership";

type Tx = Prisma.TransactionClient;

// The board (work TDD, "List and board"; FRD F9, FR-35 to FR-37): up to 500
// cards for the filters, grouped in memory into one column per value of the
// grouped field, in manual order; and task.move, which sets the grouped
// field through applyTaskChanges (history, work events, delivery, notices)
// and, under manual order, a new fractional position between the card's new
// neighbours. A move changes only the moved task, so two members moving
// different cards never conflict, and two moves to the same spot end in the
// same order for both (position, then id).

// The fields a card shows (F9.2), as task.board and the project page read them.
export const TASK_CARD_SELECT = {
  id: true, workspaceId: true, number: true, title: true, status: true, priority: true, estimate: true, position: true,
  dueOn: true, createdAt: true, updatedAt: true,
  assignee: { select: { id: true, name: true, username: true, avatarKey: true } },
  decision: { select: { id: true, number: true, question: true, status: true } },
  project: { select: { id: true, name: true, icon: true } },
  cycle: { select: { id: true, number: true } },
} as const satisfies Prisma.TaskSelect;

type CardRow = Prisma.TaskGetPayload<{ select: typeof TASK_CARD_SELECT }>;

const label = (user: { name: string | null; username: string }) => user.name?.trim() || user.username;
const startOfDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const DAY = 24 * 60 * 60 * 1000;

// The task filters of F2 as a Prisma condition (FR-5), for the board.
export function boardWhere(workspaceId: string, viewerId: string, filters: TaskFilters, showCanceled: boolean, now = new Date()): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [{ workspaceId }];
  if (filters.statuses?.length) and.push({ status: { in: filters.statuses } });
  if (!showCanceled) and.push({ status: { not: "CANCELED" } });
  if (filters.assignee) and.push({ assigneeId: filters.assignee === "me" ? viewerId : filters.assignee === "none" ? null : filters.assignee });
  if (filters.priorities?.length) and.push({ priority: { in: filters.priorities } });
  if (filters.decision) and.push({ decisionId: filters.decision === "none" ? null : filters.decision });
  if (filters.project) and.push({ projectId: filters.project === "none" ? null : filters.project });
  if (filters.cycle) {
    and.push(filters.cycle === "none" ? { cycleId: null }
      : filters.cycle === "current" ? { cycle: { startedAt: { not: null }, completedAt: null } }
        : { cycleId: filters.cycle });
  }
  if (filters.due) {
    const today = startOfDay(now);
    if (filters.due === "none") and.push({ dueOn: null });
    if (filters.due === "overdue") and.push({ dueOn: { lt: today }, status: { in: [...OPEN_STATUSES] } });
    if (filters.due === "week") and.push({ dueOn: { gte: today, lt: new Date(today.getTime() + 7 * DAY) } });
  }
  const query = filters.query?.trim();
  if (query) {
    const number = /^(?:[a-z][a-z0-9]{1,4}-)?(\d{1,6})$/i.exec(query)?.[1];
    and.push({ OR: [{ title: { contains: query, mode: "insensitive" } }, ...(number ? [{ number: Number(number) }] : [])] });
  }
  return { AND: and };
}

// Pull request state for the card icon (F2.2): merged, then in review, open,
// draft, closed, unknown.
const PR_RANK = { MERGED: 0, OPEN: 2, DRAFT: 3, CLOSED: 4, UNKNOWN: 5 } as const;
const prRank = (link: { state: keyof typeof PR_RANK; reviewRequested: boolean }) => PR_RANK[link.state] - (link.state === "OPEN" && link.reviewRequested ? 1 : 0);

async function pullRequests(db: Pick<Tx, "gitHubLink">, taskIds: string[]) {
  const best = new Map<string, TaskListItem["pullRequest"]>();
  if (!taskIds.length) return best;
  const links = await db.gitHubLink.findMany({ where: { taskId: { in: taskIds }, kind: "PULL_REQUEST" }, select: { taskId: true, state: true, reviewRequested: true } });
  for (const link of links) {
    if (!link.taskId) continue;
    const current = best.get(link.taskId);
    if (!current || prRank(link) < prRank(current)) best.set(link.taskId, { state: link.state, reviewRequested: link.reviewRequested });
  }
  return best;
}

// Cards as TaskListItems: keys from the workspace prefix, assignees marked
// when they are no longer members, and the pull request state.
export async function toCards(db: Pick<Tx, "gitHubLink" | "workspaceMember">, prefix: string | null, rows: CardRow[]): Promise<TaskListItem[]> {
  const assigneeIds = [...new Set(rows.map((row) => row.assignee?.id).filter((id): id is string => Boolean(id)))];
  const workspaceId = rows[0]?.workspaceId;
  const [prs, members] = await Promise.all([
    pullRequests(db, rows.map((row) => row.id)),
    workspaceId && assigneeIds.length
      ? db.workspaceMember.findMany({ where: { ...fullMemberWhere(workspaceId), userId: { in: assigneeIds } }, select: { userId: true } })
      : [],
  ]);
  const current = new Set(members.map((member) => member.userId));
  return rows.map((row) => ({
    id: row.id,
    workspaceId: row.workspaceId,
    key: formatKey(prefix ?? "TASK", row.number),
    number: row.number,
    title: row.title,
    status: row.status,
    priority: row.priority,
    estimate: row.estimate,
    position: row.position,
    assignee: row.assignee ? { id: row.assignee.id, label: label(row.assignee), avatarKey: row.assignee.avatarKey, member: current.has(row.assignee.id) } : null,
    dueOn: row.dueOn,
    decision: row.decision,
    project: row.project,
    cycle: row.cycle,
    pullRequest: prs.get(row.id) ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

export const taskBoardService = {
  async board(userId: string, input: TaskBoardInput): Promise<BoardResult> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const where = boardWhere(input.workspaceId, userId, input.filters, input.showCanceled);
    const [workspace, rows, members] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: input.workspaceId }, select: { taskPrefix: true } }),
      prisma.task.findMany({ where, select: TASK_CARD_SELECT, orderBy: [{ position: "asc" }, { id: "asc" }], take: MAX_BOARD + 1 }),
      input.group === "assignee"
        ? prisma.workspaceMember.findMany({ where: fullMemberWhere(input.workspaceId), select: { user: { select: { id: true, name: true, username: true, avatarKey: true } } } })
        : [],
    ]);
    const truncated = rows.length > MAX_BOARD;
    const cards = await toCards(prisma, workspace.taskPrefix, rows.slice(0, MAX_BOARD));

    // Counts for the whole filter, so a column cut off at 500 says so.
    const counts = new Map<string, number>();
    if (truncated) {
      const field = input.group === "assignee" ? "assigneeId" : input.group;
      const grouped = await prisma.task.groupBy({ by: [field] as ["status"], where, _count: { _all: true } });
      for (const row of grouped as unknown as (Record<string, string | null> & { _count: { _all: number } })[]) counts.set(columnKey(row[field] ?? null), row._count._all);
    }

    const names = new Map(members.map(({ user }) => [user.id, label(user)]));
    const values: (string | null)[] = input.group === "status" ? [...boardStatuses(input.showCanceled)]
      : input.group === "priority" ? [...PRIORITY_ORDER]
        : [...[...names].sort((a, b) => a[1].localeCompare(b[1])).map(([id]) => id), null];
    // Former members still holding cards get a column of their own.
    for (const card of cards) {
      const value = cardValue(card, input.group);
      if (!values.includes(value)) values.splice(values.length - 1, 0, value);
      if (value && card.assignee && !names.has(value)) names.set(value, card.assignee.label);
    }
    const columns: BoardColumn[] = values.map((value) => {
      const inColumn = cards.filter((card) => cardValue(card, input.group) === value);
      const count = counts.get(columnKey(value)) ?? inColumn.length;
      return { value, label: columnLabel(input.group, value, names), count, cards: inColumn, more: count > inColumn.length };
    });
    return { group: input.group, columns, truncated };
  },

  async move(userId: string, input: MoveTaskInput): Promise<{ ok: true }> {
    return prisma.$transaction(async (tx) => {
      const { task } = await requireTask(tx, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
      const actor: WorkActor = { kind: "member", userId, label: await memberLabel(tx, userId) };
      const changes: TaskChanges = {};
      if (input.status !== undefined) changes.status = input.status;
      if (input.priority !== undefined) changes.priority = input.priority;
      if (input.assigneeId !== undefined) changes.assigneeId = input.assigneeId;
      const result = await applyTaskChanges(tx, task, changes, actor);

      const reorder = typeof input.beforeId === "string" || typeof input.afterId === "string";
      if (reorder) {
        const position = await positionFor(tx, task.workspaceId, task.id, input.beforeId ?? null, input.afterId ?? null);
        await tx.task.update({ where: { id: task.id }, data: { position } });
        // A reorder alone writes no history; the board still follows it.
        if (!result.changed.length) emitTaskChanged(task, result.task, actor);
      }
      return { ok: true as const };
    });
  },
};

// A position between the card's new neighbours (FR-37). Moves in one
// workspace take turns on an advisory lock, so two members dropping cards
// at the same spot get different keys instead of a tie. Neighbours from
// another workspace, or the moved card itself, are ignored.
async function positionFor(tx: Tx, workspaceId: string, taskId: string, beforeId: string | null, afterId: string | null): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`board:${workspaceId}`}))`;
  const ids = [beforeId, afterId].filter((id): id is string => Boolean(id) && id !== taskId);
  const rows = ids.length ? await tx.task.findMany({ where: { id: { in: ids }, workspaceId }, select: { id: true, position: true } }) : [];
  const positionOf = (id: string | null) => rows.find((row) => row.id === id)?.position ?? null;
  const before = positionOf(beforeId);
  let after = positionOf(afterId);
  // A stale board can name neighbours out of order: then go just after the
  // card above, before whatever follows it in the workspace.
  if (before !== null && after !== null && before >= after) {
    const next = await tx.task.findFirst({ where: { workspaceId, position: { gt: before } }, orderBy: { position: "asc" }, select: { position: true } });
    after = next?.position ?? null;
  }
  try {
    let position = positionBetween(before, after);
    // Never share a key with another task: step towards the card below.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const taken = await tx.task.findFirst({ where: { workspaceId, position, id: { not: taskId } }, select: { id: true } });
      if (!taken) return position;
      position = positionBetween(position, after);
    }
    return position;
  } catch {
    throw new AppError("CONFLICT", "The board changed while you moved this card. Try again.");
  }
}
