import { describe, expect, it } from "vitest";

import { dayIn, inReviewWindow, isVerificationExpired, reviewLine, verificationEnd, verificationView } from "./verification";

// Verified pages (knowledge FRD, FR-59 to FR-61): days at 00:00 UTC, judged in a zone.

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe("verification dates", () => {
  it("reads the calendar day in a time zone, UTC when unset or unknown", () => {
    const now = new Date("2027-04-02T23:30:00Z");
    expect(dayIn(now, "UTC").toISOString()).toBe("2027-04-02T00:00:00.000Z");
    expect(dayIn(now, "Africa/Lagos").toISOString()).toBe("2027-04-03T00:00:00.000Z");
    expect(dayIn(now, "America/New_York").toISOString()).toBe("2027-04-02T00:00:00.000Z");
    expect(dayIn(now, null).toISOString()).toBe("2027-04-02T00:00:00.000Z");
    expect(dayIn(now, "Not/AZone").toISOString()).toBe("2027-04-02T00:00:00.000Z");
  });

  it("runs out on the expiry day in the owner's zone (FR-60)", () => {
    const now = new Date("2027-04-02T23:30:00Z");
    expect(isVerificationExpired(day("2027-04-03"), "UTC", now)).toBe(false);
    expect(isVerificationExpired(day("2027-04-03"), "Africa/Lagos", now)).toBe(true);
    expect(isVerificationExpired(day("2027-04-01"), "UTC", now)).toBe(true);
  });

  it("ends a preset period from the verifier's today, and a chosen day 1 to 730 days ahead (FR-59)", () => {
    const now = new Date("2027-01-10T12:00:00Z");
    expect(verificationEnd({ days: 30 }, "UTC", now)?.toISOString()).toBe("2027-02-09T00:00:00.000Z");
    expect(verificationEnd({ days: 365 }, "UTC", now)?.toISOString()).toBe("2028-01-10T00:00:00.000Z");
    expect(verificationEnd({ until: "2027-01-11" }, "UTC", now)?.toISOString()).toBe("2027-01-11T00:00:00.000Z");
    // Today is too soon wherever the member is; two years and a day is too far.
    expect(verificationEnd({ until: "2027-01-09" }, "UTC", now)).toBeNull();
    expect(verificationEnd({ until: "2029-01-12" }, "UTC", now)).toBeNull();
    expect(verificationEnd({ until: "2029-01-10" }, "UTC", now)?.toISOString()).toBe("2029-01-10T00:00:00.000Z");
    expect(verificationEnd({ until: "not-a-day" }, "UTC", now)).toBeNull();
  });

  it("opens the review window 7 days before the expiry day", () => {
    const today = day("2027-03-27");
    expect(inReviewWindow(day("2027-04-03"), today)).toBe(true);
    expect(inReviewWindow(day("2027-04-04"), today)).toBe(false);
    expect(inReviewWindow(day("2027-03-01"), today)).toBe(true);
  });

  it("describes the verification as everyone sees it, counting distinct editors (FR-61)", () => {
    const now = new Date("2027-04-03T08:00:00Z");
    const fields = { verifiedAt: day("2027-01-01"), verifiedByLabel: "Ada", verifiedUntil: day("2027-04-03"), editorsSinceVerified: ["a", "b", "a"] };
    expect(verificationView(fields, "UTC", now)).toEqual({ verifiedAt: day("2027-01-01"), verifiedByLabel: "Ada", verifiedUntil: day("2027-04-03"), expired: true, editedSinceBy: 2 });
    expect(verificationView({ ...fields, verifiedUntil: day("2027-05-01") }, "UTC", now)?.expired).toBe(false);
    expect(verificationView({ ...fields, verifiedAt: null }, "UTC", now)).toBeNull();
    expect(verificationView({ ...fields, verifiedByLabel: null }, "UTC", now)?.verifiedByLabel).toBe("a former member");
    expect(reviewLine(day("2027-04-03"), false)).toBe("Verification runs out on 3 Apr 2027.");
    expect(reviewLine(day("2027-04-03"), true)).toBe("Verification ran out on 3 Apr 2027.");
  });
});
