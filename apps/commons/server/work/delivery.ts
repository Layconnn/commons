import { TASK_STATUSES, type DeliverySummary, type TaskStatusValue } from "@repo/validators/task";
import type { Prisma, PrismaClient } from "../../app/generated/prisma/client";

import { formatKey } from "../../lib/work/keys";
import { recordActivity } from "../services/activity.service";
import { lockDecision } from "../services/decision-record";
import { activityActor, type WorkActor } from "./actor";
import { recordWorkEvent } from "./events";

type Tx = Prisma.TransactionClient;
type Reader = Pick<PrismaClient, "task"> | Pick<Tx, "task">;

// Decision delivery (work FRD, FR-21 to FR-23): computed from the tasks that
// serve a decision. Lists use one grouped count for a page of decisions;
// Decision.deliveredAt is the only stored state, set and cleared by
// recomputeDelivery in every transaction that changes a task's status or
// decision.

export type DeliveryCounts = Omit<DeliverySummary, "delivered" | "deliveredAt">;

function emptyByStatus(): Record<TaskStatusValue, number> {
  return Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as Record<TaskStatusValue, number>;
}

export function emptyCounts(): DeliveryCounts {
  return { total: 0, done: 0, canceled: 0, byStatus: emptyByStatus() };
}

// FR-23: at least one task Done and every task Done or Canceled.
export function isDelivered(counts: Pick<DeliveryCounts, "total" | "done" | "canceled">): boolean {
  return counts.done >= 1 && counts.done + counts.canceled === counts.total;
}

// One groupBy on (decisionId, status) for any number of decisions; every id
// asked for has an entry, zero when no task serves it.
export async function deliveryCounts(db: Reader, decisionIds: readonly string[]): Promise<Map<string, DeliveryCounts>> {
  const ids = [...new Set(decisionIds)];
  const counts = new Map(ids.map((id) => [id, emptyCounts()]));
  if (!ids.length) return counts;
  const rows = await (db.task as Tx["task"]).groupBy({
    by: ["decisionId", "status"],
    where: { decisionId: { in: ids } },
    _count: { _all: true },
  });
  for (const row of rows) {
    if (!row.decisionId) continue;
    const entry = counts.get(row.decisionId);
    if (!entry) continue;
    const count = row._count._all;
    entry.byStatus[row.status] += count;
    entry.total += count;
    if (row.status === "DONE") entry.done += count;
    if (row.status === "CANCELED") entry.canceled += count;
  }
  return counts;
}

export type DeliveryChange = "delivered" | "cleared" | null;

// Sets deliveredAt when the decision becomes delivered (writing the
// DECISION_DELIVERED activity and work event; the work event's handler asks
// for the owner's notification after commit) and clears it when a task
// reopens or a new open task arrives (no notification). Decided decisions
// only: a proposal is never delivered, and a superseded decision keeps what
// it had when it was replaced. Holds the decision row (lockDecision), so two
// task changes cannot both deliver. Emits no notice itself: the DECISION_
// DELIVERED activity becomes decision.edited, and the caller's task.changed
// carries the decision for a clear.
export async function recomputeDelivery(tx: Tx, decisionId: string, actor: WorkActor): Promise<DeliveryChange> {
  const found = await tx.decision.findUnique({ where: { id: decisionId }, select: { workspaceId: true } });
  if (!found) return null;
  await lockDecision(tx, found.workspaceId, decisionId);
  const decision = await tx.decision.findUnique({
    where: { id: decisionId },
    select: { id: true, workspaceId: true, number: true, question: true, status: true, deliveredAt: true, deletedAt: true },
  });
  if (!decision || decision.status === "SUPERSEDED") return null;
  const counts = (await deliveryCounts(tx, [decisionId])).get(decisionId) ?? emptyCounts();
  const delivered = decision.status === "DECIDED" && !decision.deletedAt && isDelivered(counts);

  if (delivered && !decision.deliveredAt) {
    const deliveredAt = new Date();
    await tx.decision.update({ where: { id: decisionId }, data: { deliveredAt } });
    await recordActivity(tx, {
      workspaceId: decision.workspaceId,
      ...activityActor(actor),
      kind: "DECISION_DELIVERED",
      subjectType: "DECISION",
      subjectId: decisionId,
      summary: { question: decision.question, number: decision.number, done: counts.done, total: counts.total },
    });
    await recordWorkEvent(tx, {
      workspaceId: decision.workspaceId,
      kind: "DECISION_DELIVERED",
      decisionId,
      actor,
      payload: { deliveredAt: deliveredAt.toISOString() },
    });
    return "delivered";
  }
  if (!delivered && decision.deliveredAt) {
    await tx.decision.update({ where: { id: decisionId }, data: { deliveredAt: null } });
    return "cleared";
  }
  return null;
}

// "Decision 7" or "COM-42" for subjects in summaries and run logs.
export const decisionLabel = (number: number | null) => (number ? `Decision ${number}` : "A decision");
export const taskLabel = (prefix: string | null, number: number) => formatKey(prefix ?? "TASK", number);
