import type { Prisma } from "../../app/generated/prisma/client";

import { OPEN_STATUSES, STARTED_STATUSES } from "../../lib/work/statuses";
import { emitLive } from "../live/publish";
import { recordActivity } from "../services/activity.service";
import { activityActor, SYSTEM_ACTOR, type WorkActor } from "./actor";
import { computeCycleReport, freezeReport, REPORT_CYCLE_SELECT, type ReportCycle } from "./cycle-report";
import { cycleEnd, mostRecentStart, zoneDay, type CycleConfig } from "./cycles";
import { recordWorkEvent } from "./events";
import { applyTaskChanges, TASK_WRITE_SELECT } from "./task-write";

type Tx = Prisma.TransactionClient;

// Cycle transitions (work TDD, Cycles; FRD FR-38, FR-39, FR-41, FR-42,
// FR-46, FR-63, FR-76), shared by the work sweep (runCycles) and the
// settings service (turning on and off). Every function runs in the
// caller's transaction under lockCycles, and checks state before it acts,
// so running it twice has one effect (NFR-11).

export const CYCLE_WORKSPACE_SELECT = {
  id: true, cyclesEnabled: true, cycleWeeks: true, cycleStartDay: true, cycleTimeZone: true, cycleRollover: true,
} as const satisfies Prisma.WorkspaceSelect;

export type CycleWorkspace = Prisma.WorkspaceGetPayload<{ select: typeof CYCLE_WORKSPACE_SELECT }>;

// Cycle work can roll a few hundred tasks over in one transaction.
export const CYCLE_TX = { timeout: 60_000, maxWait: 15_000 } as const;
// The current cycle and two upcoming ones (FR-38, FR-39).
const CYCLES_AHEAD = 3;
// A missed sweep catches up in order; these bound one run (the next run
// carries on).
const MAX_STEPS = 100;
const MAX_CREATE = 60;

export function cycleConfig(workspace: Pick<CycleWorkspace, "cycleWeeks" | "cycleStartDay" | "cycleTimeZone">): CycleConfig {
  return { weeks: workspace.cycleWeeks, startDay: workspace.cycleStartDay, timeZone: workspace.cycleTimeZone ?? "UTC" };
}

export async function lockCycles(tx: Tx, workspaceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cycles:${workspaceId}`}))`;
}

// Creates cycles until the current one and two upcoming exist. Cycles are
// back to back: a new one begins where the last one ended, so a missed
// sweep fills the weeks it missed and catches up through them in order.
// `fresh` (cycles just turned on) begins on the most recent start day
// instead, when the last cycle ended before that (turned back on later).
export async function ensureCycles(tx: Tx, workspace: CycleWorkspace, now: Date, options: { fresh?: boolean } = {}): Promise<number> {
  const config = cycleConfig(workspace);
  const [ahead, last] = await Promise.all([
    tx.cycle.count({ where: { workspaceId: workspace.id, completedAt: null, endsAt: { gt: now } } }),
    tx.cycle.findFirst({ where: { workspaceId: workspace.id }, orderBy: { number: "desc" }, select: { number: true, endsAt: true } }),
  ]);
  let number = last?.number ?? 0;
  let startsAt = last?.endsAt ?? mostRecentStart(now, config);
  if (options.fresh && startsAt.getTime() <= now.getTime()) {
    const recent = mostRecentStart(now, config);
    if (startsAt.getTime() < recent.getTime()) startsAt = recent;
  }
  const rows: Prisma.CycleCreateManyInput[] = [];
  let count = ahead;
  while (count < CYCLES_AHEAD && rows.length < MAX_CREATE) {
    const endsAt = cycleEnd(startsAt, config);
    number += 1;
    rows.push({ workspaceId: workspace.id, number, startsAt, endsAt });
    if (endsAt.getTime() > now.getTime()) count += 1;
    startsAt = endsAt;
  }
  if (rows.length) await tx.cycle.createMany({ data: rows });
  return rows.length;
}

// The day's snapshot (FR-42): scope (not Canceled), started, done, and the
// workspace's decisions delivered since the cycle started. The daily one is
// written once per zone day; the final one replaces that day's numbers.
export async function takeSnapshot(tx: Tx, cycle: ReportCycle, timeZone: string, now: Date, final = false): Promise<boolean> {
  const at = final ? new Date(Math.min(now.getTime(), cycle.endsAt.getTime() - 1)) : now;
  const day = zoneDay(at, timeZone);
  if (!final && await tx.cycleSnapshot.findUnique({ where: { cycleId_day: { cycleId: cycle.id, day } }, select: { day: true } })) return false;
  const [byStatus, decisionsDelivered] = await Promise.all([
    tx.task.groupBy({ by: ["status"], where: { cycleId: cycle.id }, _count: { _all: true } }),
    tx.decision.count({ where: { workspaceId: cycle.workspaceId, deletedAt: null, deliveredAt: { gte: cycle.startsAt, lt: new Date(Math.min(now.getTime(), cycle.endsAt.getTime())) } } }),
  ]);
  const count = (statuses: readonly string[]) => byStatus.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);
  const counts = {
    scope: count([...OPEN_STATUSES, "DONE"]),
    started: count(STARTED_STATUSES),
    done: count(["DONE"]),
    decisionsDelivered,
  };
  await tx.cycleSnapshot.upsert({
    where: { cycleId_day: { cycleId: cycle.id, day } },
    create: { cycleId: cycle.id, day, ...counts },
    update: final ? counts : {},
  });
  return true;
}

// Starts a cycle (FR-39): startedAt, scope at start, CYCLE_STARTED by Commons.
export async function startCycle(tx: Tx, cycle: ReportCycle, timeZone: string, now: Date): Promise<void> {
  const scopeAtStart = await tx.task.count({ where: { cycleId: cycle.id, status: { not: "CANCELED" } } });
  const updated = await tx.cycle.updateMany({ where: { id: cycle.id, startedAt: null }, data: { startedAt: now, scopeAtStart } });
  if (!updated.count) return;
  await recordActivity(tx, {
    workspaceId: cycle.workspaceId, ...activityActor(SYSTEM_ACTOR), kind: "CYCLE_STARTED", subjectType: "CYCLE", subjectId: cycle.id,
    summary: { number: cycle.number },
  });
  await takeSnapshot(tx, { ...cycle, startedAt: now, scopeAtStart }, timeZone, now);
}

// Completes a cycle (FR-39, FR-41, FR-43, FR-44, FR-46, FR-63): the final
// snapshot, roll-over of open tasks to the next cycle (when on and one
// exists; history "carried_over" by Commons), the frozen report,
// CYCLE_COMPLETED by Commons (or the manager turning cycles off) and the
// CYCLE_ENDED work event rules react to. `early` ends it now (FR-46).
export async function completeCycle(
  tx: Tx,
  cycle: ReportCycle,
  options: { timeZone: string; now: Date; rollover: boolean; early?: boolean; actor?: WorkActor },
): Promise<void> {
  const { now, timeZone } = options;
  const actor = options.actor ?? SYSTEM_ACTOR;
  const fresh = await tx.cycle.findUnique({ where: { id: cycle.id }, select: REPORT_CYCLE_SELECT });
  if (!fresh || fresh.completedAt) return;
  let current: ReportCycle = fresh;
  if (options.early && fresh.endsAt.getTime() > now.getTime()) {
    current = await tx.cycle.update({ where: { id: cycle.id }, data: { endsAt: now }, select: REPORT_CYCLE_SELECT });
  }
  await takeSnapshot(tx, current, timeZone, now, true);

  const next = options.rollover
    ? await tx.cycle.findFirst({ where: { workspaceId: cycle.workspaceId, completedAt: null, number: { gt: cycle.number } }, orderBy: { startsAt: "asc" }, select: { id: true } })
    : null;
  const open = next ? await tx.task.findMany({ where: { cycleId: cycle.id, status: { in: [...OPEN_STATUSES] } }, orderBy: { position: "asc" }, select: TASK_WRITE_SELECT }) : [];

  const report = await computeCycleReport(tx, current, { carriedOver: open.length, completed: true });
  for (const task of open) {
    await applyTaskChanges(tx, task, { cycleId: next!.id }, SYSTEM_ACTOR, { cycleField: "carried_over", now });
  }
  await tx.cycle.update({ where: { id: cycle.id }, data: { completedAt: now, report: freezeReport(report) } });
  await recordActivity(tx, {
    workspaceId: cycle.workspaceId, ...activityActor(actor), kind: "CYCLE_COMPLETED", subjectType: "CYCLE", subjectId: cycle.id,
    summary: { number: cycle.number, completed: report.tasks.completed, delivered: report.throughput.delivered },
  });
  await recordWorkEvent(tx, {
    workspaceId: cycle.workspaceId, kind: "CYCLE_ENDED", cycleId: cycle.id, actor,
    payload: { number: cycle.number, completed: report.tasks.completed, delivered: report.throughput.delivered, carriedOver: open.length },
  });
}

// One workspace's cycles, brought up to `now` (FR-39): cycles that should
// have started start, cycles whose end passed complete (in order, so a
// missed sweep catches up), two upcoming exist, and today's snapshot is
// taken. Returns the number of changes.
export async function runWorkspaceCycles(tx: Tx, workspace: CycleWorkspace, now: Date, options: { fresh?: boolean } = {}): Promise<number> {
  const timeZone = cycleConfig(workspace).timeZone;
  let changes = await ensureCycles(tx, workspace, now, options);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const cycle = await tx.cycle.findFirst({
      where: { workspaceId: workspace.id, completedAt: null, startsAt: { lte: now } },
      orderBy: { startsAt: "asc" },
      select: REPORT_CYCLE_SELECT,
    });
    if (!cycle) break;
    if (!cycle.startedAt) {
      await startCycle(tx, cycle, timeZone, now);
      changes += 1;
    }
    if (cycle.endsAt.getTime() <= now.getTime()) {
      await completeCycle(tx, cycle, { timeZone, now, rollover: workspace.cycleRollover });
      changes += 1 + await ensureCycles(tx, workspace, now);
      continue;
    }
    if (await takeSnapshot(tx, cycle, timeZone, now)) changes += 1;
    break;
  }
  if (changes) emitLive({ k: "cycle.changed", w: workspace.id });
  return changes;
}
