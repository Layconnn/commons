// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://unused:unused@localhost:5432/unused";
  process.env.REDIS_URL ??= "redis://localhost:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
});

import { buildAnswerTsQuery, mergePack, trimPack } from "./retrieve";
import type { Source } from "./sources";

// Retrieval (H6 FRD, FR-14): any important word may match a natural
// question; packs keep decisions first and fit their budget.
describe("buildAnswerTsQuery", () => {
  it("drops stop words, ORs the rest, and prefixes words of five letters or more", () => {
    expect(buildAnswerTsQuery("What did we decide about search?")).toBe("decide:* | search:*");
    expect(buildAnswerTsQuery("Why Postgres and not ES")).toBe("postgres:* | es");
  });

  it("is injection-proof: only letters, digits and underscores reach tsquery", () => {
    const query = buildAnswerTsQuery("search') | !(drop & table:* <-> x");
    expect(query).toBe("search:* | drop | table:*");
    expect(query).not.toMatch(/[()!&<>']/);
  });

  it("returns null when nothing important is left", () => {
    expect(buildAnswerTsQuery("what is it?")).toBeNull();
    expect(buildAnswerTsQuery("   ")).toBeNull();
    expect(buildAnswerTsQuery("!!! ???")).toBeNull();
  });

  it("keeps at most 12 distinct terms", () => {
    const words = Array.from({ length: 20 }, (_, index) => `word${String.fromCharCode(97 + index)}`).join(" ");
    expect(buildAnswerTsQuery(`${words} worda worda`)!.split(" | ")).toHaveLength(12);
  });
});

const candidate = (type: Source["type"], refId: string, text = "x".repeat(100)): Omit<Source, "id"> => ({
  type, refId, workspaceId: "w1", title: refId, place: "", author: null, date: new Date(0), text, href: `/${refId}`, updatedAt: new Date(0),
});

describe("packs", () => {
  it("puts decisions first, numbers S1…Sn, and fits the character budget", () => {
    const pack = trimPack([candidate("message", "m1"), candidate("decision", "x1"), candidate("page", "p1", "y".repeat(5000)), candidate("comment", "c1")], 1_000);
    expect(pack.map((source) => [source.id, source.refId])).toEqual([["S1", "x1"], ["S2", "m1"], ["S3", "c1"]]);
  });

  it("keeps at most maxSources", () => {
    const many = Array.from({ length: 30 }, (_, index) => candidate("comment", `c${index}`));
    expect(trimPack(many, 1_000_000, 20)).toHaveLength(20);
  });

  it("decisions lead, scope content comes before other retrieved items, and nothing repeats (FR-14, FR-26)", () => {
    const pack = mergePack([candidate("page", "p1"), candidate("decision", "x9")], [candidate("message", "m1"), candidate("decision", "x1"), candidate("page", "p1")], 100_000);
    expect(pack.map((source) => source.refId)).toEqual(["x9", "x1", "p1", "m1"]);
  });
});
