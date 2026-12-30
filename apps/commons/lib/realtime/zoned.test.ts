import { describe, expect, it } from "vitest";

import {
  endOfToday,
  endOfWeek,
  fromWallTime,
  inQuietHours,
  minuteOfDay,
  nextAt,
  nextMondayAt,
  tomorrowAt,
  toWallTime,
} from "./zoned";

// Wall time ↔ UTC (real time TDD, test plan "Labels, zones, limits").
describe("wall time in a zone", () => {
  it("reads the wall clock and its weekday", () => {
    const wall = toWallTime(new Date("2027-01-04T08:30:00Z"), "Africa/Lagos");
    expect(wall).toMatchObject({ year: 2027, month: 1, day: 4, hour: 9, minute: 30, weekday: 1 });
  });

  it("turns a wall time into the right instant, both ways", () => {
    expect(fromWallTime({ year: 2027, month: 1, day: 4, hour: 9, minute: 0 }, "Africa/Lagos").toISOString()).toBe("2027-01-04T08:00:00.000Z");
    expect(fromWallTime({ year: 2027, month: 7, day: 1, hour: 9, minute: 0 }, "America/New_York").toISOString()).toBe("2027-07-01T13:00:00.000Z");
    expect(fromWallTime({ year: 2027, month: 1, day: 1, hour: 9, minute: 0 }, "America/New_York").toISOString()).toBe("2027-01-01T14:00:00.000Z");
    expect(fromWallTime({ year: 2027, month: 3, day: 1, hour: 23, minute: 45 }, "Asia/Kolkata").toISOString()).toBe("2027-03-01T18:15:00.000Z");
  });

  it("moves a time that never happens forward, and takes the first of a time that happens twice", () => {
    // New York springs forward on 14 March 2027 at 02:00: 02:30 does not exist.
    expect(fromWallTime({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, "America/New_York").toISOString()).toBe("2027-03-14T07:30:00.000Z");
    // And falls back on 7 November 2027: 01:30 happens twice; the first is EDT.
    expect(fromWallTime({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 }, "America/New_York").toISOString()).toBe("2027-11-07T05:30:00.000Z");
  });
});

describe("presets", () => {
  const friday = new Date("2027-01-08T15:00:00Z"); // Friday 16:00 in Lagos

  it("tomorrow at 09:00 and next Monday at 09:00, in the member's zone", () => {
    expect(tomorrowAt(friday, "Africa/Lagos").toISOString()).toBe("2027-01-09T08:00:00.000Z");
    expect(nextMondayAt(friday, "Africa/Lagos").toISOString()).toBe("2027-01-11T08:00:00.000Z");
    // On a Monday, "next Monday" is a week away.
    expect(nextMondayAt(new Date("2027-01-11T07:00:00Z"), "Africa/Lagos").toISOString()).toBe("2027-01-18T08:00:00.000Z");
  });

  it("across a DST change, 09:00 stays 09:00 on the wall", () => {
    const saturday = new Date("2027-03-13T15:00:00Z");
    expect(tomorrowAt(saturday, "America/New_York").toISOString()).toBe("2027-03-14T13:00:00.000Z");
  });

  it("today at a time rolls to tomorrow once it has passed", () => {
    expect(nextAt(friday, "Africa/Lagos", 17).toISOString()).toBe("2027-01-08T16:00:00.000Z");
    expect(nextAt(friday, "Africa/Lagos", 9).toISOString()).toBe("2027-01-09T08:00:00.000Z");
  });

  it("status expiry: end of today and of this week", () => {
    expect(endOfToday(friday, "Africa/Lagos").toISOString()).toBe("2027-01-08T23:00:00.000Z");
    expect(endOfWeek(friday, "Africa/Lagos").toISOString()).toBe("2027-01-10T23:00:00.000Z");
  });
});

describe("quiet hours", () => {
  it("windows can cross midnight", () => {
    expect(minuteOfDay(new Date("2027-01-04T21:30:00Z"), "Africa/Lagos")).toBe(22 * 60 + 30);
    expect(inQuietHours(22 * 60 + 30, 22 * 60, 7 * 60)).toBe(true);
    expect(inQuietHours(6 * 60, 22 * 60, 7 * 60)).toBe(true);
    expect(inQuietHours(12 * 60, 22 * 60, 7 * 60)).toBe(false);
    expect(inQuietHours(13 * 60, 12 * 60, 14 * 60)).toBe(true);
    expect(inQuietHours(14 * 60, 12 * 60, 14 * 60)).toBe(false);
    expect(inQuietHours(10, 10, 10)).toBe(false);
  });
});
