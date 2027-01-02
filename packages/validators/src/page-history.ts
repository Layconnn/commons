import { z } from "zod";

const id = z.string().cuid();

// History (knowledge FRD, FR-39 to FR-43): automatic and named versions,
// compare by block id, restore.
export const VERSION_NAME_MAX = 80;
export const PAGE_VERSION_KINDS = ["AUTO", "NAMED", "BEFORE_RESTORE", "RESTORE"] as const;
export type PageVersionKindValue = (typeof PAGE_VERSION_KINDS)[number];

export const listPageVersionsInputSchema = z.object({
  pageId: id,
  cursor: id.optional(),
  take: z.number().int().min(1).max(100).default(50),
});

export const pageVersionRefInputSchema = z.object({ pageId: id, versionId: id });

export const namePageVersionInputSchema = z.object({
  pageId: id,
  name: z.string().trim().min(1, "Name the version.").max(VERSION_NAME_MAX),
});

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type VersionItem = {
  id: string;
  kind: PageVersionKindValue;
  name: string | null;
  title: string;
  createdAt: Date;
  createdByLabel: string;
  editors: string[];
};

export type VersionContent = VersionItem & {
  // ProseMirror JSON in the page schema, rendered read-only.
  content: unknown;
};

export type VersionDiffBlock = {
  blockId: string;
  change: "added" | "removed" | "changed";
  type: string;
  before: string | null;
  after: string | null;
  // Word changes inside a changed block, in order (lib/word-diff.ts).
  words: { type: "same" | "added" | "removed"; text: string }[];
};

export type VersionDiff = {
  versionId: string;
  blocks: VersionDiffBlock[];
  counts: { added: number; removed: number; changed: number };
};

export type ListPageVersionsInput = z.infer<typeof listPageVersionsInputSchema>;
export type PageVersionRefInput = z.infer<typeof pageVersionRefInputSchema>;
export type NamePageVersionInput = z.infer<typeof namePageVersionInputSchema>;
