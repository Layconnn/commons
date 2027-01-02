import { describe, expect, it } from "vitest";

import { catchUpCommandItems } from "./catchUpCommandItems";
import { changesSinceLabel, eligibleCount, nothingChanged, sinceLabel, windowLine, WINDOW_OPTIONS } from "./labels";

// Catch me up's words and its Cmd-K item (H6 FRD, F3.1, F3.2, FR-18, FR-24).
const now = new Date(2027, 0, 14, 12, 0).getTime();

describe("Catch me up labels", () => {
  it("says when the window starts: today, a weekday within the week, else a date", () => {
    expect(sinceLabel(new Date(2027, 0, 14, 9, 5), now)).toBe("today 09:05");
    expect(sinceLabel(new Date(2027, 0, 12, 16, 40), now)).toBe("Tuesday 16:40");
    expect(sinceLabel(new Date(2027, 0, 12, 16, 40), now, false)).toBe("Tue 16:40");
    expect(sinceLabel(new Date(2026, 11, 3, 16, 40), now)).toBe("3 Dec 16:40");
  });

  it("counts changes since the visit for Home and names the window under the title", () => {
    expect(changesSinceLabel(23, new Date(2027, 0, 12, 16, 40), now)).toBe("23 changes since Tuesday 16:40");
    expect(changesSinceLabel(1, new Date(2027, 0, 14, 9, 0), now)).toBe("1 change since today 09:00");
    expect(windowLine("visit", new Date(2027, 0, 12, 16, 40).toISOString(), now)).toBe("Since your last visit · Tue 16:40");
    expect(windowLine("3days", new Date(2027, 0, 11).toISOString(), now)).toBe("Last 3 days");
    expect(WINDOW_OPTIONS.map((option) => option.label)).toEqual(["Since your last visit", "Last day", "Last 3 days", "Last week"]);
    expect(nothingChanged(new Date(2027, 0, 14, 9, 0).toISOString(), now)).toBe("You're caught up. Nothing changed since today 09:00.");
  });

  it("counts only the changes a brief may be made from", () => {
    const item = (key: string, eligible: boolean) => ({ key, section: "channels" as const, kind: "channel.messages", title: "#general", detail: null, href: "/", at: "", count: 1, mentions: 0, actor: null, eligible });
    expect(eligibleCount([
      { key: "channels", title: "Channels", items: [item("a", true), item("b", false)] },
      { key: "direct", title: "Direct messages", items: [item("c", false)] },
    ])).toBe(1);
  });
});

describe("catchUpCommandItems", () => {
  it("offers Catch me up for the current workspace only, whatever the AI state", () => {
    expect(catchUpCommandItems({ workspaces: [] })).toEqual([]);
    const [item] = catchUpCommandItems({ workspace: { id: "w1", name: "Acme" }, workspaces: [] });
    expect(item).toMatchObject({ id: "catch-me-up", group: "Actions", label: "Catch me up", hint: "Acme", href: "/workspace/w1/catch-up" });
    expect(item!.keywords).toContain("what changed");
  });
});
