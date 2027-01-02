import type { Prisma } from "../../app/generated/prisma/client";

import { OPEN_STATUSES } from "../../lib/work/statuses";
import { emitLive } from "../live/publish";
import { SYSTEM_ACTOR } from "./actor";
import { applyTaskChanges, TASK_WRITE_SELECT } from "./task-write";

type Tx = Prisma.TransactionClient;

// Work when a member leaves a workspace or is removed (work FRD, FR-79):
// they are unassigned from its open tasks (history "Unassigned: left the
// workspace", by Commons) and stop leading its projects. Closed tasks keep
// them as assignee; their comments stay; rules they created keep running.
// Called inside the leave and remove transactions, beside afterMemberLeft and
// pagesAfterMemberLeft.
export async function workAfterMemberLeft(tx: Tx, workspaceId: string, userId: string): Promise<{ tasks: number; projects: number }> {
  const open = await tx.task.findMany({
    where: { workspaceId, assigneeId: userId, status: { in: [...OPEN_STATUSES] } },
    select: TASK_WRITE_SELECT,
    orderBy: { number: "asc" },
  });
  for (const task of open) {
    await applyTaskChanges(tx, task, { assigneeId: null }, SYSTEM_ACTOR, { unassignReason: "left" });
  }
  const led = await tx.project.findMany({ where: { workspaceId, leadId: userId }, select: { id: true } });
  if (led.length) {
    await tx.project.updateMany({ where: { id: { in: led.map((project) => project.id) } }, data: { leadId: null } });
    for (const project of led) emitLive({ k: "project.changed", w: workspaceId, j: project.id });
  }
  return { tasks: open.length, projects: led.length };
}
