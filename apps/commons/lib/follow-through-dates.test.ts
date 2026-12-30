import { describe, expect, it } from "vitest";

import { addDays, addMonths, dayString, formatDay, isDue, localToday, storedDay } from "./follow-through-dates";

describe("follow-through dates", () => {
  it("reads the browser's own calendar day", () => {
    expect(localToday(new Date(2027, 0, 5, 23, 30))).toBe("2027-01-05");
    expect(dayString(new Date(2027, 11, 31))).toBe("2027-12-31");
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("adds months for the quick picks, staying inside short months", () => {
    expect(addMonths("2027-01-15", 1)).toBe("2027-02-15");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-12-30", 3)).toBe("2027-03-30");
    expect(addMonths("2026-12-30", 12)).toBe("2027-12-30");
  });

  it("treats a stored day as a calendar day, due today or earlier", () => {
    expect(storedDay("2027-02-01T00:00:00.000Z")).toBe("2027-02-01");
    expect(isDue("2027-02-01T00:00:00.000Z", "2027-02-01")).toBe(true);
    expect(isDue(new Date("2027-01-20T00:00:00.000Z"), "2027-02-01")).toBe(true);
    expect(isDue("2027-02-02T00:00:00.000Z", "2027-02-01")).toBe(false);
    expect(isDue(null, "2027-02-01")).toBe(false);
  });

  it("formats the day without shifting it into the browser's zone", () => {
    expect(formatDay("2027-03-01T00:00:00.000Z")).toBe("Mar 1, 2027");
  });
});
