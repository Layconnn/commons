import { describe, expect, it } from "vitest";

import { authorsLine, versionAuthors, versionHeading } from "./history";

// How versions read in the history panel (knowledge FRD, F10).

describe("history labels", () => {
  it("lists authors the way the FRD writes them", () => {
    expect(authorsLine([])).toBe("");
    expect(authorsLine(["Ada"])).toBe("Ada");
    expect(authorsLine(["Ada", "Sam"])).toBe("Ada and Sam");
    expect(authorsLine(["Ada", "Sam", "Tolu"])).toBe("Ada, Sam and Tolu");
    expect(authorsLine(["Ada", "Sam", "Tolu", "Ngozi", "Ada"])).toBe("Ada, Sam and 2 others");
  });

  it("heads each kind of version", () => {
    expect(versionHeading({ kind: "NAMED", name: "Sent for review" })).toBe("Sent for review");
    expect(versionHeading({ kind: "AUTO", name: null })).toBe("Automatic version");
    expect(versionHeading({ kind: "BEFORE_RESTORE", name: null })).toBe("Before restore");
    expect(versionHeading({ kind: "RESTORE", name: "Sent for review" })).toBe("Restored “Sent for review”");
    expect(versionHeading({ kind: "RESTORE", name: null })).toBe("Restored an earlier version");
  });

  it("says who a version is by", () => {
    expect(versionAuthors({ kind: "AUTO", editors: ["Ada", "Sam"], createdByLabel: "Commons" })).toBe("Ada and Sam");
    expect(versionAuthors({ kind: "AUTO", editors: [], createdByLabel: "Commons" })).toBe("No new edits");
    expect(versionAuthors({ kind: "NAMED", editors: [], createdByLabel: "Ada" })).toBe("Saved by Ada");
    expect(versionAuthors({ kind: "RESTORE", editors: ["Ada"], createdByLabel: "Ada" })).toBe("Restored by Ada");
    expect(versionAuthors({ kind: "BEFORE_RESTORE", editors: [], createdByLabel: "Ada" })).toBe("Kept by Ada");
  });
});
