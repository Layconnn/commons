import { toWallTime } from "../realtime/zoned";
import { DUE_HOUR } from "./limits";

// When a due task is announced (work FRD, FR-11): on its due day, from
// 08:00 in the assignee's zone. Before then it waits; a due day that has
// already passed in their zone is missed (overdue now: Needs you shows it,
// and no late "due today" goes out). Pure, for the work sweep and its tests.
export type DueMoment = "notify" | "wait" | "missed";

export function zoneDayKey(now: Date, timeZone: string | null | undefined): string {
  try {
    const wall = toWallTime(now, timeZone || "UTC");
    return `${wall.year}-${String(wall.month).padStart(2, "0")}-${String(wall.day).padStart(2, "0")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function zoneHour(now: Date, timeZone: string | null | undefined): number {
  try {
    return toWallTime(now, timeZone || "UTC").hour;
  } catch {
    return now.getUTCHours();
  }
}

export function dueMoment(dueOn: Date, now: Date, timeZone: string | null | undefined, hour = DUE_HOUR): DueMoment {
  const due = dueOn.toISOString().slice(0, 10);
  const today = zoneDayKey(now, timeZone);
  if (due < today) return "missed";
  if (due > today) return "wait";
  return zoneHour(now, timeZone) >= hour ? "notify" : "wait";
}
