import { describe, expect, it } from "vitest";

import { actionLabel, activeAuditFilters, auditFilters, EMPTY_AUDIT_VIEW, parseAuditQuery, serializeAuditQuery, valueLabel, valueText } from "./audit-filters";
import { adminEventHref, adminEventPage } from "./audit-links";

const person = "c000000000000000000000001";
const team = "c000000000000000000000002";

describe("the audit log's address (H7 FR-28)", () => {
  it("gives back the view it was made from, in one order", () => {
    const query = `people=${person}&team=${team}&area=members&action=MEMBER_ROLE_CHANGED%2CPOLICY_CHANGED&item=Ada&via=API%2CSCIM&when=custom&from=2026-12-01&to=2026-12-31`;
    const view = parseAuditQuery(query);
    expect(serializeAuditQuery(view)).toBe(query);
    expect(activeAuditFilters(view)).toBe(7);
    expect(parseAuditQuery(`via=SCIM,API&people=${person}`).via).toEqual(["API", "SCIM"]);
  });

  it("drops what it does not know", () => {
    const view = parseAuditQuery("people=me,<script>&team=x&area=everything&action=drop table&via=FAX&when=yesterday&from=2026-12-01&page=3");
    expect(serializeAuditQuery(view)).toBe("");
    expect(activeAuditFilters(view)).toBe(0);
    expect(auditFilters(view)).toEqual({});
    expect(parseAuditQuery("when=custom&from=2026-13-45").from).toBeUndefined();
  });

  it("reads presets and days at the reader's midnight", () => {
    const now = new Date(2027, 0, 3, 15, 30);
    expect(auditFilters({ ...EMPTY_AUDIT_VIEW, when: "today" }, now)).toEqual({ from: new Date(2027, 0, 3) });
    expect(auditFilters({ ...EMPTY_AUDIT_VIEW, when: "7d" }, now)).toEqual({ from: new Date(2026, 11, 28) });
    expect(auditFilters({ ...EMPTY_AUDIT_VIEW, when: "30d" }, now)).toEqual({ from: new Date(2026, 11, 5) });
    expect(auditFilters({ ...EMPTY_AUDIT_VIEW, when: "custom", from: "2026-12-01", to: "2026-12-02" }, now)).toEqual({ from: new Date(2026, 11, 1), to: new Date(2026, 11, 2, 23, 59, 59, 999) });
  });
});

describe("words for entries (F5.1)", () => {
  it("names actions and values", () => {
    expect(actionLabel("MEMBER_ROLE_CHANGED")).toBe("Member role changed");
    expect(actionLabel("SSO_SIGN_IN_FAILED")).toBe("SSO sign in failed");
    expect(actionLabel("GITHUB_CONNECTED")).toBe("GitHub connected");
    expect(valueLabel("previousRole")).toBe("Previous role");
    expect(valueText(["a", "b"])).toBe("a, b");
    expect(valueText({ lowestRole: "ADMIN", empty: null })).toBe("Lowest role: ADMIN; Empty: None");
    expect(valueText({})).toBe("None");
    expect(valueText(true)).toBe("Yes");
  });

  it("links an admin event to a built page its reader can open", () => {
    expect(adminEventPage("WEBHOOK_CREATED")).toBe("webhooks");
    expect(adminEventPage("SCIM_USER_CREATED")).toBe("scim");
    expect(adminEventPage("INVITE_CREATED")).toBeNull();
    expect(adminEventHref("w1", "SSO_ENABLED", ["audit"])).toBeNull();
  });
});
