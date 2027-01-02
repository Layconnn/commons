import type { ImportItemInput } from "@repo/validators/enterprise";
import { Prisma } from "../../app/generated/prisma/client";

import { statusFromText } from "../../lib/imports/task-fields";
import { positionsBetween } from "../../lib/pages/order";
import { formatKey, proposePrefix } from "../../lib/work/keys";
import { fullMemberWhere } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { recomputeDelivery } from "../work/delivery";
import { statusTimestamps } from "../work/task-write";
import { importedId } from "./ids";
import { cleanText, cleanTitle, type ImportTarget, type Written } from "./import-pages";

// A batch of CSV rows as tasks (H7 TDD, Imports; FRD FR-51), written as
// taskService.create writes one, in bulk. An import is one event in the feed
// (FR-54): its tasks write a "created" history line each, but no activity and
// no work events, so nobody is notified 500 times and no rule runs on them.

type Tx = Prisma.TransactionClient;
type TaskItem = Extract<ImportItemInput, { type: "task" }>;

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 20_000;

// How many names in the batch matched nobody and nothing here.
export type Unmatched = Record<"assignee" | "team" | "decision", number>;

// Who, which team and which decision the batch's words name; anything that
// names nobody here is left empty.
async function lookups(tx: Tx, workspaceId: string, items: readonly TaskItem[]) {
  const words = (pick: (item: TaskItem) => string | undefined, strip = false) => [...new Set(items.map((item) => (pick(item) ?? "").trim().toLowerCase().replace(strip ? /^@/ : /^$/, "")).filter(Boolean))];
  const people = words((item) => item.assignee, true);
  const handles = words((item) => item.team, true);
  const numbers = [...new Set(items.map((item) => item.decisionNumber).filter((number): number is number => number !== undefined))];
  const [members, teams, decisions] = await Promise.all([
    people.length ? tx.workspaceMember.findMany({
      where: { ...fullMemberWhere(workspaceId), user: { OR: people.flatMap((word) => [{ username: { equals: word, mode: "insensitive" as const } }, { email: { equals: word, mode: "insensitive" as const } }]) } },
      select: { userId: true, user: { select: { username: true, email: true } } },
    }) : [],
    handles.length ? tx.team.findMany({ where: { workspaceId, archivedAt: null, handle: { in: handles } }, select: { id: true, handle: true } }) : [],
    numbers.length ? tx.decision.findMany({ where: { workspaceId, deletedAt: null, number: { in: numbers } }, select: { id: true, number: true } }) : [],
  ]);
  const byPerson = new Map(members.flatMap((member) => [[member.user.email.toLowerCase(), member.userId] as const, [member.user.username.toLowerCase(), member.userId] as const]));
  const byHandle = new Map(teams.map((team) => [team.handle, team.id]));
  const byNumber = new Map(decisions.map((decision) => [decision.number, decision.id]));
  const word = (value: string | undefined) => (value ?? "").trim().toLowerCase().replace(/^@/, "");
  return {
    assignee: (item: TaskItem) => byPerson.get(word(item.assignee)) ?? null,
    team: (item: TaskItem) => byHandle.get(word(item.team)) ?? null,
    decision: (item: TaskItem) => (item.decisionNumber ? byNumber.get(item.decisionNumber) ?? null : null),
  };
}

function dayOf(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? date : null;
}

// n task numbers in a row; the counter stays locked until the batch commits.
async function takeNumbers(tx: Tx, workspaceId: string, n: number): Promise<{ first: number; prefix: string }> {
  const workspace = await tx.workspace.findUnique({ where: { id: workspaceId }, select: { name: true, taskPrefix: true } });
  if (!workspace) throw new AppError("NOT_FOUND", "Workspace not found.");
  const [row] = await tx.$queryRaw<{ taskCounter: number; taskPrefix: string }[]>`
    UPDATE "Workspace" SET "taskCounter" = "taskCounter" + ${n}::int, "taskPrefix" = coalesce("taskPrefix", ${workspace.taskPrefix ?? proposePrefix(workspace.name)})
    WHERE "id" = ${workspaceId} RETURNING "taskCounter", "taskPrefix"`;
  return { first: row!.taskCounter - n + 1, prefix: row!.taskPrefix };
}

export async function writeTasks(tx: Tx, target: ImportTarget, items: TaskItem[]): Promise<{ written: Written[]; unmatched: Unmatched }> {
  if (!items.length) return { written: [], unmatched: { assignee: 0, team: 0, decision: 0 } };
  const named = await lookups(tx, target.workspaceId, items);
  const now = new Date();
  const { first, prefix } = await takeNumbers(tx, target.workspaceId, items.length);
  const rows = items.map((item, index) => {
    const status = statusFromText(item.status) ?? "TODO";
    return {
      id: importedId(target.jobId, item.sourceKey), workspaceId: target.workspaceId, number: first + index,
      title: cleanTitle(item.title, TITLE_MAX) || "Untitled", description: cleanText(item.description ?? "").slice(0, DESCRIPTION_MAX).toWellFormed(), status, position: "",
      assigneeId: named.assignee(item), dueOn: dayOf(item.due), decisionId: named.decision(item), teamId: named.team(item),
      createdById: target.userId, createdByLabel: target.label, importJobId: target.jobId,
      ...statusTimestamps({ status: "TODO", startedAt: null, completedAt: null, canceledAt: null }, status, now),
    };
  });
  // At the end of each status column, in the file's order (work FR-37).
  for (const status of new Set(rows.map((row) => row.status))) {
    const column = rows.filter((row) => row.status === status);
    const last = await tx.task.findFirst({ where: { workspaceId: target.workspaceId, status }, orderBy: [{ position: "desc" }], select: { position: true } });
    const positions = positionsBetween(last?.position ?? null, null, column.length);
    column.forEach((row, index) => { row.position = positions[index]!; });
  }
  await tx.task.createMany({ data: rows });
  await tx.taskEvent.createMany({
    data: rows.map((row) => ({
      workspaceId: target.workspaceId, taskId: row.id, actorId: target.userId, actorLabel: target.label, field: "created",
      toValue: { key: formatKey(prefix, row.number), title: row.title }, createdAt: now,
    })),
  });
  const actor = { kind: "member" as const, userId: target.userId, label: target.label };
  // Sorted, so two batches never wait for each other's decisions.
  for (const decisionId of [...new Set(rows.map((row) => row.decisionId).filter((id): id is string => id !== null))].sort()) {
    await recomputeDelivery(tx, decisionId, actor);
    emitLive({ k: "task.changed", w: target.workspaceId, x: decisionId, by: target.userId });
  }
  for (const userId of new Set(rows.map((row) => row.assigneeId).filter((id): id is string => id !== null))) emitLive({ k: "tasks.mine", u: userId, by: target.userId });

  const count = (wanted: (item: TaskItem) => unknown, found: (item: TaskItem) => string | null) => items.filter((item) => wanted(item) && !found(item)).length;
  const unmatched: Unmatched = { assignee: count((item) => item.assignee, named.assignee), team: count((item) => item.team, named.team), decision: count((item) => item.decisionNumber, named.decision) };
  return { written: rows.map((row, index) => ({ sourceKey: items[index]!.sourceKey, kind: "task" as const, refId: row.id })), unmatched };
}
