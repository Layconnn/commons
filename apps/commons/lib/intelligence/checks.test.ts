import { describe, expect, it } from "vitest";

import { byVerdict, interruptingVerdicts, replaceTarget } from "./checks";

const item = (id: string, verdict: "DUPLICATE" | "CONTRADICTS" | "RELATED" | "UNRELATED", status: "PROPOSED" | "DECIDED" | "SUPERSEDED" = "DECIDED") => ({ verdict, candidate: { id, status } });

describe("check verdicts (H6 FR-38, FR-39)", () => {
  it("orders contradictions, then duplicates, then related, keeping the order within each", () => {
    expect(byVerdict([item("a", "RELATED"), item("b", "DUPLICATE"), item("c", "CONTRADICTS"), item("d", "CONTRADICTS")]).map((v) => v.candidate.id)).toEqual(["c", "d", "b", "a"]);
  });

  it("interrupts only for duplicates and contradictions", () => {
    expect(interruptingVerdicts([item("a", "RELATED"), item("b", "UNRELATED"), item("c", "DUPLICATE")]).map((v) => v.candidate.id)).toEqual(["c"]);
    expect(interruptingVerdicts([item("a", "RELATED")])).toEqual([]);
  });

  it("replaces the first decided decision the dialog names", () => {
    expect(replaceTarget([item("a", "CONTRADICTS", "PROPOSED"), item("b", "DUPLICATE"), item("c", "CONTRADICTS")])?.candidate.id).toBe("c");
    expect(replaceTarget([item("a", "CONTRADICTS", "PROPOSED"), item("b", "RELATED")])).toBeNull();
  });
});
