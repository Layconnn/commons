import {
  CYCLE_TASKS_MAX,
  CYCLE_TREND_SIZE,
  type CycleDetail,
  type CycleList,
  type CycleListItem,
  type CycleReport,
  type CycleSettings,
  type CycleTaskItem,
  type CycleTrendPoint,
  type UpdateCycleSettingsInput,
} from "@repo/validators/cycle";
import type { Prisma } from "../../app/generated/prisma/client";

import { formatKey } from "../../lib/work/keys";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import type { WorkActor } from "../work/actor";
import { cycleReport, REPORT_CYCLE_SELECT, thawReport, type ReportCycle } from "../work/cycle-report";
import {
  completeCycle,
  CYCLE_TX,
  CYCLE_WORKSPACE_SELECT,
  cycleConfig,
  lockCycles,
  runWorkspaceCycles,
  startCycle,
} from "../work/cycle-runner";
import { cycleState, daysLeft, mostRecentStart, windowsFrom } from "../work/cycles";
import { applyTaskChanges, TASK_WRITE_SELECT } from "../work/task-write";
import { isManager, requireManager, requireWorkMember } from "../work/work.access";
import { activityActorLabel } from "./activity.service";
import { fullMemberWhere } from "../enterprise/membership";

type Tx = Prisma.TransactionClient;

// Cycles (work TDD, Cycles; FRD F10, F11, FR-38 to FR-46). Any member reads
// cycles and reports; managers turn cycles on and off and change their
// settings. Settings changes run under the same advisory lock as the sweep,
// so the two never interleave. Live: every change sends cycle.changed (w),
// and carried-over or uncycled tasks send task.changed through
// applyTaskChanges.

// Completed cycles the overview lists, newest first.
const PAST_LIMIT = 50;
const MANAGERS_ONLY = "Only a workspace owner or admin can change cycles.";

const settingsOf = (workspace: Prisma.WorkspaceGetPayload<{ select: typeof CYCLE_WORKSPACE_SELECT }>, canManage: boolean): CycleSettings => ({
  enabled: workspace.cyclesEnabled,
  weeks: workspace.cycleWeeks,
  startDay: workspace.cycleStartDay,
  timeZone: workspace.cycleTimeZone,
  rollover: workspace.cycleRollover,
  canManage,
});

async function loadWorkspace(db: Tx, workspaceId: string) {
  const workspace = await db.workspace.findUnique({ where: { id: workspaceId }, select: CYCLE_WORKSPACE_SELECT });
  if (!workspace) throw new AppError("NOT_FOUND", "Workspace not found.");
  return workspace;
}

type Counts = { scope: number; completed: number };

// Scope (not Canceled) and Done per open cycle, in one grouped query.
async function openCounts(cycleIds: string[]): Promise<Map<string, Counts>> {
  const counts = new Map<string, Counts>();
  if (!cycleIds.length) return counts;
  const rows = await prisma.task.groupBy({ by: ["cycleId", "status"], where: { cycleId: { in: cycleIds } }, _count: { _all: true } });
  for (const row of rows) {
    if (!row.cycleId) continue;
    const entry = counts.get(row.cycleId) ?? { scope: 0, completed: 0 };
    if (row.status !== "CANCELED") entry.scope += row._count._all;
    if (row.status === "DONE") entry.completed += row._count._all;
    counts.set(row.cycleId, entry);
  }
  return counts;
}

function listItem(cycle: ReportCycle, now: Date, counts: Counts | undefined, delivered: number): CycleListItem {
  const state = cycleState(cycle, now);
  if (state === "completed" && cycle.report) {
    const report = thawReport(cycle.report);
    return {
      id: cycle.id, number: cycle.number, startsAt: cycle.startsAt, endsAt: cycle.endsAt, state, daysLeft: null,
      scope: report.tasks.scopeAtStart + report.tasks.added, completed: report.tasks.completed, decisionsDelivered: report.throughput.delivered,
    };
  }
  return {
    id: cycle.id, number: cycle.number, startsAt: cycle.startsAt, endsAt: cycle.endsAt, state, daysLeft: daysLeft(cycle, now),
    scope: counts?.scope ?? 0, completed: counts?.completed ?? 0, decisionsDelivered: delivered,
  };
}

// Decisions delivered so far in the running cycle (FR-45).
async function deliveredSoFar(cycle: ReportCycle | undefined): Promise<number> {
  if (!cycle) return 0;
  return prisma.decision.count({ where: { workspaceId: cycle.workspaceId, deletedAt: null, deliveredAt: { gte: cycle.startsAt, lt: cycle.endsAt } } });
}

async function memberActor(userId: string): Promise<WorkActor> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  return { kind: "member", userId, label: user ? activityActorLabel(user) : "Unknown member" };
}

async function requireCycle(workspaceId: string, number: number): Promise<ReportCycle> {
  const cycle = await prisma.cycle.findUnique({ where: { workspaceId_number: { workspaceId, number } }, select: REPORT_CYCLE_SELECT });
  if (!cycle) throw new AppError("NOT_FOUND", `Cycle ${number} not found.`);
  return cycle;
}

// Turning off (FR-46): catch up first, then upcoming cycles go (their tasks
// lose the cycle, with history by the manager), the running cycle completes
// now with its report, and past reports stay.
async function turnOff(tx: Tx, workspace: Prisma.WorkspaceGetPayload<{ select: typeof CYCLE_WORKSPACE_SELECT }>, actor: WorkActor, now: Date) {
  await runWorkspaceCycles(tx, workspace, now);
  const timeZone = cycleConfig(workspace).timeZone;
  const upcoming = await tx.cycle.findMany({ where: { workspaceId: workspace.id, completedAt: null, startedAt: null, startsAt: { gt: now } }, select: { id: true } });
  const upcomingIds = upcoming.map((cycle) => cycle.id);
  if (upcomingIds.length) {
    const tasks = await tx.task.findMany({ where: { cycleId: { in: upcomingIds } }, orderBy: { position: "asc" }, select: TASK_WRITE_SELECT });
    for (const task of tasks) await applyTaskChanges(tx, task, { cycleId: null }, actor, { now });
    await tx.cycle.deleteMany({ where: { id: { in: upcomingIds } } });
  }
  const running = await tx.cycle.findMany({ where: { workspaceId: workspace.id, completedAt: null }, orderBy: { startsAt: "asc" }, select: REPORT_CYCLE_SELECT });
  for (const cycle of running) {
    if (!cycle.startedAt) await startCycle(tx, cycle, timeZone, now);
    await completeCycle(tx, cycle, { timeZone, now, rollover: false, early: true, actor });
  }
  await tx.workspace.update({ where: { id: workspace.id }, data: { cyclesEnabled: false } });
}

// A new length, start day or zone applies from the next cycle not yet
// started (FR-38): upcoming cycles keep their numbers and tasks, and get new
// dates, back to back from the running cycle's end.
async function rebuildUpcoming(tx: Tx, workspace: Prisma.WorkspaceGetPayload<{ select: typeof CYCLE_WORKSPACE_SELECT }>, now: Date) {
  const config = cycleConfig(workspace);
  const [running, upcoming] = await Promise.all([
    tx.cycle.findFirst({ where: { workspaceId: workspace.id, completedAt: null, startsAt: { lte: now } }, orderBy: { startsAt: "desc" }, select: { endsAt: true } }),
    tx.cycle.findMany({ where: { workspaceId: workspace.id, completedAt: null, startsAt: { gt: now } }, orderBy: { startsAt: "asc" }, select: { id: true } }),
  ]);
  const windows = windowsFrom(running?.endsAt ?? mostRecentStart(now, config), config, upcoming.length);
  for (const [index, cycle] of upcoming.entries()) {
    await tx.cycle.update({ where: { id: cycle.id }, data: windows[index]! });
  }
}

export const cycleService = {
  async settings(userId: string, workspaceId: string): Promise<CycleSettings> {
    const role = await requireWorkMember(prisma, userId, workspaceId);
    return settingsOf(await loadWorkspace(prisma, workspaceId), isManager(role));
  },

  // FR-38, FR-46.
  async updateSettings(userId: string, input: UpdateCycleSettingsInput, now = new Date()): Promise<CycleSettings> {
    await requireManager(prisma, userId, input.workspaceId, MANAGERS_ONLY);
    const actor = await memberActor(userId);
    const workspace = await prisma.$transaction(async (tx) => {
      await lockCycles(tx, input.workspaceId);
      const before = await loadWorkspace(tx, input.workspaceId);
      if (!input.enabled) {
        if (before.cyclesEnabled) await turnOff(tx, before, actor, now);
        return loadWorkspace(tx, input.workspaceId);
      }
      // Bring the running cycles up to date under the old settings first.
      if (before.cyclesEnabled) await runWorkspaceCycles(tx, before, now);
      const after = await tx.workspace.update({
        where: { id: input.workspaceId },
        data: {
          cyclesEnabled: true,
          cycleWeeks: input.weeks,
          cycleStartDay: input.startDay,
          cycleTimeZone: input.timeZone,
          cycleRollover: input.rollover ?? before.cycleRollover,
        },
        select: CYCLE_WORKSPACE_SELECT,
      });
      const timing = before.cycleWeeks !== after.cycleWeeks || before.cycleStartDay !== after.cycleStartDay || before.cycleTimeZone !== after.cycleTimeZone;
      if (before.cyclesEnabled && timing) await rebuildUpcoming(tx, after, now);
      await runWorkspaceCycles(tx, after, now, { fresh: !before.cyclesEnabled });
      return after;
    }, CYCLE_TX);
    emitLive({ k: "cycle.changed", w: input.workspaceId, by: userId });
    return settingsOf(workspace, true);
  },

  // FR-45: current, upcoming and past (newest first). Past reports stay
  // readable with cycles off.
  async list(userId: string, workspaceId: string, now = new Date()): Promise<CycleList> {
    await requireWorkMember(prisma, userId, workspaceId);
    const workspace = await loadWorkspace(prisma, workspaceId);
    const [open, past] = await Promise.all([
      prisma.cycle.findMany({ where: { workspaceId, completedAt: null }, orderBy: { startsAt: "asc" }, select: REPORT_CYCLE_SELECT }),
      prisma.cycle.findMany({ where: { workspaceId, completedAt: { not: null } }, orderBy: { number: "desc" }, take: PAST_LIMIT, select: REPORT_CYCLE_SELECT }),
    ]);
    const current = open.find((cycle) => cycleState(cycle, now) === "current");
    const [counts, delivered] = await Promise.all([openCounts(open.map((cycle) => cycle.id)), deliveredSoFar(current)]);
    return {
      enabled: workspace.cyclesEnabled,
      timeZone: workspace.cycleTimeZone,
      current: current ? listItem(current, now, counts.get(current.id), delivered) : null,
      upcoming: open.filter((cycle) => cycleState(cycle, now) === "upcoming").map((cycle) => listItem(cycle, now, counts.get(cycle.id), 0)),
      past: past.map((cycle) => listItem(cycle, now, undefined, 0)),
    };
  },

  // A cycle's page (F10.3): its figures, its tasks and its neighbours.
  async get(userId: string, workspaceId: string, number: number, now = new Date()): Promise<CycleDetail> {
    await requireWorkMember(prisma, userId, workspaceId);
    const cycle = await requireCycle(workspaceId, number);
    const state = cycleState(cycle, now);
    const [workspace, counts, delivered, tasks, previous, next] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { taskPrefix: true, cycleTimeZone: true } }),
      state === "completed" ? new Map<string, Counts>() : openCounts([cycle.id]),
      state === "current" ? deliveredSoFar(cycle) : 0,
      prisma.task.findMany({
        where: { cycleId: cycle.id },
        orderBy: { position: "asc" },
        take: CYCLE_TASKS_MAX,
        select: {
          id: true, number: true, title: true, status: true, priority: true,
          // membership: full
          assignee: { select: { id: true, name: true, username: true, avatarKey: true, memberships: { where: fullMemberWhere(workspaceId), select: { id: true } } } },
          decision: { select: { id: true, number: true, question: true, deletedAt: true } },
        },
      }),
      prisma.cycle.findFirst({ where: { workspaceId, number: { lt: number } }, orderBy: { number: "desc" }, select: { number: true } }),
      prisma.cycle.findFirst({ where: { workspaceId, number: { gt: number } }, orderBy: { number: "asc" }, select: { number: true } }),
    ]);
    const prefix = workspace.taskPrefix ?? "TASK";
    const items: CycleTaskItem[] = tasks
      .map((task) => ({
        id: task.id,
        key: formatKey(prefix, task.number),
        title: task.title,
        status: task.status,
        priority: task.priority,
        assignee: task.assignee ? {
          id: task.assignee.id,
          label: activityActorLabel(task.assignee),
          avatarKey: task.assignee.avatarKey,
          member: task.assignee.memberships.length > 0,
        } : null,
        decision: task.decision && !task.decision.deletedAt ? { id: task.decision.id, number: task.decision.number, question: task.decision.question } : null,
      }))
      // Canceled last, otherwise in board order.
      .sort((a, b) => Number(a.status === "CANCELED") - Number(b.status === "CANCELED"));
    return {
      ...listItem(cycle, now, counts.get(cycle.id), delivered),
      completedAt: cycle.completedAt,
      scopeAtStart: cycle.scopeAtStart,
      timeZone: workspace.cycleTimeZone,
      tasks: items,
      previous: previous?.number ?? null,
      next: next?.number ?? null,
    };
  },

  // FR-43, FR-44.
  async report(userId: string, workspaceId: string, number: number): Promise<CycleReport> {
    await requireWorkMember(prisma, userId, workspaceId);
    return cycleReport(prisma, await requireCycle(workspaceId, number));
  },

  // FR-45: the last six completed cycles, oldest first.
  async trend(userId: string, workspaceId: string): Promise<CycleTrendPoint[]> {
    await requireWorkMember(prisma, userId, workspaceId);
    const cycles = await prisma.cycle.findMany({
      where: { workspaceId, completedAt: { not: null } },
      orderBy: { number: "desc" },
      take: CYCLE_TREND_SIZE,
      select: { number: true, startsAt: true, endsAt: true, report: true },
    });
    return cycles.reverse().map((cycle) => {
      const report = cycle.report ? thawReport(cycle.report) : null;
      return {
        number: cycle.number,
        startsAt: cycle.startsAt,
        endsAt: cycle.endsAt,
        decisionsDelivered: report?.throughput.delivered ?? 0,
        tasksCompleted: report?.tasks.completed ?? 0,
      };
    });
  },
};
