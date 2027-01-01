import { describe, expect, it } from "vitest";

import { parsePageJson, type PageJson } from "../pages/schema";
import { itemLink } from "./markdown-text";
import { importedPageJson } from "./page-content";

const convert = (markdown: string) => {
  const result = importedPageJson(markdown, (key) => (key === "gone" ? null : `id-${key}`));
  parsePageJson(result.json);
  return result;
};
const text = (node: PageJson): string => (node.text ?? "") + (node.content ?? []).map(text).join("");

describe("importedPageJson (FR-50)", () => {
  it("converts blocks, and an empty file to one paragraph", () => {
    const { json, converted } = convert("## Plan\n\n- one\n- two\n\n- [x] done\n\n```ts\nconst a = 1;\n```");
    expect(converted).toBe(true);
    expect(json.content!.map((node) => node.type)).toEqual(expect.arrayContaining(["heading", "bulletList", "codeBlock"]));
    expect(convert("").json.content!.map((node) => node.type)).toEqual(["paragraph"]);
  });

  it("makes item links page links, one for a link with several marks", () => {
    const { json } = convert(`See [the **big** plan](${itemLink("Plan (1).md")}) and [old](${itemLink("gone")}).`);
    const inline = json.content![0]!.content!;
    expect(inline.filter((node) => node.type === "pageLink").map((node) => node.attrs!.pageId)).toEqual(["id-Plan (1).md"]);
    expect(text(json)).toContain("old");
    expect(JSON.stringify(json)).not.toContain("#import:");
  });

  it("keeps tables as tables, with line breaks as paragraphs", () => {
    const { json, converted } = convert("Before\n\n| A | B |\n| --- | :-: |\n| **1** | x<br>y |\n| only |\n\nAfter");
    expect(converted).toBe(true);
    const table = json.content!.find((node) => node.type === "table")!;
    expect(table.content).toHaveLength(3);
    expect(table.content!.every((row) => row.content!.length === 2)).toBe(true);
    expect(table.content![1]!.content![1]!.content).toHaveLength(2);
  });

  it("reads backslash escapes as the characters, but not in code", () => {
    expect(text(convert("1\\. not a \\*list\\* `a\\*b`").json)).toBe("1. not a *list* a\\*b");
  });

  it("keeps marks the schema allows together", () => {
    expect(convert(`**[\`code\`](https://a.test)** and **\`x\`** and ***both***`).converted).toBe(true);
  });

  it("reads a very long paragraph in pieces, quickly", () => {
    const started = Date.now();
    const { json } = convert("word *and* ".repeat(8_000));
    expect(json.content!.length).toBeGreaterThan(5);
    expect(Date.now() - started).toBeLessThan(25_000);
  }, 30_000);
});
