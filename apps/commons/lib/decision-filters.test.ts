import { describe, expect, it } from "vitest";

import { hasFilters, pagePath, parseFilters, serializeFilters, viewHref } from "./decision-filters";

// The one filter codec (signature depth TDD; FRD FR-34, FR-38).
const member = "cjld2cjxh0000qzrmn831i7rn";

describe("decision filters", () => {
  it("round-trips filters in a fixed key order", () => {
    const filters = { confidence: "HIGH", type: "ADR", owner: member, status: "DECIDED" } as const;
    const query = serializeFilters(filters);
    expect(query).toBe(`type=ADR&owner=${member}&status=DECIDED&confidence=HIGH`);
    expect(parseFilters(`?${query}`)).toEqual({ filters, dropped: [] });
    expect(parseFilters(new URLSearchParams(query)).filters).toEqual(filters);
  });

  it("drops unknown keys and values and reports them", () => {
    expect(parseFilters("type=MEMO&status=PROPOSED&sort=new&owner=none")).toEqual({ filters: { status: "PROPOSED", owner: "none" }, dropped: ["type", "sort"] });
    expect(parseFilters("owner=not-an-id").dropped).toEqual(["owner"]);
    expect(parseFilters("type=ADR&type=RFC").filters).toEqual({ type: "ADR" });
  });

  it("filters by owning team, or by none (H7 FR-12)", () => {
    expect(parseFilters(`team=${member}`)).toEqual({ filters: { team: member }, dropped: [] });
    expect(parseFilters("team=none").filters).toEqual({ team: "none" });
    expect(parseFilters("team=Architecture").filters).toEqual({});
    expect(serializeFilters({ team: "none" })).toBe("team=none");
  });

  it("keeps only the page's filters", () => {
    expect(parseFilters("type=ADR&health=no-owner&confidence=LOW", "GRAPH")).toEqual({ filters: { type: "ADR" }, dropped: ["health", "confidence"] });
    expect(serializeFilters({ type: "ADR", health: "no-owner" }, "TIMELINE")).toBe("type=ADR");
    expect(parseFilters("health=outcome-due").filters).toEqual({ health: "outcome-due" });
  });

  it("drops an owner who is no longer a member (FR-38)", () => {
    expect(parseFilters(`owner=${member}`, "DECISIONS", { knownOwners: new Set() }).dropped).toEqual(["owner"]);
    expect(parseFilters(`owner=${member}`, "DECISIONS", { knownOwners: new Set([member]) }).filters).toEqual({ owner: member });
    expect(parseFilters("owner=none", "DECISIONS", { knownOwners: new Set() }).filters).toEqual({ owner: "none" });
  });

  it("leaves the saved view key alone: neither a filter nor dropped", () => {
    expect(parseFilters("status=DECIDED&view=v1")).toEqual({ filters: { status: "DECIDED" }, dropped: [] });
  });

  it("builds the address a saved view opens", () => {
    expect(pagePath("w1", "TIMELINE")).toBe("/workspace/w1/decisions/timeline");
    expect(viewHref("w1", "DECISIONS", "status=DECIDED&junk=1")).toBe("/workspace/w1/decisions?status=DECIDED");
    expect(viewHref("w1", "DISCUSSIONS", "type=ADR")).toBe("/workspace/w1/discussions");
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ type: "RFC" })).toBe(true);
  });
});
