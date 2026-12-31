import type { TaskHistoryItem } from "@repo/validators/task";

import type { Prisma } from "../../app/generated/prisma/client";
import { ACTOR_GITHUB, ACTOR_SYSTEM } from "../../lib/work/labels";
import { prisma } from "../db/prisma";
import { requireTask } from "../work/work.access";

// A task's history (work FRD, F3.4, FR-16; TDD, APIs task.history): one line
// per TaskEvent, written by applyTaskChanges for every field change, by the
// GitHub rows for links, and by rules (createAsRule's "comment"). History is
// never edited, so lines keep the actor label and the values they were
// written with. Newest first, 100 at a time; the cursor is the last id.
//
// Live: task.changed and task.comments refetch it (lib/live/rules.ts).

export const HISTORY_PAGE = 100;

const eventSelect = {
  id: true, actorId: true, actorLabel: true, ruleId: true, field: true, fromValue: true, toValue: true, createdAt: true,
} satisfies Prisma.TaskEventSelect;

type EventRow = Prisma.TaskEventGetPayload<{ select: typeof eventSelect }>;

// Rules carry their id, members theirs; GitHub and Commons have neither. A
// member erased later keeps the line with "Former member" (FR-80).
export function historyActorKind(row: Pick<EventRow, "actorId" | "actorLabel" | "ruleId">): TaskHistoryItem["actor"]["kind"] {
  if (row.ruleId) return "rule";
  if (row.actorId) return "member";
  if (row.actorLabel === ACTOR_GITHUB) return "github";
  if (row.actorLabel === ACTOR_SYSTEM) return "system";
  return "member";
}

export function historyItem(row: EventRow): TaskHistoryItem {
  return {
    id: row.id,
    field: row.field,
    from: row.fromValue,
    to: row.toValue,
    actor: { id: row.actorId, label: row.actorLabel, ruleId: row.ruleId, kind: historyActorKind(row) },
    at: row.createdAt,
  };
}

export const taskHistoryService = {
  async history(userId: string, input: { workspaceId: string; taskId: string; cursor?: string }): Promise<{ items: TaskHistoryItem[]; nextCursor: string | null }> {
    const { task } = await requireTask(prisma, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
    const cursor = input.cursor
      ? await prisma.taskEvent.findFirst({ where: { id: input.cursor, taskId: task.id }, select: { id: true } })
      : null;
    const rows = await prisma.taskEvent.findMany({
      where: { taskId: task.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: HISTORY_PAGE + 1,
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      select: eventSelect,
    });
    const page = rows.slice(0, HISTORY_PAGE);
    return { items: page.map(historyItem), nextCursor: rows.length > HISTORY_PAGE ? page[page.length - 1]!.id : null };
  },
};
