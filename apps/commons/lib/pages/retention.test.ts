import { describe, expect, it } from "vitest";

import { MAX_VERSIONS, versionsToThin, type RetainedVersion } from "./retention";

// Version retention (knowledge FRD, FR-43).

const now = new Date("2027-03-15T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (msAgo: number) => new Date(now.getTime() - msAgo);
let counter = 0;
const version = (msAgo: number, kind: RetainedVersion["kind"] = "AUTO"): RetainedVersion => ({ id: `v${String(counter++).padStart(4, "0")}`, kind, createdAt: at(msAgo) });

describe("versionsToThin", () => {
  it("keeps every automatic version from the last 24 hours", () => {
    const versions = Array.from({ length: 12 }, (_, index) => version(index * 2 * HOUR));
    expect(versionsToThin(versions, now)).toEqual([]);
  });

  it("keeps the latest automatic version per day for 30 days", () => {
    // 2 and 4 days ago at noon and earlier the same UTC day.
    const day2 = [version(2 * DAY), version(2 * DAY + HOUR), version(2 * DAY + 2 * HOUR)];
    const day4 = [version(4 * DAY), version(4 * DAY + HOUR)];
    const drop = versionsToThin([...day2, ...day4], now);
    expect(drop.sort()).toEqual([day2[1]!.id, day2[2]!.id, day4[1]!.id].sort());
  });

  it("keeps the latest per week after 30 days (weeks start on Monday, UTC)", () => {
    // Monday 1 Feb 2027 to Sunday 7 Feb is one week; Monday 8 Feb starts the next.
    const week = ["2027-02-01T09:00:00Z", "2027-02-03T09:00:00Z", "2027-02-07T23:00:00Z"].map((iso) => ({ id: `w${iso}`, kind: "AUTO" as const, createdAt: new Date(iso) }));
    const next = { id: "next", kind: "AUTO" as const, createdAt: new Date("2027-02-08T01:00:00Z") };
    expect(versionsToThin([...week, next], now)).toEqual([week[0]!.id, week[1]!.id]);
  });

  it("keeps every named and Before restore version, and thins restores like automatic ones", () => {
    const named = [version(40 * DAY, "NAMED"), version(40 * DAY + HOUR, "NAMED")];
    const before = [version(3 * DAY, "BEFORE_RESTORE"), version(3 * DAY + HOUR, "BEFORE_RESTORE")];
    const restores = [version(3 * DAY + 2 * HOUR, "RESTORE"), version(3 * DAY + 3 * HOUR, "RESTORE")];
    expect(versionsToThin([...named, ...before, ...restores], now)).toEqual([restores[1]!.id]);
  });

  it("caps a page at 300 versions, dropping the oldest automatic ones first", () => {
    const recent = Array.from({ length: MAX_VERSIONS + 5 }, (_, index) => version(index * 60 * 1000));
    const named = version(10 * DAY, "NAMED");
    const drop = versionsToThin([...recent, named], now);
    expect(drop).toHaveLength(6);
    expect(drop).not.toContain(named.id);
    // The oldest six automatic ones, oldest first.
    expect(drop).toEqual(recent.slice(-6).reverse().map((item) => item.id));
  });

  it("never drops named versions to meet the cap", () => {
    const named = Array.from({ length: MAX_VERSIONS + 2 }, (_, index) => version(index * HOUR, "NAMED"));
    expect(versionsToThin(named, now)).toEqual([]);
  });
});
