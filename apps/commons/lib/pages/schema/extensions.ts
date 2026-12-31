import { getSchema, type AnyExtension } from "@tiptap/core";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { Highlight } from "@tiptap/extension-highlight";
import { TaskList } from "@tiptap/extension-list";
import { Mention } from "@tiptap/extension-mention";
import { TableKit } from "@tiptap/extension-table";
import type { Schema } from "@tiptap/pm/model";
import { StarterKit } from "@tiptap/starter-kit";

import { BlockId } from "./block-id";
import { Callout, DateChip, DecisionChip, DecisionDraft, DecisionEmbed, DiscussionChip, FileBlock, PageImage, PageLink, PageTaskItem } from "./nodes";

// The page schema (knowledge TDD, "Shared modules"; FRD FR-13): Tiptap 3 MIT
// packages plus the in-repo nodes. The server validates every update against
// getPageSchema(), and the editor (row 3) builds on schemaExtensions, so a
// document can only hold what this file allows. Everything here is
// server-safe (no React, no DOM at import).

// The Yjs field the Collaboration extension binds to.
export const PAGE_FRAGMENT = "default";

// Links allow http, https and mailto only (TDD, Security).
const LINK_PROTOCOLS = /^(https?:|mailto:)/i;
export function isAllowedLink(href: unknown): boolean {
  if (typeof href !== "string" || !href.trim()) return false;
  const value = href.trim();
  // Relative links within Commons ("/workspace/...", "#b-<id>").
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  if (value.startsWith("#")) return true;
  return LINK_PROTOCOLS.test(value);
}

export const schemaExtensions: AnyExtension[] = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    // Collaboration brings its own undo and redo.
    undoRedo: false,
    // Not in the block list (FR-13).
    underline: false,
    link: {
      openOnClick: false,
      autolink: true,
      defaultProtocol: "https",
      protocols: [],
      isAllowedUri: (url) => isAllowedLink(url),
    },
  }),
  TaskList,
  PageTaskItem,
  TableKit.configure({ table: { resizable: false } }),
  PageImage,
  Highlight.configure({ multicolor: false }),
  Details.configure({ persist: true }),
  DetailsSummary,
  DetailsContent,
  Mention.configure({ HTMLAttributes: { class: "mention" } }),
  Callout,
  FileBlock,
  DecisionEmbed,
  DecisionDraft,
  PageLink,
  DecisionChip,
  DiscussionChip,
  DateChip,
  BlockId,
];

let schema: Schema | null = null;

export function getPageSchema(): Schema {
  schema ??= getSchema(schemaExtensions);
  return schema;
}
