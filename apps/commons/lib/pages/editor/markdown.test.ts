import { describe, expect, it } from "vitest";

import { getPageSchema } from "../schema";
import { looksLikeMarkdown, markdownToPageJson, parseInline } from "./markdown";

// Pasting Markdown (knowledge FRD, FR-14): blocks and marks the schema holds.

describe("looksLikeMarkdown", () => {
  it("spots block starts and inline marks, not plain prose", () => {
    expect(looksLikeMarkdown("# Plan")).toBe(true);
    expect(looksLikeMarkdown("Intro\n- one\n- two")).toBe(true);
    expect(looksLikeMarkdown("Some **bold** words")).toBe(true);
    expect(looksLikeMarkdown("```\ncode\n```")).toBe(true);
    expect(looksLikeMarkdown("Just a sentence. And another one.")).toBe(false);
  });
});

describe("parseInline", () => {
  it("reads bold, italic, strike, code, highlight and links", () => {
    expect(parseInline("a **b** *c* ~~d~~ `e` ==f== [g](https://x.test)")).toEqual([
      { type: "text", text: "a " },
      { type: "text", text: "b", marks: [{ type: "bold" }] },
      { type: "text", text: " " },
      { type: "text", text: "c", marks: [{ type: "italic" }] },
      { type: "text", text: " " },
      { type: "text", text: "d", marks: [{ type: "strike" }] },
      { type: "text", text: " " },
      { type: "text", text: "e", marks: [{ type: "code" }] },
      { type: "text", text: " " },
      { type: "text", text: "f", marks: [{ type: "highlight" }] },
      { type: "text", text: " " },
      { type: "text", text: "g", marks: [{ type: "link", attrs: { href: "https://x.test" } }] },
    ]);
  });

  it("keeps a disallowed link as its text, and leaves snake_case alone", () => {
    expect(parseInline("[click](javascript:alert(1))")).toEqual([{ type: "text", text: "click" }, { type: "text", text: ")" }]);
    expect(parseInline("use my_var_name here")).toEqual([{ type: "text", text: "use my_var_name here" }]);
  });

  it("nests marks", () => {
    const nodes = parseInline("**bold and *italic* inside**");
    expect(nodes.find((node) => node.text === "italic")?.marks).toEqual([{ type: "bold" }, { type: "italic" }]);
    expect(nodes.find((node) => node.text === "bold and ")?.marks).toEqual([{ type: "bold" }]);
  });
});

describe("markdownToPageJson", () => {
  const markdown = [
    "# Launch plan",
    "#### Deep heading",
    "",
    "We ship on **Friday**.",
    "Second line.",
    "",
    "- one",
    "  - nested",
    "- two",
    "1. first",
    "2. second",
    "- [ ] todo",
    "- [x] done",
    "",
    "> quoted *text*",
    "",
    "```ts",
    "const a = 1;",
    "```",
    "---",
  ].join("\n");

  it("builds every supported block", () => {
    const json = markdownToPageJson(markdown);
    const types = json.content!.map((node) => node.type);
    expect(types).toEqual(["heading", "heading", "paragraph", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock", "horizontalRule"]);
    expect(json.content![0]).toMatchObject({ attrs: { level: 1 }, content: [{ text: "Launch plan" }] });
    expect(json.content![1]).toMatchObject({ attrs: { level: 3 } });
    expect(json.content![2]!.content!.map((node) => node.text).join("")).toBe("We ship on Friday. Second line.");
    const bullets = json.content![3]!;
    expect(bullets.content).toHaveLength(2);
    expect(bullets.content![0]!.content![1]).toMatchObject({ type: "bulletList", content: [{ type: "listItem" }] });
    expect(json.content![5]!.content!.map((item) => item.attrs?.checked)).toEqual([false, true]);
    expect(json.content![7]).toMatchObject({ attrs: { language: "ts" }, content: [{ text: "const a = 1;" }] });
  });

  it("produces a document the page schema accepts", () => {
    const node = getPageSchema().nodeFromJSON(markdownToPageJson(markdown));
    expect(() => node.check()).not.toThrow();
  });
});
