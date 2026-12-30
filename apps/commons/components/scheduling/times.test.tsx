import { describe, expect, it } from "vitest";

import { resolveChoice } from "./TimePicker";
import {
  formatWhen,
  fromLocalInput,
  REMINDER_BOUNDS,
  reminderPresets,
  SEND_LATER_BOUNDS,
  sendLaterPresets,
  snoozePresets,
  timeProblem,
  toLocalInput,
} from "./times";

// Thursday 31 December 2026, 14:20 in Lagos (UTC+1).
const now = new Date("2026-12-31T13:20:00Z");
const LAGOS = "Africa/Lagos";

describe("send later and reminder times (F11, F12)", () => {
  it("offers the FRD's send later presets in the viewer's zone", () => {
    const presets = sendLaterPresets(now, LAGOS);
    expect(presets.map((preset) => preset.label)).toEqual(["In 30 minutes", "Tomorrow at 09:00", "Next Monday at 09:00"]);
    expect(presets[0]!.at.toISOString()).toBe("2026-12-31T13:50:00.000Z");
    expect(presets[1]!.at.toISOString()).toBe("2027-01-01T08:00:00.000Z");
    // Thursday → Monday 4 January.
    expect(presets[2]!.at.toISOString()).toBe("2027-01-04T08:00:00.000Z");
  });

  it("offers the reminder and snooze presets", () => {
    expect(reminderPresets(now, LAGOS).map((preset) => preset.label)).toEqual(["In 20 minutes", "In 1 hour", "In 3 hours", "Tomorrow at 09:00", "Next week (Monday 09:00)"]);
    expect(reminderPresets(now, LAGOS)[2]!.at.getTime() - now.getTime()).toBe(3 * 3_600_000);
    expect(snoozePresets(now, LAGOS).map((preset) => preset.label)).toEqual(["20 minutes", "1 hour", "Tomorrow at 09:00"]);
  });

  it("reads and writes datetime-local values in a zone, across a daylight saving change", () => {
    expect(toLocalInput(now, LAGOS)).toBe("2026-12-31T14:20");
    expect(fromLocalInput("2027-01-04T09:00", LAGOS)!.toISOString()).toBe("2027-01-04T08:00:00.000Z");
    // London in summer is UTC+1, in winter UTC+0.
    expect(fromLocalInput("2027-07-01T09:00", "Europe/London")!.toISOString()).toBe("2027-07-01T08:00:00.000Z");
    expect(fromLocalInput("2027-01-04T09:00", "Europe/London")!.toISOString()).toBe("2027-01-04T09:00:00.000Z");
    expect(fromLocalInput("not a time", LAGOS)).toBeNull();
    expect(fromLocalInput("2027-13-01T09:00", LAGOS)).toBeNull();
  });

  it("keeps custom times within the bounds: 2 minutes (send later) or 1 minute (reminders) to a year", () => {
    expect(timeProblem(new Date(now.getTime() + 60_000), now, SEND_LATER_BOUNDS)).toBe("Pick a time at least 2 minutes from now.");
    expect(timeProblem(new Date(now.getTime() + 60_000), now, REMINDER_BOUNDS)).toBeNull();
    expect(timeProblem(new Date(now.getTime() + 30_000), now, REMINDER_BOUNDS)).toBe("Pick a time at least a minute from now.");
    expect(timeProblem(new Date(now.getTime() + 400 * 86_400_000), now, SEND_LATER_BOUNDS)).toBe("Pick a time within a year.");
    expect(timeProblem(null, now, SEND_LATER_BOUNDS)).toBe("Pick a date and time.");
  });

  it("resolves a preset or a custom choice", () => {
    const presets = sendLaterPresets(now, LAGOS);
    expect(resolveChoice({ preset: "tomorrow", custom: "" }, presets, LAGOS, SEND_LATER_BOUNDS, now)).toEqual({ at: presets[1]!.at, problem: null });
    expect(resolveChoice({ preset: "custom", custom: "2027-02-01T10:30" }, presets, LAGOS, SEND_LATER_BOUNDS, now)).toEqual({ at: new Date("2027-02-01T09:30:00Z"), problem: null });
    expect(resolveChoice({ preset: "custom", custom: "2026-12-31T14:21" }, presets, LAGOS, SEND_LATER_BOUNDS, now).problem).toBe("Pick a time at least 2 minutes from now.");
  });

  it("says when in words: today, tomorrow, a weekday this week, then the date", () => {
    expect(formatWhen(new Date("2026-12-31T15:00:00Z"), LAGOS, now)).toBe("Today 16:00");
    expect(formatWhen(new Date("2027-01-01T08:00:00Z"), LAGOS, now)).toBe("Tomorrow 09:00");
    expect(formatWhen(new Date("2027-01-04T08:00:00Z"), LAGOS, now)).toBe("Mon 09:00");
    expect(formatWhen(new Date("2027-01-12T08:00:00Z"), LAGOS, now)).toBe("Tue 12 Jan 2027, 09:00");
    expect(formatWhen(new Date("2026-12-30T08:00:00Z"), LAGOS, now)).toBe("Yesterday 09:00");
  });
});
