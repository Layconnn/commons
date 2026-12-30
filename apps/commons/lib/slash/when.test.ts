import { describe, expect, it } from "vitest";

import { parseDndUntil, parseWhen } from "./when";

// The /remind and /dnd time grammar (real time FRD, FR-51, FR-54; TDD test
// plan: zones and DST, past times roll forward, unclear input returns null).
// Monday 4 January 2027, 10:15 in Lagos (UTC+1, no DST).
const NOW = new Date("2027-01-04T09:15:00Z");
const LAGOS = "Africa/Lagos";
const at = (input: string, now = NOW, zone = LAGOS) => parseWhen(input, now, zone)?.at.toISOString() ?? null;
const rest = (input: string) => {
  const match = parseWhen(input, NOW, LAGOS);
  return match ? input.slice(match.length).trim() : null;
};

describe("parseWhen: relative times", () => {
  it("reads in N minutes, hours, days and weeks, and short forms", () => {
    expect(at("in 20 minutes")).toBe("2027-01-04T09:35:00.000Z");
    expect(at("in 2 hours")).toBe("2027-01-04T11:15:00.000Z");
    expect(at("in 3 days")).toBe("2027-01-07T09:15:00.000Z");
    expect(at("in 1 week")).toBe("2027-01-11T09:15:00.000Z");
    expect(at("in an hour")).toBe("2027-01-04T10:15:00.000Z");
    expect(at("in 5m")).toBe("2027-01-04T09:20:00.000Z");
    expect(at("in 1h30m")).toBe("2027-01-04T10:45:00.000Z");
  });

  it("leaves the rest of the text as what to remind about", () => {
    expect(rest("in 20 minutes stand up")).toBe("stand up");
    expect(rest("tomorrow at 9 review the deck")).toBe("review the deck");
    expect(rest("Friday at 3pm demo day")).toBe("demo day");
    expect(rest("Friday, call Ada")).toBe("call Ada");
  });
});

describe("parseWhen: days and times", () => {
  it("reads tomorrow (09:00 by default) and tomorrow at a time", () => {
    expect(at("tomorrow")).toBe("2027-01-05T08:00:00.000Z");
    expect(at("tomorrow at 9:30")).toBe("2027-01-05T08:30:00.000Z");
    expect(at("tomorrow 3pm")).toBe("2027-01-05T14:00:00.000Z");
  });

  it("reads weekday names, the next one after today", () => {
    expect(at("friday")).toBe("2027-01-08T08:00:00.000Z");
    expect(at("on fri")).toBe("2027-01-08T08:00:00.000Z");
    // Today is Monday: "monday" alone is next week, "monday at 5pm" is today.
    expect(at("monday")).toBe("2027-01-11T08:00:00.000Z");
    expect(at("monday at 5pm")).toBe("2027-01-04T16:00:00.000Z");
    expect(at("next monday at 5pm")).toBe("2027-01-11T16:00:00.000Z");
  });

  it("reads next week as Monday at 09:00", () => {
    expect(at("next week")).toBe("2027-01-11T08:00:00.000Z");
    expect(at("next week at 10")).toBe("2027-01-11T09:00:00.000Z");
  });

  it("reads at 9, at 9:30, at 14:00, 9am, noon, and rolls a past time to tomorrow", () => {
    expect(at("at 14:00")).toBe("2027-01-04T13:00:00.000Z");
    expect(at("14:00")).toBe("2027-01-04T13:00:00.000Z");
    expect(at("at 11")).toBe("2027-01-04T10:00:00.000Z");
    // 09:00 has passed today (it is 10:15): tomorrow.
    expect(at("at 9")).toBe("2027-01-05T08:00:00.000Z");
    expect(at("9am")).toBe("2027-01-05T08:00:00.000Z");
    expect(at("at 9:30")).toBe("2027-01-05T08:30:00.000Z");
    expect(at("3:15 pm")).toBe("2027-01-04T14:15:00.000Z");
    expect(at("noon")).toBe("2027-01-04T11:00:00.000Z");
    expect(at("12am")).toBe("2027-01-04T23:00:00.000Z");
  });

  it("reads time then day", () => {
    expect(at("at 3pm friday")).toBe("2027-01-08T14:00:00.000Z");
    expect(at("9am tomorrow")).toBe("2027-01-05T08:00:00.000Z");
  });

  it("reads ISO dates, with or without a time", () => {
    expect(at("2027-01-20")).toBe("2027-01-20T08:00:00.000Z");
    expect(at("2027-01-20 at 14:30")).toBe("2027-01-20T13:30:00.000Z");
    expect(at("2027-01-20T14:30")).toBe("2027-01-20T13:30:00.000Z");
  });
});

describe("parseWhen: zones and DST", () => {
  it("means the wall time in the member's zone", () => {
    expect(at("tomorrow at 9", NOW, "America/New_York")).toBe("2027-01-05T14:00:00.000Z");
    expect(at("tomorrow at 9", NOW, "Asia/Kolkata")).toBe("2027-01-05T03:30:00.000Z");
  });

  it("keeps 09:00 across a clock change", () => {
    // New York springs forward on Sunday 14 March 2027.
    const saturday = new Date("2027-03-13T15:00:00Z");
    expect(at("monday", saturday, "America/New_York")).toBe("2027-03-15T13:00:00.000Z");
    expect(at("tomorrow at 9", saturday, "America/New_York")).toBe("2027-03-14T13:00:00.000Z");
  });
});

describe("parseWhen: unclear input", () => {
  it("returns null for text that is not a time", () => {
    expect(at("next-ish Friday")).toBeNull();
    expect(at("review the deck")).toBeNull();
    expect(at("soon")).toBeNull();
    expect(at("in a bit")).toBeNull();
    expect(at("")).toBeNull();
  });

  it("does not read a bare number as a time, or impossible times and dates", () => {
    expect(at("3 slides")).toBeNull();
    expect(at("at 25:00")).toBeNull();
    expect(at("13pm")).toBeNull();
    expect(at("2027-02-30")).toBeNull();
  });

  it("returns null for a time already past that cannot roll forward", () => {
    expect(at("2026-12-01")).toBeNull();
    expect(at("today at 9")).toBeNull();
    expect(at("today")).toBeNull();
  });
});

describe("parseDndUntil", () => {
  it("reads durations and until a time", () => {
    expect(parseDndUntil("1h", NOW, LAGOS)?.toISOString()).toBe("2027-01-04T10:15:00.000Z");
    expect(parseDndUntil("30m", NOW, LAGOS)?.toISOString()).toBe("2027-01-04T09:45:00.000Z");
    expect(parseDndUntil("for 2 hours", NOW, LAGOS)?.toISOString()).toBe("2027-01-04T11:15:00.000Z");
    expect(parseDndUntil("until 9", NOW, LAGOS)?.toISOString()).toBe("2027-01-05T08:00:00.000Z");
    expect(parseDndUntil("until 5pm", NOW, LAGOS)?.toISOString()).toBe("2027-01-04T16:00:00.000Z");
    expect(parseDndUntil("until tomorrow", NOW, LAGOS)?.toISOString()).toBe("2027-01-05T08:00:00.000Z");
  });

  it("refuses anything it cannot read in full", () => {
    expect(parseDndUntil("a while", NOW, LAGOS)).toBeNull();
    expect(parseDndUntil("1h please", NOW, LAGOS)).toBeNull();
    expect(parseDndUntil("until later", NOW, LAGOS)).toBeNull();
  });
});
