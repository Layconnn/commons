import { describe, expect, it } from "vitest";

import { blockList, extractReferences, extractTasks, extractTeamMentions, extractText, snippetOf } from "./derive";
import type { PageJson } from "./schema";

// What the server derives from content (knowledge TDD, Derive; FR-27, FR-33, FR-67).

const text = (value: string): PageJson => ({ type: "text", text: value });
const mention = (id: string, label: string): PageJson => ({ type: "mention", attrs: { id, label } });
const date = (value: string): PageJson => ({ type: "dateChip", attrs: { date: value } });
const paragraph = (blockId: string, ...content: PageJson[]): PageJson => ({ type: "paragraph", attrs: { blockId }, content });
const task = (blockId: string, checked: boolean, content: PageJson[], extra: Record<string, unknown> = {}, nested: PageJson[] = []): PageJson => ({
  type: "taskItem", attrs: { blockId, checked, ...extra }, content: [paragraph(`${blockId}-p`, ...content), ...nested],
});

const doc: PageJson = {
  type: "doc",
  content: [
    { type: "heading", attrs: { blockId: "h1", level: 1 }, content: [text("Weekly sync")] },
    paragraph("p1", text("Attendees: "), mention("u-ada", "Ada"), text(" and "), mention("u-sam", "Sam"), text(" "), mention("u-ada", "Ada")),
    paragraph("p2", text("See "), { type: "pageLink", attrs: { pageId: "page-9" } }, text(" and "), { type: "decisionChip", attrs: { decisionId: "dec-1" } }, { type: "discussionChip", attrs: { discussionId: "disc-1" } }),
    { type: "decisionEmbed", attrs: { blockId: "e1", decisionId: "dec-2" } },
    { type: "taskList", attrs: { blockId: "tl" }, content: [
      task("t1", false, [text("Ship it "), mention("u-sam", "Sam"), text(" by "), date("2027-01-15"), text(" or "), date("2027-02-01"), mention("u-ada", "Ada")], { decisionId: "dec-2" }, [
        { type: "taskList", attrs: { blockId: "tl2" }, content: [task("t2", true, [text("Nested "), mention("u-ada", "Ada")])] },
      ]),
      task("t3", false, [text("No owner yet "), date("not-a-date")]),
    ] },
  ],
};

describe("extractTeamMentions", () => {
  it("finds handles in text once a block, never in code or a person's chip", () => {
    const code = { type: "text", text: "@infra", marks: [{ type: "code" }] } as PageJson;
    expect(extractTeamMentions({ type: "doc", content: [
      paragraph("p1", text("Ask @platform, then @platform or "), mention("u1", "platform-lead"), text(" "), code),
      paragraph("p2", text("And @design-ops")),
      { type: "codeBlock", attrs: { blockId: "c1" }, content: [text("@platform")] },
    ] })).toEqual([{ blockId: "p1", handle: "platform" }, { blockId: "p2", handle: "design-ops" }]);
  });
});

describe("extractText", () => {
  it("joins block text with mentions as names and counts words", () => {
    const { text: plain, words } = extractText(doc);
    expect(plain.split("\n")[0]).toBe("Weekly sync");
    expect(plain).toContain("Attendees: @Ada and @Sam @Ada");
    expect(plain).toContain("Ship it @Sam by 2027-01-15");
    expect(words).toBeGreaterThan(10);
  });

  it("is empty for an empty page", () => {
    expect(extractText({ type: "doc", content: [] })).toEqual({ text: "", words: 0 });
  });
});

describe("extractReferences", () => {
  const refs = extractReferences(doc);

  it("finds links, chips, mentions and embeds", () => {
    const keys = refs.map((ref) => `${ref.blockId} ${ref.kind} ${ref.targetKey}`);
    expect(keys).toEqual(expect.arrayContaining([
      "p1 MENTION user:u-ada",
      "p1 MENTION user:u-sam",
      "p2 PAGE_LINK page:page-9",
      "p2 DECISION_LINK decision:dec-1",
      "p2 DISCUSSION_LINK discussion:disc-1",
      "e1 DECISION_EMBED embed:dec-2",
    ]));
  });

  it("lists each target once per block, with exactly one target column", () => {
    expect(refs.filter((ref) => ref.blockId === "p1" && ref.targetUserId === "u-ada")).toHaveLength(1);
    for (const ref of refs) {
      expect([ref.targetPageId, ref.targetDecisionId, ref.targetDiscussionId, ref.targetUserId].filter(Boolean)).toHaveLength(1);
    }
  });

  it("puts a mention in a to-do on the to-do's line and keeps the block's text as the snippet", () => {
    const inTask = refs.find((ref) => ref.blockId === "t1-p" && ref.targetUserId === "u-sam");
    expect(inTask?.snippet).toBe("Ship it @Sam by 2027-01-15 or 2027-02-01@Ada");
  });

  it("cuts snippets at 140 characters", () => {
    expect(snippetOf("a ".repeat(200)).length).toBe(140);
  });
});

describe("extractTasks", () => {
  const tasks = extractTasks(doc);

  it("takes the first mention as owner and the first date chip as due date", () => {
    expect(tasks.find((item) => item.blockId === "t1")).toMatchObject({ assigneeId: "u-sam", dueOn: "2027-01-15", checked: false, decisionId: "dec-2" });
  });

  it("keeps nested to-dos separate and reads checked", () => {
    expect(tasks.find((item) => item.blockId === "t2")).toMatchObject({ assigneeId: "u-ada", checked: true, text: "Nested @Ada" });
    expect(tasks.find((item) => item.blockId === "t1")?.text).not.toContain("Nested");
  });

  it("leaves owner and date empty when missing or invalid", () => {
    expect(tasks.find((item) => item.blockId === "t3")).toMatchObject({ assigneeId: null, dueOn: null });
  });
});

describe("blockList", () => {
  it("lists blocks with ids in document order, with depth and parent", () => {
    const blocks = blockList(doc);
    expect(blocks[0]).toMatchObject({ blockId: "h1", type: "heading", text: "Weekly sync", depth: 0, parentBlockId: null });
    expect(blocks.find((block) => block.blockId === "t1")).toMatchObject({ type: "taskItem", parentBlockId: "tl", depth: 1 });
    expect(blocks.find((block) => block.blockId === "t2")?.parentBlockId).toBe("tl2");
  });
});
