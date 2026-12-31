import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";

import { isBlockType, newBlockId } from "./block-id";
import { getPageSchema, isAllowedLink } from "./extensions";

// Page content as ProseMirror JSON (knowledge TDD, "Shared modules"): checks
// against the schema and the rules the schema alone cannot state, and block
// id helpers for content made on the server (templates, embeds, restores).

export type PageJson = JSONContent;

export const EMPTY_PAGE: PageJson = { type: "doc", content: [] };

export type PageContentProblem = "schema" | "link" | "image";

export class PageContentError extends Error {
  constructor(public readonly problem: PageContentProblem, message: string) {
    super(message);
    this.name = "PageContentError";
  }
}

// Images point at attachments (attachmentId); a src may only be a Commons
// path, never another site (no tracking pixels in shared pages).
function allowedImageSource(src: unknown): boolean {
  return src == null || src === "" || (typeof src === "string" && src.startsWith("/") && !src.startsWith("//"));
}

function checkRules(node: PMNode) {
  node.descendants((child) => {
    for (const mark of child.marks) {
      if (mark.type.name === "link" && !isAllowedLink(mark.attrs.href)) throw new PageContentError("link", "Links can use http, https or mailto only.");
    }
    if (child.type.name === "image" && !allowedImageSource(child.attrs.src)) throw new PageContentError("image", "Images must be uploaded to Commons.");
    return true;
  });
}

// The document a page's JSON describes, checked against the schema and the
// link and image rules. An empty document (no blocks yet) is allowed.
export function parsePageJson(json: PageJson): PMNode {
  const schema = getPageSchema();
  if (json.type !== "doc") throw new PageContentError("schema", "A page is a document.");
  if (!json.content?.length) return schema.topNodeType.createAndFill()!;
  let node: PMNode;
  try {
    node = schema.nodeFromJSON(json);
    node.check();
  } catch (error) {
    throw new PageContentError("schema", error instanceof Error ? error.message : "The page does not fit the schema.");
  }
  checkRules(node);
  return node;
}

function mapBlocks(json: PageJson, assign: (current: string | null) => string | null): PageJson {
  const visit = (node: PageJson): PageJson => {
    const next: PageJson = { ...node };
    if (node.type && isBlockType(node.type)) {
      const current = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : null;
      next.attrs = { ...node.attrs, blockId: assign(current) };
    }
    if (node.content) next.content = node.content.map(visit);
    return next;
  };
  return visit(json);
}

// New ids for every block: a page made from a template or a copy (FR-24).
export function withFreshBlockIds(json: PageJson): PageJson {
  return mapBlocks(json, () => newBlockId());
}

// Ids for blocks without one, and new ids for repeats (the first keeps its id).
export function withBlockIds(json: PageJson): PageJson {
  const seen = new Set<string>();
  return mapBlocks(json, (current) => {
    const id = current && !seen.has(current) ? current : newBlockId();
    seen.add(id);
    return id;
  });
}
