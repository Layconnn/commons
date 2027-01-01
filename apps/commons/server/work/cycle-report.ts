import type { CycleReport } from "@repo/validators/cycle";
import type { Prisma } from "../../app/generated/prisma/client";

import { daysApart, median, percent } from "./cycles";
import { fullMemberWhere } from "../enterprise/membership";

type Db = Prisma.TransactionClient;

// The cycle report (work TDD, Cycles; FRD F11, FR-43, FR-44). An open
// cycle's report is computed from its tasks, their cycle history, its
// snapshots and the workspace's decisions; a completed cycle's report is the
// JSON frozen at completion, so later moves never change it.
//
// Definitions:
// - scope at start: tasks in the cycle when it started (not Canceled);
// - added: tasks that joined after it started (planned in, created in it);
// - completed: Done during the cycle's dates while in it; canceled likewise;
// - carried over: open tasks moved to the next cycle at completion (FR-41);
// - served: distinct decisions of the cycle's tasks; advanced: distinct
//   decisions with a task completed in it; delivered and decided: the
//   workspace's decisions whose deliveredAt or decidedAt fall in its dates;
// - median lead time: days from decided to delivered for those delivered.

export type ReportCycle = {
  id: string;
  workspaceId: string;
  number: number;
  startsAt: Date;
  endsAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  scopeAtStart: number | null;
  report?: Prisma.JsonValue | null;
};

export const REPORT_CYCLE_SELECT = {
  id: true, workspaceId: true, number: true, startsAt: true, endsAt: true, startedAt: true, completedAt: true, scopeAtStart: true, report: true,
} as const satisfies Prisma.CycleSelect;

// More than a cycle ever holds in practice; keeps one query bounded.
const TASKS_READ = 5000;
const DELIVERED_LIST = 100;

const inWindow = (date: Date | null, cycle: Pick<ReportCycle, "startsAt" | "endsAt">) =>
  Boolean(date && date.getTime() >= cycle.startsAt.getTime() && date.getTime() < cycle.endsAt.getTime());

const dayKey = (date: Date) => date.toISOString().slice(0, 10);

export async function computeCycleReport(db: Db, cycle: ReportCycle, options: { carriedOver?: number; completed?: boolean } = {}): Promise<CycleReport> {
  const window = { gte: cycle.startsAt, lt: cycle.endsAt };
  const [tasks, snapshots, delivered, decided] = await Promise.all([
    db.task.findMany({
      where: { cycleId: cycle.id },
      select: { id: true, status: true, assigneeId: true, decisionId: true, completedAt: true, canceledAt: true, addedToCycleAt: true, createdAt: true },
      take: TASKS_READ,
    }),
    db.cycleSnapshot.findMany({ where: { cycleId: cycle.id }, orderBy: { day: "asc" }, select: { day: true, scope: true, started: true, done: true } }),
    db.decision.findMany({
      where: { workspaceId: cycle.workspaceId, deletedAt: null, deliveredAt: window },
      orderBy: { deliveredAt: "asc" },
      select: { id: true, number: true, question: true, decidedAt: true, deliveredAt: true },
      take: DELIVERED_LIST,
    }),
    db.decision.count({ where: { workspaceId: cycle.workspaceId, deletedAt: null, decidedAt: window } }),
  ]);

  const inScope = tasks.filter((task) => task.status !== "CANCELED");
  const completed = tasks.filter((task) => task.status === "DONE" && inWindow(task.completedAt, cycle));
  const canceled = tasks.filter((task) => task.status === "CANCELED" && inWindow(task.canceledAt, cycle));
  const started = cycle.startedAt;
  const added = started ? tasks.filter((task) => (task.addedToCycleAt ?? task.createdAt).getTime() > started.getTime()).length : 0;
  const scopeAtStart = cycle.scopeAtStart ?? (started ? 0 : inScope.length);

  // Decision throughput (FR-44).
  const served = new Set(tasks.map((task) => task.decisionId).filter(Boolean)).size;
  const advanced = new Set(completed.map((task) => task.decisionId).filter(Boolean)).size;
  const leads = delivered.map((decision) => ({
    id: decision.id,
    number: decision.number,
    question: decision.question,
    leadDays: decision.decidedAt && decision.deliveredAt ? daysApart(decision.decidedAt, decision.deliveredAt) : null,
  }));
  const leadDays = leads.map((lead) => lead.leadDays).filter((value): value is number => value !== null);
  const medianLead = median(leadDays);

  // Per person: assigned (in scope) and completed, "No one" for unassigned.
  const byPerson = new Map<string | null, { assigned: number; completed: number }>();
  for (const task of inScope) {
    const row = byPerson.get(task.assigneeId) ?? { assigned: 0, completed: 0 };
    row.assigned += 1;
    byPerson.set(task.assigneeId, row);
  }
  for (const task of completed) byPerson.get(task.assigneeId)!.completed += 1;
  const userIds = [...byPerson.keys()].filter((id): id is string => Boolean(id));
  const [users, members] = userIds.length ? await Promise.all([
    db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, username: true, avatarKey: true } }),
    db.workspaceMember.findMany({ where: { ...fullMemberWhere(cycle.workspaceId), userId: { in: userIds } }, select: { userId: true } }),
  ]) : [[], []];
  const user = new Map(users.map((row) => [row.id, row]));
  const member = new Set(members.map((row) => row.userId));
  const people = [...byPerson].map(([id, counts]) => {
    const found = id ? user.get(id) : undefined;
    const label = found ? found.name?.trim() || found.username : id ? "Former member" : "No one";
    return {
      member: found ? { id: found.id, label, avatarKey: found.avatarKey, member: member.has(found.id) } : null,
      label,
      ...counts,
    };
  }).sort((a, b) => b.assigned - a.assigned || b.completed - a.completed || Number(a.member === null) - Number(b.member === null) || a.label.localeCompare(b.label));

  return {
    cycle: { id: cycle.id, number: cycle.number, startsAt: cycle.startsAt, endsAt: cycle.endsAt, completed: options.completed ?? Boolean(cycle.completedAt) },
    tasks: {
      scopeAtStart,
      added,
      completed: completed.length,
      canceled: canceled.length,
      carriedOver: options.carriedOver ?? 0,
      completion: percent(completed.length, inScope.length),
    },
    burnUp: snapshots.map((snapshot) => ({ day: dayKey(snapshot.day), scope: snapshot.scope, started: snapshot.started, done: snapshot.done })),
    throughput: {
      served,
      advanced,
      delivered: delivered.length,
      decided,
      medianLeadDays: medianLead === null ? null : Math.round(medianLead * 10) / 10,
      completedWithDecision: percent(completed.filter((task) => task.decisionId).length, completed.length),
      deliveredDecisions: leads,
    },
    people,
    notEnoughData: snapshots.length < 2,
  };
}

// The JSON stored in Cycle.report: dates as ISO strings.
export function freezeReport(report: CycleReport): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(report)) as Prisma.InputJsonValue;
}

// A frozen report as the API returns it (dates back to Date).
export function thawReport(value: Prisma.JsonValue): CycleReport {
  const report = value as unknown as CycleReport & { cycle: { startsAt: string | Date; endsAt: string | Date } };
  return { ...report, cycle: { ...report.cycle, startsAt: new Date(report.cycle.startsAt), endsAt: new Date(report.cycle.endsAt) } };
}

// The report for a cycle: frozen when completed, computed otherwise (FR-43).
export async function cycleReport(db: Db, cycle: ReportCycle): Promise<CycleReport> {
  if (cycle.completedAt && cycle.report) return thawReport(cycle.report);
  return computeCycleReport(db, cycle);
}
