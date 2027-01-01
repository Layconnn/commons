// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://unused:unused@localhost:5432/unused";
  process.env.REDIS_URL ??= "redis://localhost:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
});

import { citationNumbers, citedIds, toCitedText, validateCited } from "./citations";

// Citations or nothing (H6 FRD, FR-11): unknown ids go, uncited elements go,
// and nothing left means not found.
describe("validateCited", () => {
  const ids = ["S1", "S2", "S3"];

  it("keeps only ids of the request and drops elements left without one", () => {
    const output = {
      status: "ANSWERED",
      paragraphs: [
        { text: "Decided.", sources: ["S1", "S9"] },
        { text: "Made up.", sources: ["S9"] },
        { text: "No cite.", sources: [] },
        { text: "Twice.", sources: ["S2", "S2"] },
      ],
    };
    const result = validateCited(output, ["paragraphs[]"], ids);
    expect(result.output.paragraphs).toEqual([{ text: "Decided.", sources: ["S1"] }, { text: "Twice.", sources: ["S2"] }]);
    expect(result.kept).toBe(2);
    expect(result.dropped).toBe(2);
    // The input is never changed.
    expect(output.paragraphs).toHaveLength(4);
  });

  it("walks nested lists and single fields, and drops sections left without bullets", () => {
    const brief = {
      headline: { text: "A busy week.", sources: ["S4"] },
      sections: [
        { title: "Decisions", bullets: [{ text: "One", sources: ["S1"] }, { text: "Two", sources: ["X"] }] },
        { title: "Pages", bullets: [{ text: "Gone", sources: ["X"] }] },
      ],
    };
    const result = validateCited(brief, ["headline", "sections[].bullets[]"], ids);
    expect(result.output.headline).toBeNull();
    expect(result.output.sections).toEqual([{ title: "Decisions", bullets: [{ text: "One", sources: ["S1"] }] }]);
    expect(result.kept).toBe(1);
    expect(result.dropped).toBe(3);
  });

  it("reports nothing kept when every citation is unknown (shown as not found)", () => {
    const result = validateCited({ paragraphs: [{ text: "Hm", sources: ["S999"] }] }, ["paragraphs[]"], ids);
    expect(result.kept).toBe(0);
    expect(result.output.paragraphs).toEqual([]);
  });

  it("ignores null fields and malformed elements", () => {
    const draft = { question: null, outcome: { text: "Use Postgres", sources: ["S2"] }, alternatives: [{ text: "x" }, "y"] };
    const result = validateCited(draft, ["question", "outcome", "alternatives[]"], ids);
    expect(result.output.question).toBeNull();
    expect(result.output.outcome).toEqual({ text: "Use Postgres", sources: ["S2"] });
    expect(result.output.alternatives).toEqual([]);
    expect(result.kept).toBe(1);
  });
});

describe("citation numbers", () => {
  const sources = [{ id: "S1" }, { id: "S2" }, { id: "S3" }];

  it("maps ids to the numbers shown, in order, once", () => {
    expect(citationNumbers(["S3", "S1", "S3", "S7"], sources)).toEqual([1, 3]);
    expect(toCitedText({ text: "Hi", sources: ["S2"] }, sources)).toEqual({ text: "Hi", cites: [2] });
  });

  it("collects every cited id", () => {
    const output = { paragraphs: [{ text: "a", sources: ["S1"] }], sections: [{ bullets: [{ text: "b", sources: ["S3"] }] }] };
    expect([...citedIds(output, ["paragraphs[]", "sections[].bullets[]"])].sort()).toEqual(["S1", "S3"]);
  });
});
