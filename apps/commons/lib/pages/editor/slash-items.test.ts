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
