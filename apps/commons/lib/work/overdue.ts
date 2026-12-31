import { toWallTime } from "../realtime/zoned";

// When a task is overdue (work FRD, FR-63): its due day is before today in
// the assignee's zone (UTC when unassigned, or for a zone Intl doesn't know).
// Due days are stored at 00:00 UTC.

// "2027-01-02" in the zone at this instant.
export function zonedDay(now: Date, timeZone: string | null | undefined): string {
  try {
    const wall = toWallTime(now, timeZone || "UTC");
    return `${wall.year}-${String(wall.month).padStart(2, "0")}-${String(wall.day).padStart(2, "0")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function isOverdue(dueOn: Date, now: Date, timeZone: string | null | undefined): boolean {
  return dueOn.toISOString().slice(0, 10) < zonedDay(now, timeZone);
}
