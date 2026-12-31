import { describe, expect, it } from "vitest";

import { branchName, findClosingKeys, findDecisionUrls, findKeys, formatKey, isValidPrefix, parseKey, proposePrefix } from "./keys";

// Task keys (work TDD, test plan; FRD FR-2, FR-13, FR-51, FR-55).

describe("prefixes", () => {
  it("proposes up to three letters of the first word, padded from the next words", () => {
    expect(proposePrefix("Commons")).toBe("COM");
    expect(proposePrefix("Acme Platform")).toBe("ACM");
    expect(proposePrefix("AI Lab")).toBe("AIL");
    expect(proposePrefix("x y z")).toBe("XYZ");
    expect(proposePrefix("Équipe Rouge")).toBe("EQU");
    expect(proposePrefix("go-to-market")).toBe("GOT");
  });

  it("falls back to WS when the name has fewer than two letters", () => {
    expect(proposePrefix("7")).toBe("WS");
    expect(proposePrefix("Q")).toBe("WS");
    expect(proposePrefix("  ")).toBe("WS");
    expect(proposePrefix("日本")).toBe("WS");
  });

  it("validates 2 to 5 letters or digits starting with a letter", () => {
    expect(isValidPrefix("CO")).toBe(true);
    expect(isValidPrefix("COM42")).toBe(true);
    expect(isValidPrefix("C")).toBe(false);
    expect(isValidPrefix("COMMON")).toBe(false);
    expect(isValidPrefix("4COM")).toBe(false);
    expect(isValidPrefix("com")).toBe(false);
    expect(isValidPrefix("CO-M")).toBe(false);
  });
});

describe("keys", () => {
  it("formats and parses keys in any case, with aliases", () => {
    expect(formatKey("COM", 42)).toBe("COM-42");
    expect(parseKey("com-42", ["COM"])).toEqual({ prefix: "COM", number: 42, key: "COM-42" });
    expect(parseKey(" OLD-7 ", ["COM", "OLD"])).toEqual({ prefix: "OLD", number: 7, key: "OLD-7" });
    expect(parseKey("COM-0", ["COM"])).toBeNull();
    expect(parseKey("COM-1234567", ["COM"])).toBeNull();
    expect(parseKey("ACM-4", ["COM"])).toBeNull();
    expect(parseKey("COM-4 and more", ["COM"])).toBeNull();
    expect(parseKey("COM-4", [])).toBeNull();
  });

  it("finds keys at word boundaries, de-duplicated, at most 20", () => {
    const prefixes = ["COM", "OLD"];
    expect(findKeys("Fix COM-42 and com-42, then OLD-3", prefixes).map((key) => key.key)).toEqual(["COM-42", "OLD-3"]);
    // Branches and paths separate keys from their surroundings.
    expect(findKeys("feature/com-42-add-search-index", prefixes).map((key) => key.key)).toEqual(["COM-42"]);
    expect(findKeys("feat_COM-9", prefixes).map((key) => key.key)).toEqual(["COM-9"]);
    // Inside a longer word or number: not a key.
    expect(findKeys("XCOM-42 COM-42a COM-420", prefixes).map((key) => key.key)).toEqual(["COM-420"]);
    expect(findKeys("ACOM-1 COMX-2", prefixes)).toEqual([]);
    const many = Array.from({ length: 30 }, (_, index) => `COM-${index + 1}`).join(" ");
    expect(findKeys(many, prefixes)).toHaveLength(20);
    expect(findKeys("COM-1", [])).toEqual([]);
  });

  it("prefers the longer of two overlapping prefixes", () => {
    expect(findKeys("COMM-5 COM-6", ["COM", "COMM"]).map((key) => key.key)).toEqual(["COMM-5", "COM-6"]);
  });

  it("marks keys after closing keywords in every form", () => {
    const text = "Closes COM-1. fixes: COM-2, resolved COM-3; Fix COM-4 close com-5 RESOLVE COM-6 fixed COM-7 closed COM-8 resolves COM-9 refs COM-10";
    expect(findClosingKeys(text, ["COM"]).map((key) => key.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(findClosingKeys("prefix COM-1 and enclose COM-2", ["COM"])).toEqual([]);
    expect(findClosingKeys("fixes\nCOM-3", ["COM"]).map((key) => key.key)).toEqual(["COM-3"]);
  });
});

describe("branch names", () => {
  it("uses the key and the title's ASCII words, lower case, cut at a word to 40", () => {
    expect(branchName("COM", 42, "Add search index")).toBe("com-42-add-search-index");
    expect(branchName("COM", 1, "Café: résumé & naïve!")).toBe("com-1-cafe-resume-naive");
    expect(branchName("COM", 2, "!!!")).toBe("com-2");
    const long = branchName("COM", 3, "Rewrite the notification delivery pipeline to use queues everywhere");
    expect(long.slice("com-3-".length).length).toBeLessThanOrEqual(40);
    expect(long).toBe("com-3-rewrite-the-notification-delivery");
  });
});

describe("decision links", () => {
  const origin = "https://commons.example";
  const w = "c1234567890abcdefghijklmn";
  const d = "c0987654321zyxwvutsrqponm";
  it("finds decision URLs on this origin only", () => {
    const text = `See ${origin}/workspace/${w}/decisions/${d} and https://evil.example/workspace/${w}/decisions/${d}, again ${origin}/workspace/${w}/decisions/${d}?x=1`;
    expect(findDecisionUrls(text, origin)).toEqual([{ workspaceId: w, decisionId: d }]);
    expect(findDecisionUrls(text, "not a url")).toEqual([]);
    expect(findDecisionUrls(`${origin}/workspace/${w}/decisions/${d.toUpperCase()}`, origin)).toEqual([]);
    expect(findDecisionUrls(`${origin}/workspace/${w}/discussions/${d}`, origin)).toEqual([]);
  });
});
