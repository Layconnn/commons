import { describe, expect, it } from "vitest";

import { extractTeamHandles, suggestTeamHandle } from "./team-handles";

describe("extractTeamHandles", () => {
  it("finds handles with dashes, in order, once each", () => {
    expect(extractTeamHandles("Hi @Design-Ops, @qa and (@platform) @qa.")).toEqual(["design-ops", "qa", "platform"]);
  });
  it("treats a trailing dash as punctuation too", () => {
    expect(extractTeamHandles("@platform- see below")).toEqual(["platform-", "platform"]);
  });
  it("ignores emails, paths and longer words", () => {
    expect(extractTeamHandles(`dev@platform.test /@platform @${"a".repeat(31)} @platform@host`)).toEqual([]);
  });
});

describe("suggestTeamHandle", () => {
  it("makes a handle from a name", () => {
    expect(suggestTeamHandle("Platform & Infra")).toBe("platform-infra");
    expect(suggestTeamHandle("  Équipe Données ")).toBe("equipe-donnees");
    expect(suggestTeamHandle("x".repeat(40))).toHaveLength(30);
    expect(suggestTeamHandle("!!")).toBe("");
  });
});
