import type { PageJson } from "../schema/json";

// Small builders for template content (knowledge TDD, Client: "six built-ins
// as JSON built with schema helpers"). Blocks carry no ids here: a page made
// from a template gets fresh ones (withFreshBlockIds, FR-24). Placeholders:
// "{{date}}" and "{{me}}" in text, and a mention of ME_MENTION_ID, are filled
// for the member who uses the template (fill.ts).

export const ME_MENTION_ID = "{{me}}";

type Inline = PageJson | string;

const inline = (content: Inline[]): PageJson[] =>
  content.filter((part) => part !== "").map((part) => (typeof part === "string" ? { type: "text", text: part } : part));

export const doc = (...content: PageJson[]): PageJson => ({ type: "doc", content });

export const heading = (level: 1 | 2 | 3, text: string): PageJson => ({ type: "heading", attrs: { level }, content: inline([text]) });

export const paragraph = (...content: Inline[]): PageJson => {
  const parts = inline(content);
  return parts.length ? { type: "paragraph", content: parts } : { type: "paragraph" };
};

export const bold = (text: string): PageJson => ({ type: "text", text, marks: [{ type: "bold" }] });

// A mention of the member using the template.
export const me = (): PageJson => ({ type: "mention", attrs: { id: ME_MENTION_ID, label: "{{me}}" } });

export const bullets = (...items: Inline[][]): PageJson => ({
  type: "bulletList",
  content: items.map((item) => ({ type: "listItem", content: [paragraph(...item)] })),
});

// A to-do list; an empty item is a line ready to type into.
export const todos = (...items: Inline[][]): PageJson => ({
  type: "taskList",
  content: items.map((item) => ({ type: "taskItem", attrs: { checked: false }, content: [paragraph(...item)] })),
});

export const callout = (emoji: string, ...content: Inline[]): PageJson => ({ type: "callout", attrs: { emoji }, content: [paragraph(...content)] });

// "Decision to record" (FR-23, FR-65): a line meant to become a proposal.
export const decisionToRecord = (...content: Inline[]): PageJson => {
  const parts = inline(content);
  return parts.length ? { type: "decisionDraft", content: parts } : { type: "decisionDraft" };
};

export const divider = (): PageJson => ({ type: "horizontalRule" });
