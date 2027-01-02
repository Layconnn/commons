import { Prisma } from "../../../app/generated/prisma/client";
import { prisma } from "../../db/prisma";
import { notificationService } from "../../services/notification.service";
import { ACTOR_SYSTEM } from "../../../lib/work/labels";
import { dueMoment } from "../../../lib/work/due";
import type { WorkSweepStep } from "./types";

// Due notifications (work FRD, FR-11; TDD, Background work): open tasks
// with an assignee whose due day is today in the assignee's zone, from
// 08:00 there, and dueNotifiedFor IS DISTINCT FROM dueOn, get one task_due
// event (dedupe task-due:<taskId>:<day>); then dueNotifiedFor is set, so the
// next run skips them. A due day already past in their zone is marked too,
// without a notification. Every zone's "today" falls within a day of UTC's,
// so only tasks due in that window are read (the partial due index).
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;

type Row = { id: string; workspaceId: string; assigneeId: string; dueOn: Date; timeZone: string | null };

export const tasksDue: WorkSweepStep = async (now, deadline) => {
  const from = new Date(now.getTime() - 2 * DAY_MS);
  const to = new Date(now.getTime() + DAY_MS);
  let count = 0;
  let after: { dueOn: Date; id: string } | null = null;
  for (;;) {
    if (Date.now() >= deadline) return { done: false, count };
    const rows: Row[] = await prisma.$queryRaw<Row[]>`
      SELECT t."id", t."workspaceId", t."assigneeId", t."dueOn", p."timeZone"
      FROM "Task" t
      LEFT JOIN "UserPreference" p ON p."userId" = t."assigneeId"
      WHERE t."status" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW')
        AND t."assigneeId" IS NOT NULL AND t."dueOn" IS NOT NULL
        AND t."dueOn" >= ${from} AND t."dueOn" <= ${to}
        AND t."dueNotifiedFor" IS DISTINCT FROM t."dueOn"
        ${after ? Prisma.sql`AND (t."dueOn", t."id") > (${after.dueOn}, ${after.id})` : Prisma.empty}
      ORDER BY t."dueOn", t."id"
      LIMIT ${BATCH}`;
    for (const row of rows) {
      const moment = dueMoment(row.dueOn, now, row.timeZone);
      if (moment === "wait") continue;
      const day = row.dueOn.toISOString().slice(0, 10);
      if (moment === "notify") {
        await notificationService.enqueueWorkEvent({
          kind: "task_due", requestId: `task-due:${row.id}:${day}`, actorUserId: null, actorLabel: ACTOR_SYSTEM,
          workspaceId: row.workspaceId, taskId: row.id, assigneeId: row.assigneeId, day,
        });
        count += 1;
      }
      // Only while the due date is still the one announced.
      await prisma.task.updateMany({ where: { id: row.id, dueOn: row.dueOn }, data: { dueNotifiedFor: row.dueOn } });
    }
    if (rows.length < BATCH) return { done: true, count };
    const last = rows.at(-1)!;
    after = { dueOn: last.dueOn, id: last.id };
  }
};
