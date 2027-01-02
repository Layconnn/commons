import { z } from "zod";

import type { MemberRef, TaskPriorityValue, TaskStatusValue } from "./task";

const id = z.string().cuid();

// Cycles (work FRD, FR-38 to FR-46): time boxes the work sweep creates,
// starts and completes, with reports that count decision throughput.

export const CYCLE_WEEKS = [1, 2, 3, 4] as const;
// ISO weekdays: 1 is Monday, 7 is Sunday.
export const CYCLE_START_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const CYCLE_TREND_SIZE = 6;
const zone = z.string().trim().min(1).max(64).refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Choose a time zone from the list.");

export const cycleSettingsInputSchema = z.object({ workspaceId: id });

// Managers only (FR-38, FR-46). Turning on needs the rest; turning off ignores it.
export const updateCycleSettingsInputSchema = z.object({
  workspaceId: id,
  enabled: z.boolean(),
  weeks: z.number().int().min(1).max(4).optional(),
  startDay: z.number().int().min(1).max(7).optional(),
  timeZone: zone.optional(),
  rollover: z.boolean().optional(),
}).refine((value) => !value.enabled || (value.weeks !== undefined && value.startDay !== undefined && value.timeZone !== undefined), {
  message: "Choose a length, a start day and a time zone.",
});

export const listCyclesInputSchema = z.object({ workspaceId: id });
export const cycleRefInputSchema = z.object({ workspaceId: id, number: z.number().int().min(1) });
export const cycleTrendInputSchema = z.object({ workspaceId: id });

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type CycleSettings = {
  enabled: boolean;
  weeks: number;
  startDay: number;
  timeZone: string | null;
  rollover: boolean;
  canManage: boolean;
};

export type CycleState = "upcoming" | "current" | "completed";

export type CycleListItem = {
  id: string;
  number: number;
  startsAt: Date;
  endsAt: Date;
  state: CycleState;
  daysLeft: number | null;
  scope: number;
  completed: number;
  decisionsDelivered: number;
};

// timeZone: the workspace's cycle time zone, for dates ("5 to 18 Jan").
export type CycleList = { enabled: boolean; timeZone: string | null; current: CycleListItem | null; upcoming: CycleListItem[]; past: CycleListItem[] };

// A task in a cycle's list (F10.3), in board order.
export type CycleTaskItem = {
  id: string;
  key: string;
  title: string;
  status: TaskStatusValue;
  priority: TaskPriorityValue;
  assignee: MemberRef | null;
  decision: { id: string; number: number | null; question: string } | null;
};

export type CycleDetail = CycleListItem & {
  completedAt: Date | null;
  scopeAtStart: number | null;
  timeZone: string | null;
  // The cycle's tasks (up to CYCLE_TASKS_MAX), Canceled last.
  tasks: CycleTaskItem[];
  // The cycles before and after, for the header's arrows.
  previous: number | null;
  next: number | null;
};

export const CYCLE_TASKS_MAX = 500;

export type BurnUpPoint = { day: string; scope: number; started: number; done: number };

// FR-43, FR-44. Frozen into Cycle.report when the cycle completes.
export type CycleReport = {
  cycle: { id: string; number: number; startsAt: Date; endsAt: Date; completed: boolean };
  tasks: {
    scopeAtStart: number;
    added: number;
    completed: number;
    canceled: number;
    carriedOver: number;
    // 0 to 100, or null without scope.
    completion: number | null;
  };
  burnUp: BurnUpPoint[];
  throughput: {
    served: number;
    advanced: number;
    delivered: number;
    decided: number;
    // Median days from decided to delivered; null: "Not enough data".
    medianLeadDays: number | null;
    // 0 to 100: completed tasks that serve a decision.
    completedWithDecision: number | null;
    deliveredDecisions: { id: string; number: number | null; question: string; leadDays: number | null }[];
  };
  people: { member: MemberRef | null; label: string; assigned: number; completed: number }[];
  // The report has fewer than two days of snapshots.
  notEnoughData: boolean;
};

export type CycleTrendPoint = { number: number; startsAt: Date; endsAt: Date; decisionsDelivered: number; tasksCompleted: number };

export type UpdateCycleSettingsInput = z.infer<typeof updateCycleSettingsInputSchema>;
