import { describe, expect, it } from "vitest";

import { filterSlashItems, SLASH_ITEMS } from "./slash-items";

// The block menu's items (knowledge FRD, FR-15, F5).

const ids = (query: string) => filterSlashItems(SLASH_ITEMS, query).map((item) => item.id);

describe("SLASH_ITEMS", () => {
  it("lists the F5 blocks this row owns, each once", () => {
    const labels = SLASH_ITEMS.map((item) => item.label);
    for (const label of ["Text", "Heading 1", "Heading 2", "Heading 3", "Bulleted list", "Numbered list", "To-do", "Quote", "Callout", "Code", "Divider", "Table", "Toggle", "Image", "File", "Mention", "Link to page"]) {
      expect(labels).toContain(label);
    }
    expect(new Set(SLASH_ITEMS.map((item) => item.id)).size).toBe(SLASH_ITEMS.length);
  });
});

describe("filterSlashItems", () => {
  it("keeps everything for an empty query", () => {
    expect(ids("")).toHaveLength(SLASH_ITEMS.length);
  });

  it("matches label prefixes first, then other words, then synonyms", () => {
    expect(ids("h")[0]).toBe("h1");
    expect(ids("head")).toEqual(["h1", "h2", "h3"]);
    expect(ids("list")).toEqual(expect.arrayContaining(["bullet", "numbered"]));
    expect(ids("todo")).toEqual(["todo"]);
    expect(ids("checkbox")).toEqual(["todo"]);
    expect(ids("hr")).toContain("divider");
    expect(ids("photo")).toEqual(["image"]);
    expect(ids("details")).toEqual(["toggle"]);
  });

  it("ignores case and surrounding spaces, and finds nothing for nonsense", () => {
    expect(ids("  QUOTE ")).toEqual(["quote"]);
    expect(ids("zzzz")).toEqual([]);
  });
});

describe("the Decision block (FR-28)", () => {
  it("opens the next \"[[\" picker for decisions only, then goes back to links", async () => {
    const { runSlashItem } = await import("./slash-items");
    const { SuggestionHub } = await import("./suggestions");
    const hub = new SuggestionHub();
    const inserted: unknown[] = [];
    const chain = {
      focus: () => chain,
      deleteRange: () => chain,
      insertContent: (value: unknown) => { inserted.push(value); return chain; },
      run: () => true,
    };
    const editor = { chain: () => chain } as unknown as Parameters<typeof runSlashItem>[0];
    const item = SLASH_ITEMS.find((entry) => entry.id === "decision")!;
    runSlashItem(editor, { from: 1, to: 2 }, item, { workspaceId: "w", pageId: "p", pickFile: () => undefined, pickDecision: () => hub.pickNextLink("decision") });
    expect(inserted).toEqual(["[["]);

    const props = { editor: editor as never, query: "", range: { from: 1, to: 3 }, clientRect: null, command: () => undefined };
    hub.open("link", props);
    expect(hub.get()?.mode).toBe("decision");
    hub.open("link", { ...props, query: "ship" });
    expect(hub.get()?.mode).toBe("decision");
    hub.close("link");
    hub.open("link", props);
    expect(hub.get()?.mode).toBe("link");
  });
});
