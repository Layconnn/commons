import { describe, expect, it } from "vitest";

import { liveDndUntil, liveStatusText, nextExpiry, presenceName, shortTime, stateLabel, typingLine } from "./presenceLabel";

const NOW = new Date("2026-12-31T10:00:00").getTime();
const at = (offsetMinutes: number) => new Date(NOW + offsetMinutes * 60_000);
const status = (overrides = {}) => ({ statusEmoji: null, statusText: null, statusExpiresAt: null, dndUntil: null, setAway: false, ...overrides });

describe("presence copy (FR-32 to FR-34)", () => {
  it("names a dot by person and state, with the status in the name", () => {
    expect(presenceName("Ada", "active", null, NOW)).toBe("Ada, Active");
    expect(presenceName("Ada", "away", status({ statusEmoji: "🌴", statusText: "On holiday" }), NOW)).toBe("Ada, Away, 🌴 On holiday");
    expect(presenceName("Ada", "dnd", status({ dndUntil: new Date("2026-12-31T14:00:00") }), NOW, "en-GB")).toBe("Ada, Do not disturb until 14:00");
  });

  it("drops a status or do not disturb once it has ended, without a refetch", () => {
    expect(liveStatusText(status({ statusText: "Focusing", statusExpiresAt: at(-1) }), NOW)).toBeNull();
    expect(liveStatusText(status({ statusText: "Focusing", statusExpiresAt: at(30) }), NOW)).toBe("Focusing");
    expect(liveStatusText(status({ statusText: "Away for good" }), NOW)).toBe("Away for good");
    expect(liveDndUntil(status({ dndUntil: at(-5) }), NOW)).toBeNull();
    expect(liveDndUntil(status({ dndUntil: at(5).toISOString() }), NOW)?.getTime()).toBe(at(5).getTime());
  });

  it("says when do not disturb ends: a time today, a weekday this week, a date later", () => {
    expect(stateLabel("dnd", new Date("2026-12-31T14:00:00"), NOW, "en-GB")).toBe("Do not disturb until 14:00");
    expect(shortTime(new Date("2027-01-01T09:00:00"), NOW, "en-GB")).toBe("Fri 09:00");
    expect(shortTime(new Date("2027-01-20T09:00:00"), NOW, "en-GB")).toBe("20 Jan 09:00");
    expect(stateLabel("away", null, NOW)).toBe("Away");
  });

  it("writes the typing line for one, two and several people (F9)", () => {
    expect(typingLine([])).toBe("");
    expect(typingLine(["Ada"])).toBe("Ada is typing…");
    expect(typingLine(["Ada", "Sam"])).toBe("Ada and Sam are typing…");
    expect(typingLine(["Ada", "Sam", "Lin"])).toBe("Several people are typing…");
  });

  it("finds the next moment something shown ends", () => {
    expect(nextExpiry([status({ statusText: "x", statusExpiresAt: at(30) }), status({ dndUntil: at(10) }), null], NOW)).toBe(at(10).getTime());
    expect(nextExpiry([status({ statusExpiresAt: at(-10) })], NOW)).toBeNull();
  });
});
