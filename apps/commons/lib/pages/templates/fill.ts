import { MAX_TITLE } from "../limits";
import type { PageJson } from "../schema/json";
import { ME_MENTION_ID } from "./blocks";

// Filling a template for the member who uses it (knowledge FRD, FR-24):
// "{{date}}" becomes their local date ("31 Dec 2026", in their time zone) and
// "{{me}}" their name, in the title and in the text; a placeholder mention
// becomes a mention of them. Pure, so the server and tests share it.

export type TemplateFiller = { date: string; me: string; userId: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

// "31 Dec 2026" for the day it is in timeZone (UTC when unknown or invalid).
// Months are spelled here rather than by Intl, whose en-GB short form for
// September differs between runtimes ("Sep" or "Sept").
export function templateDate(now: Date, timeZone: string | null | undefined): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || "UTC", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
  }
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  return `${part("day")} ${MONTHS[part("month") - 1]} ${part("year")}`;
}

const PLACEHOLDERS = /\{\{\s*(date|me)\s*\}\}/g;

export function fillText(value: string, filler: TemplateFiller): string {
  return value.replace(PLACEHOLDERS, (_match, name: string) => (name === "date" ? filler.date : filler.me));
}

// The title of a page made from a template: filled, trimmed, within 200.
export function fillTitle(title: string, filler: TemplateFiller): string {
  return fillText(title, filler).trim().slice(0, MAX_TITLE);
}

export function fillContent(json: PageJson, filler: TemplateFiller): PageJson {
  const visit = (node: PageJson): PageJson | null => {
    if (node.type === "text") {
      const text = fillText(node.text ?? "", filler);
      // An empty text node is not allowed by the schema.
      return text ? { ...node, text } : null;
    }
    if (node.type === "mention" && node.attrs?.id === ME_MENTION_ID) {
      return { ...node, attrs: { ...node.attrs, id: filler.userId, label: filler.me } };
    }
    if (!node.content) return { ...node };
    const content = node.content.map(visit).filter((child): child is PageJson => child !== null);
    const next: PageJson = { ...node, content };
    if (!content.length) delete next.content;
    return next;
  };
  return visit(json) ?? { type: "doc", content: [] };
}

// Whether a document has nothing in it yet (FR-26): no blocks, or only empty
// paragraphs. Chips show, and a template may fill it, only then.
export function isEmptyContent(json: PageJson | null | undefined): boolean {
  const blocks = json?.content ?? [];
  return blocks.every((block) => block.type === "paragraph" && !block.content?.length);
}
