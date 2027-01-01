import { describe, expect, it } from "vitest";

import { ACTIVITY_AREA, AUDIT_ACTIONS, AUDIT_AREA, auditSentence, viaSuffix } from "./audit-labels";
import { authorityFromSummary, authorityLabel } from "./authority";
import { CAPABILITIES, CAPABILITY_KEYS, DEFAULT_LOWEST, ORGANIZATION_PAGES, roleHolds, sortAuthorities } from "./capabilities";
import { WEBHOOK_CATALOG, webhookEventFor } from "./webhook-events";

describe("capabilities (H7 FR-14 to FR-18)", () => {
  it("defines every key once, with its default among the allowed roles", () => {
    expect(CAPABILITIES.map((item) => item.key)).toEqual([...CAPABILITY_KEYS]);
    for (const item of CAPABILITIES) expect(item.allowedLowest).toContain(item.defaultLowest);
  });

  it("defaults equal the matrix before H7", () => {
    const held = (role: "MEMBER" | "ADMIN" | "OWNER") => CAPABILITY_KEYS.filter((key) => roleHolds(role, DEFAULT_LOWEST[key]));
    expect(held("MEMBER")).toEqual(["CREATE_DISCUSSION", "PROPOSE_DECISION", "CREATE_CHANNEL", "CREATE_PAGE", "USE_API"]);
    expect(held("ADMIN")).toEqual(CAPABILITY_KEYS.filter((key) => key !== "EXPORT_WORKSPACE"));
    expect(held("OWNER")).toEqual([...CAPABILITY_KEYS]);
  });

  it("owners hold everything, and nobody else holds a NOBODY capability", () => {
    expect(roleHolds("OWNER", "NOBODY")).toBe(true);
    expect(roleHolds("ADMIN", "NOBODY")).toBe(false);
    expect(roleHolds("ADMIN", "OWNER")).toBe(false);
  });

  it("orders authorities role, person, team", () => {
    expect(sortAuthorities(["grant:team:t1", "grant:person", "role:ADMIN"])).toEqual(["role:ADMIN", "grant:person", "grant:team:t1"]);
  });

  it("names the role that finalized, and nothing for older decisions", () => {
    expect(authorityLabel("role:ADMIN")).toBe("Admin");
    expect(authorityLabel(null)).toBeNull();
    expect(authorityLabel("role:SOMETHING")).toBeNull();
  });

  it("names a personal grant and a team's grant (FR-18)", () => {
    const teams = [{ id: "t1", name: "Architecture" }, { id: "t2", name: "Platform Team" }];
    expect(authorityLabel("grant:person")).toBe("personal grant");
    expect(authorityLabel("grant:team:t1", teams)).toBe("Architecture team grant");
    expect(authorityLabel("grant:team:t2", teams)).toBe("Platform Team grant");
    expect(authorityLabel("grant:team:gone", teams)).toBe("team grant");
  });

  it("reads the authority from an activity summary", () => {
    expect(authorityFromSummary({ authority: "role:OWNER" })).toBe("Owner");
    expect(authorityFromSummary({ authority: "grant:team:t1", authorityTeam: "Architecture" })).toBe("Architecture team grant");
    expect(authorityFromSummary({ question: "Use PostgreSQL" })).toBeNull();
    expect(authorityFromSummary(null)).toBeNull();
  });

  it("lists each Organization page once", () => {
    expect(new Set(ORGANIZATION_PAGES.map((page) => page.key)).size).toBe(ORGANIZATION_PAGES.length);
  });
});

describe("audit labels (FR-4, FR-27)", () => {
  it("gives every action an area and a sentence", () => {
    for (const action of AUDIT_ACTIONS) {
      expect(AUDIT_AREA[action]).toBeTruthy();
      const sentence = auditSentence(action, { label: "Target" }, {});
      expect(sentence.length).toBeGreaterThan(5);
      expect(sentence).not.toMatch(/undefined|null|\[object/);
    }
  });

  it("says how an action was made, except for the app", () => {
    expect(viaSuffix("API", "ci-bot")).toBe("via API · ci-bot");
    expect(viaSuffix("APP", null)).toBeNull();
    expect(viaSuffix(null)).toBeNull();
  });

  it("puts team and import activity in an area", () => {
    for (const kind of ["TEAM_CREATED", "TEAM_MEMBERS_CHANGED", "IMPORT_COMPLETED", "IMPORT_UNDONE"]) expect(ACTIVITY_AREA[kind]).toBeTruthy();
  });
});

describe("the webhook catalog (FR-42)", () => {
  it("has unique types, and maps kinds to them", () => {
    const types = WEBHOOK_CATALOG.map((entry) => entry.type);
    expect(new Set(types).size).toBe(types.length);
    expect(webhookEventFor("DECISION_FINALIZED")).toBe("decision.finalized");
    expect(webhookEventFor("TEAM_CREATED")).toBe("team.created");
    expect(webhookEventFor("NOT_A_KIND")).toBeNull();
  });
});
