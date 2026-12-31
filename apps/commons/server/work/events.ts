import { Prisma, type WorkEventKind } from "../../app/generated/prisma/client";

import { WORK_EVENT_BATCH, WORK_EVENT_MAX_ATTEMPTS } from "../../lib/work/limits";
import { prisma } from "../db/prisma";
import { withLiveChanges } from "../live/publish";
import { captureError } from "../observability/sentry";
import { actorDepth, actorRuleId, actorUserId, type WorkActor } from "./actor";
import { WorkEventDeferred } from "./deferred";
import { automationHandler } from "../automation/engine";
import { assignedNotificationHandler } from "./handlers/assigned";
import { deliveredNotificationHandler } from "./handlers/delivered";
import { whyCommentHandler } from "./handlers/why-comments";

type Tx = Prisma.TransactionClient;

// The work-event outbox (work TDD, Design overview; FRD FR-63, FR-66,
// NFR-11). A change a rule or a pull request comment can react to writes one
// WorkEvent in its own transaction, so an event exists exactly when its
// change committed. After the response, processWorkEvents runs the
// registered handlers (in after(), and the work sweep picks up leftovers).
// Events are claimed with FOR UPDATE SKIP LOCKED, so two processors never
// take the same one; a handler that throws is retried up to 5 times.

export type WorkEventPayload = Record<string, string | number | boolean | null>;

export type WorkEventInput = {
  workspaceId: string;
  kind: WorkEventKind;
  taskIds?: string[];
  decisionId?: string | null;
  cycleId?: string | null;
  linkId?: string | null;
  // Who caused it: a rule's change carries its depth and rule (FR-67).
  actor?: WorkActor;
  payload?: WorkEventPayload;
};

export type WorkEventRecord = {
  id: bigint;
  workspaceId: string;
  kind: WorkEventKind;
  taskIds: string[];
  decisionId: string | null;
  cycleId: string | null;
  linkId: string | null;
  actorId: string | null;
  ruleId: string | null;
  depth: number;
  payload: WorkEventPayload;
  attempts: number;
  createdAt: Date;
};

export type WorkEventHandler = (event: WorkEventRecord) => Promise<void>;

// H5 slots (work event handlers): work rows fill their own handler's body; the list is complete.
export const WORK_EVENT_HANDLERS: { name: string; handle: WorkEventHandler }[] = [
  { name: "deliveredNotification", handle: deliveredNotificationHandler },
  { name: "assignedNotification", handle: assignedNotificationHandler },
  { name: "whyComments", handle: whyCommentHandler },
  { name: "automations", handle: automationHandler },
];
// /H5 slots

// Writes one event in the caller's transaction and asks for processing after
// the response. Returns its id.
export async function recordWorkEvent(tx: Tx, event: WorkEventInput): Promise<bigint> {
  const actor = event.actor;
  const created = await tx.workEvent.create({
    data: {
      workspaceId: event.workspaceId,
      kind: event.kind,
      taskIds: event.taskIds ?? [],
      decisionId: event.decisionId ?? null,
      cycleId: event.cycleId ?? null,
      linkId: event.linkId ?? null,
      actorId: actor ? actorUserId(actor) : null,
      ruleId: actor ? actorRuleId(actor) : null,
      depth: actor ? actorDepth(actor) : 0,
      payload: event.payload ?? {},
    },
    select: { id: true },
  });
  scheduleWorkProcessing(event.workspaceId);
  return created.id;
}

// After the response (Next's after(), within the same invocation's time
// limit), at most one pending run per workspace on this instance. Outside a
// request nothing is scheduled: the sweep processes what is left. Tests swap
// the scheduler.
type WorkScheduler = (workspaceId: string, run: () => Promise<unknown>) => void;

let scheduler: WorkScheduler | null = null;
const pending = new Set<string>();
const PROCESS_BUDGET_MS = 20_000;

export function setWorkSchedulerForTests(next: WorkScheduler | null) {
  scheduler = next;
  pending.clear();
}

export function scheduleWorkProcessing(workspaceId: string): void {
  if (pending.has(workspaceId)) return;
  pending.add(workspaceId);
  const run = () => {
    pending.delete(workspaceId);
    return processWorkEvents(workspaceId, Date.now() + PROCESS_BUDGET_MS).catch((error) => captureError(error, { area: "work-events", workspaceId }));
  };
  if (scheduler) {
    scheduler(workspaceId, run);
    return;
  }
  void import("next/server")
    .then(({ after }) => after(run))
    // Outside a request (scripts, node tests): the sweep processes it.
    .catch(() => pending.delete(workspaceId));
}

type Row = {
  id: bigint; workspaceId: string; kind: WorkEventKind; taskIds: string[]; decisionId: string | null; cycleId: string | null;
  linkId: string | null; actorId: string | null; ruleId: string | null; depth: number; payload: unknown; attempts: number; createdAt: Date;
};

function toRecord(row: Row): WorkEventRecord {
  const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload) ? row.payload as WorkEventPayload : {};
  return { ...row, payload };
}

async function runHandlers(event: WorkEventRecord): Promise<void> {
  for (const handler of WORK_EVENT_HANDLERS) {
    // Each handler's notices publish when it finishes.
    await withLiveChanges(() => handler.handle(event));
  }
}

export type ProcessReport = { done: boolean; processed: number; failed: number };

// Processes unprocessed events in id order, WORK_EVENT_BATCH at a time, until
// none are left or the deadline (epoch milliseconds) passes. With a
// workspace, only its events; with olderThan, only events created before it
// (the sweep leaves fresh ones to their request's after()).
export async function processWorkEvents(
  workspaceId?: string,
  deadline = Date.now() + PROCESS_BUDGET_MS,
  options: { olderThan?: Date } = {},
): Promise<ProcessReport> {
  const report: ProcessReport = { done: true, processed: 0, failed: 0 };
  // An event that failed in this run waits for the next run to retry.
  const failedNow: bigint[] = [];
  for (;;) {
    if (Date.now() >= deadline) return { ...report, done: false };
    const filters = [Prisma.sql`"processedAt" IS NULL`];
    if (workspaceId) filters.push(Prisma.sql`"workspaceId" = ${workspaceId}`);
    if (options.olderThan) filters.push(Prisma.sql`"createdAt" < ${options.olderThan}`);
    if (failedNow.length) filters.push(Prisma.sql`"id" NOT IN (${Prisma.join(failedNow)})`);
    const claimed = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT "id", "workspaceId", "kind", "taskIds", "decisionId", "cycleId", "linkId", "actorId", "ruleId", "depth", "payload", "attempts", "createdAt"
        FROM "WorkEvent"
        WHERE ${Prisma.join(filters, " AND ")}
        ORDER BY "id"
        LIMIT ${WORK_EVENT_BATCH}
        FOR UPDATE SKIP LOCKED`;
      for (const row of rows) {
        const event = toRecord(row);
        try {
          await runHandlers(event);
          await tx.workEvent.update({ where: { id: row.id }, data: { processedAt: new Date(), attempts: { increment: 1 } } });
          report.processed += 1;
        } catch (error) {
          // A handler that asked to wait leaves the event as it is for a later run.
          if (error instanceof WorkEventDeferred) {
            failedNow.push(row.id);
            if (Date.now() >= deadline) break;
            continue;
          }
          const attempts = row.attempts + 1;
          // Given up after the last attempt: kept as processed for the record.
          const givenUp = attempts >= WORK_EVENT_MAX_ATTEMPTS;
          await tx.workEvent.update({ where: { id: row.id }, data: { attempts, ...(givenUp ? { processedAt: new Date() } : {}) } });
          report.failed += 1;
          failedNow.push(row.id);
          captureError(error, { area: "work-events", eventId: String(row.id), kind: row.kind, attempts, givenUp });
        }
        if (Date.now() >= deadline) break;
      }
      return rows.length;
    }, { maxWait: 10_000, timeout: 60_000 });
    if (claimed < WORK_EVENT_BATCH) return report;
  }
}

