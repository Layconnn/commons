// Which versions of a page the sweep keeps (knowledge FRD, FR-43; NFR-12):
// every automatic version from the last 24 hours, the latest one per day for
// 30 days, the latest one per week after that, plus every named and "Before
// restore" version; at most MAX_VERSIONS in all, dropping the oldest
// automatic ones first. Restores are records of an edit like automatic
// versions, so they thin the same way. Days and weeks are UTC (weeks start on
// Monday). Pure, so the rules are unit tested.

export const KEEP_ALL_MS = 24 * 60 * 60 * 1000;
export const DAILY_DAYS = 30;
export const MAX_VERSIONS = 300;

const DAY_MS = 24 * 60 * 60 * 1000;

export type RetainedVersion = { id: string; kind: "AUTO" | "NAMED" | "BEFORE_RESTORE" | "RESTORE"; createdAt: Date };

const alwaysKept = (version: RetainedVersion) => version.kind === "NAMED" || version.kind === "BEFORE_RESTORE";

const dayKey = (at: Date) => at.toISOString().slice(0, 10);

function weekKey(at: Date): string {
  const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  // Back to Monday (getUTCDay: Sunday 0).
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return `w${dayKey(day)}`;
}

// The ids to delete, oldest first.
export function versionsToThin(versions: readonly RetainedVersion[], now: Date): string[] {
  const newestFirst = [...versions].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
  const latestIn = new Set<string>();
  const kept: RetainedVersion[] = [];
  const dropped = new Set<string>();
  for (const version of newestFirst) {
    const age = now.getTime() - version.createdAt.getTime();
    if (alwaysKept(version) || age < KEEP_ALL_MS) {
      kept.push(version);
      continue;
    }
    const bucket = age < DAILY_DAYS * DAY_MS ? dayKey(version.createdAt) : weekKey(version.createdAt);
    if (latestIn.has(bucket)) {
      dropped.add(version.id);
      continue;
    }
    latestIn.add(bucket);
    kept.push(version);
  }
  // The cap: the oldest automatic versions go first; named and "Before restore" stay.
  let over = kept.length - MAX_VERSIONS;
  for (let index = kept.length - 1; over > 0 && index >= 0; index -= 1) {
    const version = kept[index]!;
    if (alwaysKept(version)) continue;
    dropped.add(version.id);
    over -= 1;
  }
  return newestFirst.filter((version) => dropped.has(version.id)).reverse().map((version) => version.id);
}
