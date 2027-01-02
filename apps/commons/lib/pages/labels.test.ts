import { describe, expect, it } from "vitest";

import { accessExplanation, editedSinceVerified, formatDay, pageTitleOrUntitled, presenceColor, presenceLine, PRESENCE_COLORS, verifiedBadge } from "./labels";

// Knowledge copy (knowledge FRD, States and copy).

describe("page labels", () => {
  it("says who is here", () => {
    expect(presenceLine([])).toBe("");
    expect(presenceLine(["Ada"])).toBe("Ada is here");
    expect(presenceLine(["Ada", "Sam"])).toBe("Ada and Sam are here");
    expect(presenceLine(["Ada", "Sam", "Kim"])).toBe("Ada, Sam and 1 other are here");
    expect(presenceLine(["Ada", "Sam", "Kim", "Lee", "Max"])).toBe("Ada, Sam and 3 others are here");
  });

  it("writes badges and access explanations", () => {
    expect(verifiedBadge("Ada", "2027-04-03T00:00:00.000Z")).toBe("Verified by Ada · until 3 Apr 2027");
    expect(editedSinceVerified(0)).toBeNull();
    expect(editedSinceVerified(1)).toBe("Edited since verified by 1 person");
    expect(editedSinceVerified(2)).toBe("Edited since verified by 2 people");
    expect(accessExplanation("WORKSPACE", "Acme")).toBe("Workspace: everyone in Acme can read and edit.");
    expect(formatDay(new Date("2026-12-31T00:00:00.000Z"))).toBe("31 Dec 2026");
  });

  it("names untitled pages", () => {
    expect(pageTitleOrUntitled("  ")).toBe("Untitled");
    expect(pageTitleOrUntitled("Runbook")).toBe("Runbook");
  });

  it("gives each member a stable presence colour", () => {
    expect(presenceColor("user-1")).toBe(presenceColor("user-1"));
    expect(PRESENCE_COLORS).toContain(presenceColor("user-2"));
  });
});
