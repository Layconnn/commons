import { describe, expect, it } from "vitest";

import { AUDIT_CSV_COLUMNS, auditCsvRow, auditFileName, auditFileRows, auditFileStart, type AuditExportEntry } from "./audit-csv";

const entry = (overrides: Partial<AuditExportEntry> = {}): AuditExportEntry => ({
  id: "e1",
  source: "admin",
  at: new Date("2027-01-03T10:15:00.000Z"),
  actor: { id: "u1", label: 'Ada "Countess" Lovelace', role: "ADMIN", roleNow: "MEMBER", teams: [{ id: "t1", handle: "architecture" }, { id: "t2", handle: "platform" }], guest: false, emailDomain: null, avatarKey: null },
  via: { kind: "API", label: "ci-bot" },
  area: "members",
  action: "CAPABILITY_GRANTED",
  sentence: "granted Finalize decisions to @architecture",
  target: { type: "TEAM", id: "t1", label: "-1+1", href: null },
  details: { values: { scope: "TEAM_OWN" }, ip: "203.0.113.9", device: "Chrome on Windows" },
  values: { scope: "TEAM_OWN" },
  ...overrides,
});

describe("the audit log as a file (H7 FR-29)", () => {
  it("writes CSV with a byte order mark, quoting, CRLF and harmless formulas", () => {
    expect(auditFileStart("csv")).toBe(`\uFEFF${AUDIT_CSV_COLUMNS.join(",")}\r\n`);
    expect(auditCsvRow(entry())).toHaveLength(AUDIT_CSV_COLUMNS.length);
    expect(auditFileRows("csv", [entry()])).toBe(
      `2027-01-03T10:15:00.000Z,"Ada ""Countess"" Lovelace",u1,ADMIN,architecture platform,API,ci-bot,CAPABILITY_GRANTED,TEAM,t1,'-1+1,"{""scope"":""TEAM_OWN""}",203.0.113.9,Chrome on Windows\r\n`,
    );
    expect(auditFileRows("csv", [])).toBe("");
  });

  it("writes one JSON object a line with the same fields", () => {
    expect(auditFileStart("jsonl")).toBe("");
    const lines = auditFileRows("jsonl", [entry(), entry({ source: "activity", details: undefined, actor: { ...entry().actor, role: null, teams: [] } })]).trimEnd().split("\n").map((line) => JSON.parse(line));
    expect(lines[0]).toEqual({
      time: "2027-01-03T10:15:00.000Z", actor: 'Ada "Countess" Lovelace', actorId: "u1", role: "ADMIN", teams: ["architecture", "platform"], via: "API", tokenOrImport: "ci-bot",
      action: "CAPABILITY_GRANTED", itemType: "TEAM", itemId: "t1", itemLabel: "-1+1", details: { scope: "TEAM_OWN" }, ip: "203.0.113.9", device: "Chrome on Windows",
    });
    expect(lines[1].role).toBe("MEMBER (now)");
    expect(lines[1].ip).toBeNull();
  });

  it("names the file by workspace and day", () => {
    expect(auditFileName("acme", "jsonl", new Date("2027-01-03T23:00:00Z"))).toBe("acme-audit-log-2027-01-03.jsonl");
  });
});
