import { Prisma } from "../../../app/generated/prisma/client";

import { isOverdue } from "../../../lib/work/overdue";
import { OPEN_STATUSES } from "../../../lib/work/statuses";
import { prisma } from "../../db/prisma";
import { SYSTEM_ACTOR } from "../actor";
import { recordWorkEvent } from "../events";
import type { WorkSweepStep } from "./types";

// The "task overdue" trigger (work FRD, FR-63; TDD, Automations): open tasks
// whose dueOn is before today (in the assignee's zone, UTC when unassigned)
// and whose overdueEventFor IS DISTINCT FROM dueOn get one TASK_OVERDUE work
// event, and overdueEventFor is set in the same transaction. Once per task
// per due date however often the sweep runs (NFR-11); a new due date can
// become overdue again. Commons is the actor, so rules run at depth 0.

const BATCH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

type Candidate = { id: string; workspaceId: string; dueOn: Date; decisionId: string | null; timeZone: string | null };

export const overdueEvents: WorkSweepStep = async (now, deadline) => {
  // No zone is more than a day ahead of UTC: tasks due after today (UTC) cannot be overdue anywhere.
  const horizon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY_MS);
  const open = Prisma.join([...OPEN_STATUSES]);
  let cursor = "";
  let count = 0;
  for (;;) {
    if (Date.now() >= deadline) return { done: false, count };
    const rows = await prisma.$queryRaw<Candidate[]>`
      SELECT t."id", t."workspaceId", t."dueOn", t."decisionId", p."timeZone"
      FROM "Task" t
      LEFT JOIN "UserPreference" p ON p."userId" = t."assigneeId"
      WHERE t."status"::text IN (${open})
        AND t."dueOn" IS NOT NULL AND t."dueOn" < ${horizon}
        AND t."overdueEventFor" IS DISTINCT FROM t."dueOn"
        AND t."id" > ${cursor}
      ORDER BY t."id"
      LIMIT ${BATCH}`;
    for (const row of rows) {
      if (!isOverdue(row.dueOn, now, row.timeZone)) continue;
      const written = await prisma.$transaction(async (tx) => {
        // Only if nothing changed since the read (a new due date, closed, already written).
        const claimed = await tx.$executeRaw`
          UPDATE "Task" SET "overdueEventFor" = "dueOn"
          WHERE "id" = ${row.id} AND "dueOn" = ${row.dueOn} AND "overdueEventFor" IS DISTINCT FROM "dueOn"
            AND "status"::text IN (${open})`;
        if (!claimed) return false;
        await recordWorkEvent(tx, {
          workspaceId: row.workspaceId, kind: "TASK_OVERDUE", taskIds: [row.id], decisionId: row.decisionId,
          actor: SYSTEM_ACTOR, payload: { dueOn: row.dueOn.toISOString().slice(0, 10) },
        });
        return true;
      });
      if (written) count += 1;
      if (Date.now() >= deadline) return { done: false, count };
    }
    if (rows.length < BATCH) return { done: true, count };
    cursor = rows.at(-1)!.id;
  }
};
