import { describe, expect, it } from "vitest";

import { acknowledgement, disclosureLines, disclosureSections } from "./disclosure";

// H6 FRD F1.2, FR-2, FR-3: what a manager reads before turning AI on.
describe("AI disclosure", () => {
  it("says what AI does, what is sent, to whom and under which terms", () => {
    expect(disclosureSections("free").map((section) => section.title)).toEqual(["What AI does", "What is sent", "To whom", "Under which terms"]);
    const free = disclosureLines("free").join("\n");
    expect(free).toContain("Catch me up, Ask, Draft a decision");
    expect(free).toContain("never private channels, direct messages or private pages");
    expect(free).toContain("To whom: Google's Gemini API.");
    expect(free).toContain("Google may use what is sent to improve its products, and people at Google may read it");
    expect(free).toContain("Commons never trains on your data");
  });

  it("follows the server's terms", () => {
    const paid = disclosureLines("paid").join("\n");
    expect(paid).toContain("Google doesn't use what is sent to improve its products.");
    expect(paid).not.toContain("people at Google may read it");
    expect(paid).toContain("including private channels");
  });

  it("names the workspace in the acknowledgement", () => {
    expect(acknowledgement("Acme")).toBe("I understand and want to use AI in Acme");
  });
});
