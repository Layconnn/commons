import { describe, expect, it } from "vitest";

import { auditSentence } from "./audit-labels";
import { isShorter, pendingStart, retentionLabel } from "./retention";

describe("retention periods (H7 FR-70, FR-73)", () => {
  it("names them", () => {
    expect([null, 30, 90, 365, 730].map(retentionLabel)).toEqual(["forever", "30 days", "90 days", "1 year", "2 years"]);
  });

  it("knows a shorter period, forever being the longest", () => {
    expect(isShorter(90, null)).toBe(true);
    expect(isShorter(30, 90)).toBe(true);
    expect(isShorter(365, 90)).toBe(false);
    expect(isShorter(90, 90)).toBe(false);
    expect(isShorter(null, 30)).toBe(false);
  });

  it("is pending only while the notice runs", () => {
    const now = new Date("2027-01-03T12:00:00Z");
    const later = new Date("2027-01-10T12:00:00Z");
    expect(pendingStart({ messageRetentionDays: 90, retentionStartsAt: later }, now)).toEqual(later);
    expect(pendingStart({ messageRetentionDays: 90, retentionStartsAt: later.toISOString() }, now)).toEqual(later);
    expect(pendingStart({ messageRetentionDays: 90, retentionStartsAt: now }, now)).toBeNull();
    expect(pendingStart({ messageRetentionDays: 90, retentionStartsAt: null }, now)).toBeNull();
    expect(pendingStart({ messageRetentionDays: null, retentionStartsAt: later }, now)).toBeNull();
  });

  it("reads in the audit log", () => {
    expect(auditSentence("RETENTION_CHANGED", { label: "Acme" }, { kind: "messages", label: "90 days" })).toBe("changed message retention to 90 days");
    expect(auditSentence("RETENTION_CHANGED", { label: "Acme" }, { kind: "audit", label: "2 years" })).toBe("changed audit event retention to 2 years");
  });
});
