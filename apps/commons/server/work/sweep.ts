import { DELIVERY_RETENTION_DAYS, EVENT_RETENTION_DAYS, RUN_RETENTION_DAYS, WORK_EVENT_STALE_MS } from "../../lib/work/limits";
import { prisma } from "../db/prisma";
import { captureError } from "../observability/sentry";
import { processWorkEvents } from "./events";
import { overdueEvents } from "./sweep-steps/overdue-events";
import { runCycles } from "./sweep-steps/run-cycles";
import { tasksDue } from "./sweep-steps/tasks-due";
import type { WorkSweepStep } from "./sweep-steps/types";

// The work sweep (work TDD, Background work; FRD FR-11, FR-39, FR-63, FR-66,
// NFR-11, NFR-13), every 10 minutes from .github/workflows/work-sweep.yml
// through /api/work/sweep. It processes work events no request processed,
// prunes old events, runs and webhook deliveries, then runs each row's step.
// Every part is safe to repeat. Work stops at the deadline; done: false asks
// the workflow to call again.

const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNE_BATCH = 1000;

// H5 slots (sweep steps): work rows fill their own step's body; the list is complete.
const STEPS: { name: string; run: WorkSweepStep }[] = [
  { name: "tasksDue", run: tasksDue },
  { name: "runCycles", run: runCycles },
  { name: "overdueEvents", run: overdueEvents },
];
// /H5 slots

export type WorkSweepReport = { done: boolean; events: number; pruned: number; steps: Record<string, number> };

async function prune(now: Date): Promise<{ count: number; done: boolean }> {
  const day = (days: number) => new Date(now.getTime() - days * DAY_MS);
  // Bounded deletes so one run never holds a long lock.
  const [events, runs, deliveries] = await Promise.all([
    prisma.$executeRaw`DELETE FROM "WorkEvent" WHERE "id" IN (
      SELECT "id" FROM "WorkEvent" WHERE "processedAt" IS NOT NULL AND "processedAt" < ${day(EVENT_RETENTION_DAYS)} LIMIT ${PRUNE_BATCH})`,
    prisma.$executeRaw`DELETE FROM "AutomationRun" WHERE "id" IN (
      SELECT "id" FROM "AutomationRun" WHERE "createdAt" < ${day(RUN_RETENTION_DAYS)} LIMIT ${PRUNE_BATCH})`,
    prisma.$executeRaw`DELETE FROM "GitHubDelivery" WHERE "id" IN (
      SELECT "id" FROM "GitHubDelivery" WHERE "receivedAt" < ${day(DELIVERY_RETENTION_DAYS)} LIMIT ${PRUNE_BATCH})`,
  ]);
  return { count: events + runs + deliveries, done: events < PRUNE_BATCH && runs < PRUNE_BATCH && deliveries < PRUNE_BATCH };
}

export async function runWorkSweep(now: Date, deadline: number): Promise<WorkSweepReport> {
  const report: WorkSweepReport = { done: true, events: 0, pruned: 0, steps: {} };
  const outOfTime = () => Date.now() >= deadline;

  // Events whose request's after() never ran or failed.
  try {
    const processed = await processWorkEvents(undefined, deadline, { olderThan: new Date(now.getTime() - WORK_EVENT_STALE_MS) });
    report.events = processed.processed;
    if (!processed.done) return { ...report, done: false };
  } catch (error) {
    captureError(error, { area: "work-sweep", step: "events" });
    report.done = false;
  }

  if (outOfTime()) return { ...report, done: false };
  try {
    const pruned = await prune(now);
    report.pruned = pruned.count;
    if (!pruned.done) report.done = false;
  } catch (error) {
    captureError(error, { area: "work-sweep", step: "prune" });
    report.done = false;
  }

  for (const step of STEPS) {
    if (outOfTime()) return { ...report, done: false };
    try {
      const result = await step.run(now, deadline);
      report.steps[step.name] = result.count;
      if (!result.done) report.done = false;
    } catch (error) {
      captureError(error, { area: "work-sweep", step: step.name });
      report.done = false;
    }
  }
  return report;
}
