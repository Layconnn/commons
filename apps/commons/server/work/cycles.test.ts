import { describe, expect, it } from "vitest";

import { cycleEnd, cycleState, cycleWindows, daysApart, daysLeft, median, mostRecentStart, percent, windowsFrom, zoneDay } from "./cycles";

// Cycle windows (work TDD, test plan: "cycle windows across DST"; FRD FR-38,
// FR-39, FR-42, FR-44).

const iso = (date: Date) => date.toISOString();

describe("cycleWindows", () => {
  it("starts the current cycle at 00:00 on the most recent start day, then back to back", () => {
    // Wednesday 6 January 2027, Lagos (UTC+1, no DST); Monday starts.
    const windows = cycleWindows({ weeks: 2, startDay: 1, timeZone: "Africa/Lagos" }, new Date("2027-01-06T12:00:00Z"), 3);
    expect(windows.map((window) => [iso(window.startsAt), iso(window.endsAt)])).toEqual([
      ["2027-01-03T23:00:00.000Z", "2027-01-17T23:00:00.000Z"],
      ["2027-01-17T23:00:00.000Z", "2027-01-31T23:00:00.000Z"],
      ["2027-01-31T23:00:00.000Z", "2027-02-14T23:00:00.000Z"],
    ]);
  });

  it("counts today when today is the start day", () => {
    const start = mostRecentStart(new Date("2027-01-04T09:00:00Z"), { weeks: 1, startDay: 1, timeZone: "UTC" });
    expect(iso(start)).toBe("2027-01-04T00:00:00.000Z");
    // Just before midnight on Sunday the most recent Monday is six days back.
    expect(iso(mostRecentStart(new Date("2027-01-10T23:59:00Z"), { weeks: 1, startDay: 1, timeZone: "UTC" }))).toBe("2027-01-04T00:00:00.000Z");
  });

  it("uses the zone's calendar day, not UTC's", () => {
    // 01:00 UTC Monday is still Sunday evening in New York.
    const start = mostRecentStart(new Date("2027-01-11T01:00:00Z"), { weeks: 1, startDay: 1, timeZone: "America/New_York" });
    expect(iso(start)).toBe("2027-01-04T05:00:00.000Z");
  });

  it("keeps 00:00 wall time across the spring and autumn DST changes", () => {
    const config = { weeks: 2, startDay: 1, timeZone: "America/New_York" };
    // Clocks go forward on Sunday 14 March 2027 and back on 7 November 2027.
    const spring = windowsFrom(mostRecentStart(new Date("2027-03-03T15:00:00Z"), config), config, 2);
    expect(iso(spring[0]!.startsAt)).toBe("2027-03-01T05:00:00.000Z");
    expect(iso(spring[0]!.endsAt)).toBe("2027-03-15T04:00:00.000Z");
    expect(spring[0]!.endsAt.getTime() - spring[0]!.startsAt.getTime()).toBe((14 * 24 - 1) * 3600_000);
    const autumn = windowsFrom(mostRecentStart(new Date("2027-11-03T15:00:00Z"), config), config, 1);
    expect(iso(autumn[0]!.startsAt)).toBe("2027-11-01T04:00:00.000Z");
    expect(iso(autumn[0]!.endsAt)).toBe("2027-11-15T05:00:00.000Z");
    for (const window of [...spring, ...autumn]) {
      expect(new Intl.DateTimeFormat("en-GB", { timeZone: config.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(window.startsAt)).toBe("00:00");
    }
  });

  it("handles Europe/London's change inside a one-week cycle", () => {
    const windows = cycleWindows({ weeks: 1, startDay: 7, timeZone: "Europe/London" }, new Date("2027-03-27T12:00:00Z"), 2);
    // Sunday 28 March 2027 is the change day: 00:00 GMT, then 00:00 BST.
    expect(iso(windows[0]!.startsAt)).toBe("2027-03-21T00:00:00.000Z");
    expect(iso(windows[0]!.endsAt)).toBe("2027-03-28T00:00:00.000Z");
    expect(iso(windows[1]!.endsAt)).toBe("2027-04-03T23:00:00.000Z");
  });

  it("ends a cycle that began mid-week on the start day, never under a week", () => {
    const config = { weeks: 1, startDay: 1, timeZone: "UTC" };
    // Begins Friday: a week later is Friday, back to Monday would be 3 days, so the Monday after.
    expect(iso(cycleEnd(new Date("2027-01-08T15:00:00Z"), config))).toBe("2027-01-18T00:00:00.000Z");
    // Two weeks from a Wednesday snaps back to the Monday before (12 days).
    expect(iso(cycleEnd(new Date("2027-01-06T00:00:00Z"), { ...config, weeks: 2 }))).toBe("2027-01-18T00:00:00.000Z");
    // A new start day: from Monday's end to the following Thursday.
    expect(iso(cycleEnd(new Date("2027-01-18T00:00:00Z"), { weeks: 1, startDay: 4, timeZone: "UTC" }))).toBe("2027-01-28T00:00:00.000Z");
  });
});

describe("cycle helpers", () => {
  it("snapshot days are 00:00 UTC of the zone's day", () => {
    expect(iso(zoneDay(new Date("2027-01-11T01:00:00Z"), "America/New_York"))).toBe("2027-01-10T00:00:00.000Z");
    expect(iso(zoneDay(new Date("2027-01-10T23:30:00Z"), "Africa/Lagos"))).toBe("2027-01-11T00:00:00.000Z");
  });

  it("states and days left", () => {
    const cycle = { startsAt: new Date("2027-01-04T00:00:00Z"), endsAt: new Date("2027-01-18T00:00:00Z"), completedAt: null };
    expect(cycleState(cycle, new Date("2027-01-01T00:00:00Z"))).toBe("upcoming");
    expect(cycleState(cycle, new Date("2027-01-12T06:00:00Z"))).toBe("current");
    expect(daysLeft(cycle, new Date("2027-01-12T06:00:00Z"))).toBe(6);
    expect(daysLeft(cycle, new Date("2027-01-01T00:00:00Z"))).toBeNull();
    expect(cycleState({ ...cycle, completedAt: new Date() }, new Date("2027-01-12T00:00:00Z"))).toBe("completed");
  });

  it("median, lead days and percentages", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(daysApart(new Date("2027-01-01T00:00:00Z"), new Date("2027-01-04T12:00:00Z"))).toBe(3.5);
    expect(percent(1, 3)).toBe(33);
    expect(percent(0, 0)).toBeNull();
  });
});
