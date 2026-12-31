import { describe, expect, it } from "vitest";

import { escapeMarkdown, exportFileName, frontMatter, pageMarkdownFile, pageToMarkdown, UNAVAILABLE, type MarkdownLinks } from "./markdown";
import { parsePageJson, type PageJson } from "./schema";

const text = (value: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const p = (blockId: string, ...content: PageJson[]) => ({ type: "paragraph", attrs: { blockId }, content });
const doc = (...content: PageJson[]): PageJson => ({ type: "doc", content });

describe("pageToMarkdown (FR-74)", () => {
  it("writes headings, paragraphs and marks as GitHub-flavoured Markdown", () => {
    const content = doc(
      { type: "heading", attrs: { blockId: "h", level: 2 }, content: [text("Why now")] },
      p("a", text("Ship "), text("on Monday", [{ type: "bold" }]), text(", "), text("not Friday ", [{ type: "italic" }]), text("old", [{ type: "strike" }]), text(" and "), text("npm run `build`", [{ type: "code" }])),
      p("b", text("the plan", [{ type: "link", attrs: { href: "https://example.com/plan (v2)" } }])),
    );
    parsePageJson(content);
    expect(pageToMarkdown(content)).toBe([
      "## Why now",
      "",
      "Ship **on Monday**, _not Friday_ ~~old~~ and `` npm run `build` ``",
      "",
      "[the plan](https://example.com/plan%20%28v2%29)",
    ].join("\n"));
  });

  it("escapes Markdown syntax in the text, so words never turn into formatting", () => {
    expect(escapeMarkdown("a*b_c [x](y) <tag> | ~")).toBe("a\\*b\\_c \\[x\\](y) \\<tag\\> \\| \\~");
    expect(pageToMarkdown(doc(p("a", text("# not a heading")), p("b", text("1. not a list")), p("c", text("- nor this"))))).toBe("\\# not a heading\n\n\\1. not a list\n\n\\- nor this");
  });

  it("writes bullet, numbered and to-do lists with nesting", () => {
    const content = doc(
      { type: "bulletList", attrs: { blockId: "ul" }, content: [
        { type: "listItem", attrs: { blockId: "li1" }, content: [p("l1", text("One")), { type: "bulletList", attrs: { blockId: "ul2" }, content: [{ type: "listItem", attrs: { blockId: "li2" }, content: [p("l2", text("Inner"))] }] }] },
        { type: "listItem", attrs: { blockId: "li3" }, content: [p("l3", text("Two"))] },
      ] },
      { type: "orderedList", attrs: { blockId: "ol", start: 3 }, content: [
        { type: "listItem", attrs: { blockId: "o1" }, content: [p("o1p", text("Third"))] },
        { type: "listItem", attrs: { blockId: "o2" }, content: [p("o2p", text("Fourth"))] },
      ] },
      { type: "taskList", attrs: { blockId: "tl" }, content: [
        { type: "taskItem", attrs: { blockId: "t1", checked: true }, content: [p("t1p", text("Book the venue"))] },
        { type: "taskItem", attrs: { blockId: "t2", checked: false }, content: [p("t2p", text("Write the brief"))] },
      ] },
    );
    parsePageJson(content);
    expect(pageToMarkdown(content)).toBe([
      "- One",
      "  - Inner",
      "- Two",
      "",
      "3. Third",
      "4. Fourth",
      "",
      "- [x] Book the venue",
      "- [ ] Write the brief",
    ].join("\n"));
  });

  it("writes quotes, callouts, code, rules, toggles and tables", () => {
    const content = doc(
      { type: "blockquote", attrs: { blockId: "q" }, content: [p("q1", text("Quoted")), p("q2", text("Twice"))] },
      { type: "callout", attrs: { blockId: "c", emoji: "⚠️" }, content: [p("c1", text("Mind the gap"))] },
      { type: "codeBlock", attrs: { blockId: "code", language: "ts" }, content: [text("const a = 1;\n```")] },
      { type: "horizontalRule", attrs: { blockId: "hr" } },
      { type: "details", attrs: { blockId: "d" }, content: [
        { type: "detailsSummary", attrs: { blockId: "ds" }, content: [text("More <info>")] },
        { type: "detailsContent", attrs: { blockId: "dc" }, content: [p("dp", text("Hidden"))] },
      ] },
      { type: "table", attrs: { blockId: "tb" }, content: [
        { type: "tableRow", attrs: { blockId: "r1" }, content: [
          { type: "tableHeader", attrs: { blockId: "h1" }, content: [p("h1p", text("Vendor"))] },
          { type: "tableHeader", attrs: { blockId: "h2" }, content: [p("h2p", text("Cost"))] },
        ] },
        { type: "tableRow", attrs: { blockId: "r2" }, content: [
          { type: "tableCell", attrs: { blockId: "c1x" }, content: [p("c1p", text("A|B"))] },
          { type: "tableCell", attrs: { blockId: "c2x" }, content: [p("c2p", text("10"))] },
        ] },
      ] },
    );
    parsePageJson(content);
    expect(pageToMarkdown(content)).toBe([
      "> Quoted",
      ">",
      "> Twice",
      "",
      "> ⚠️ Mind the gap",
      "",
      "````ts",
      "const a = 1;",
      "```",
      "````",
      "",
      "---",
      "",
      "<details>",
      "<summary>More &lt;info&gt;</summary>",
      "",
      "Hidden",
      "",
      "</details>",
      "",
      "| Vendor | Cost |",
      "| --- | --- |",
      "| A\\|B | 10 |",
    ].join("\n"));
  });

  it("names chips, embeds and files only when the reader can open them (NFR-2)", () => {
    const links: MarkdownLinks = {
      page: (id) => (id === "pg1" ? { title: "Launch plan", href: "https://commons.test/workspace/w/pages/pg1" } : null),
      decision: (id) => (id === "d1" ? { title: "Use BullMQ", href: "/workspace/w/decisions/d1", status: "Decided" } : null),
      discussion: () => null,
      file: (id) => (id === "f1" ? { title: "brief.pdf", href: "/api/files/f1" } : null),
    };
    const content = doc(
      p("a", { type: "mention", attrs: { id: "u1", label: "Ada" } }, text(" see "), { type: "pageLink", attrs: { pageId: "pg1" } }, text(", "), { type: "pageLink", attrs: { pageId: "secret" } }, text(" and "), { type: "discussionChip", attrs: { discussionId: "x" } }, text(" by "), { type: "dateChip", attrs: { date: "2027-01-15" } }),
      { type: "decisionEmbed", attrs: { blockId: "e1", decisionId: "d1" } },
      { type: "decisionEmbed", attrs: { blockId: "e2", decisionId: "gone" } },
      { type: "decisionDraft", attrs: { blockId: "dd" }, content: [text("Hire two designers")] },
      { type: "fileBlock", attrs: { blockId: "fb", attachmentId: "f1" } },
      { type: "fileBlock", attrs: { blockId: "fb2", attachmentId: "other" } },
      { type: "image", attrs: { blockId: "im", attachmentId: "f1", alt: "The plan", caption: "Figure 1" } },
    );
    parsePageJson(content);
    const markdown = pageToMarkdown(content, links);
    expect(markdown).toBe([
      `@Ada see [Launch plan](https://commons.test/workspace/w/pages/pg1), _${UNAVAILABLE.page}_ and _${UNAVAILABLE.discussion}_ by 2027-01-15`,
      "",
      "> **Decision:** [Use BullMQ](/workspace/w/decisions/d1) (Decided)",
      "",
      `> _${UNAVAILABLE.decision}_`,
      "",
      "**Decision to record:** Hire two designers",
      "",
      "[brief.pdf](/api/files/f1)",
      "",
      `_${UNAVAILABLE.file}_`,
      "",
      "![The plan](/api/files/f1)",
      "_Figure 1_",
    ].join("\n"));
    expect(markdown).not.toContain("secret");
  });

  it("returns nothing for an empty page", () => {
    expect(pageToMarkdown(doc())).toBe("");
    expect(pageToMarkdown(null)).toBe("");
  });
});

describe("pageMarkdownFile (FR-74)", () => {
  const meta = { title: "Launch: \"plan\"", location: "Platform / Specs", access: "Workspace", created: new Date("2027-01-01T10:00:00Z"), lastEdited: "2027-01-02T09:30:00.000Z" };

  it("starts with front matter (title, location, access, created, last edited), then the title", () => {
    expect(frontMatter(meta)).toBe([
      "---",
      "title: \"Launch: \\\"plan\\\"\"",
      "location: \"Platform / Specs\"",
      "access: \"Workspace\"",
      "created: 2027-01-01T10:00:00.000Z",
      "lastEdited: 2027-01-02T09:30:00.000Z",
      "---",
    ].join("\n"));
    const file = pageMarkdownFile(meta, doc(p("a", text("Body"))));
    expect(file.endsWith("\n\n# Launch: \"plan\"\n\nBody\n")).toBe(true);
    expect(pageMarkdownFile({ ...meta, title: "", lastEdited: null }, null)).toContain("lastEdited: null\n---\n\n# Untitled\n");
  });

  it("makes a safe file name from the title", () => {
    expect(exportFileName("Launch plan 2027", "md")).toBe("Launch plan 2027.md");
    expect(exportFileName("a/b:c*?\"<>|", "csv")).toBe("a b c.csv");
    expect(exportFileName("   ", "md")).toBe("Untitled.md");
    expect(exportFileName("x".repeat(200), "md")).toHaveLength(83);
  });
});
