import { z } from "zod";

import { dateOnlySchema } from "./decision";

const id = z.string().cuid();

// Pages (knowledge FRD, FR-1 to FR-12, FR-27 to FR-33, FR-59 to FR-63).
// Inputs for the page, pageLink and pageVerify routers and the output types
// UI rows build against (knowledge TDD, APIs).
export const PAGE_TITLE_MAX = 200;
export const PAGE_ACCESS_LEVELS = ["WORKSPACE", "LOCKED", "PRIVATE"] as const;
export type PageAccessLevel = (typeof PAGE_ACCESS_LEVELS)[number];
export const PAGE_KINDS = ["DOC", "DATABASE"] as const;
export type PageKindValue = (typeof PAGE_KINDS)[number];
export const PAGE_EDITORS_MAX = 50;

// One emoji (FR-4): a single grapheme with an emoji in it, flags and ZWJ
// sequences included. Checked again on the server.
export function isSingleEmoji(value: string): boolean {
  if (!value || value.length > 32) return false;
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: "grapheme" }) => { segment(input: string): Iterable<unknown> } }).Segmenter;
  const graphemes = Segmenter ? [...new Segmenter(undefined, { granularity: "grapheme" }).segment(value)].length : 1;
  // Pictographs, dingbats, symbols and regional indicators (ranges rather
  // than Unicode property escapes, which need an ES2018 target).
  return graphemes === 1 && /[©®‼-㊙\u{1F000}-\u{1FAFF}]/u.test(value);
}

export const pageIconSchema = z.string().trim().refine(isSingleEmoji, "Choose one emoji.");
export const pageTitleSchema = z.string().trim().max(PAGE_TITLE_MAX, `Keep the title under ${PAGE_TITLE_MAX} characters.`);

export const pageRefInputSchema = z.object({ pageId: id });

// The sidebar (FR-2): the first two levels, plus the children of pages the
// member expanded on this device.
export const pageTreeInputSchema = z.object({
  workspaceId: id,
  expandedIds: z.array(id).max(200).default([]),
});

export const pageChildrenInputSchema = z.object({ pageId: id });

// The pages browser (FR-10).
export const PAGE_LIST_FILTERS = ["all", "mine", "recent", "verified", "needsReview", "templates", "trash"] as const;
export const PAGE_LIST_SORTS = ["lastEdited", "title", "created"] as const;
export type PageListFilter = (typeof PAGE_LIST_FILTERS)[number];
export type PageListSort = (typeof PAGE_LIST_SORTS)[number];

export const pageListInputSchema = z.object({
  workspaceId: id,
  filter: z.enum(PAGE_LIST_FILTERS).default("all"),
  sort: z.enum(PAGE_LIST_SORTS).default("lastEdited"),
  query: z.string().trim().max(200).optional(),
  cursor: z.string().max(200).optional(),
  take: z.number().int().min(1).max(50).default(50),
});

// FR-1: at the top level, as a child of a page the member can edit, or under
// Private. A template is a built-in key ("proposal") or a template page id.
export const createPageInputSchema = z.object({
  workspaceId: id,
  parentId: id.nullable().optional(),
  private: z.boolean().default(false),
  title: pageTitleSchema.optional(),
  icon: pageIconSchema.nullable().optional(),
  template: z.string().trim().min(1).max(64).optional(),
}).refine((value) => !(value.private && value.parentId), { message: "A private page goes under Private or under one of your private pages.", path: ["private"] });

export const updatePageInputSchema = z.object({
  pageId: id,
  title: pageTitleSchema.optional(),
  icon: pageIconSchema.nullable().optional(),
}).refine((value) => value.title !== undefined || value.icon !== undefined, { message: "Change the title or the icon." });

// FR-3: a new parent (null: the top level, or Private for a private page) and
// the neighbours it goes between.
export const movePageInputSchema = z.object({
  pageId: id,
  parentId: id.nullable(),
  afterId: id.nullable().optional(),
  beforeId: id.nullable().optional(),
});

export const setPageAccessInputSchema = z.object({
  pageId: id,
  access: z.enum(PAGE_ACCESS_LEVELS),
});

// The full list of page editors (FR-6); members left out are removed.
export const setPageEditorsInputSchema = z.object({
  pageId: id,
  userIds: z.array(id).max(PAGE_EDITORS_MAX, `Up to ${PAGE_EDITORS_MAX} page editors.`)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Each member can be listed once." }),
});

export const setPageOwnerInputSchema = z.object({
  pageId: id,
  ownerId: id,
});

// Backlinks, decisions from a page, decision embeds and the [[ picker (FR-18, FR-27 to FR-33).
export const pageDecisionInputSchema = z.object({ workspaceId: id, decisionId: id });
export const pageEmbedsInputSchema = z.object({
  pageId: id,
  decisionIds: z.array(id).max(100).refine((ids) => new Set(ids).size === ids.length, { message: "Each decision can be listed once." }),
});
export const PICK_TARGET_KINDS = ["page", "decision", "discussion"] as const;
export type PickTargetKind = (typeof PICK_TARGET_KINDS)[number];
export const pagePickTargetsInputSchema = z.object({
  workspaceId: id,
  query: z.string().trim().max(200).default(""),
  kinds: z.array(z.enum(PICK_TARGET_KINDS)).min(1).max(PICK_TARGET_KINDS.length).optional(),
  // The page being edited, left out of the results.
  pageId: id.optional(),
  take: z.number().int().min(1).max(30).default(12),
});

// Verification (FR-59, FR-62): a preset period or a date 1 to 730 days ahead.
export const VERIFY_PERIODS = [30, 90, 180, 365] as const;
export const VERIFY_MAX_DAYS = 730;
export const verifyPageInputSchema = z.object({
  pageId: id,
  days: z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)]).optional(),
  until: dateOnlySchema.optional(),
}).refine((value) => (value.days === undefined) !== (value.until === undefined), { message: "Choose a period or a date.", path: ["days"] });

// ---------------------------------------------------------------------------
// Output types (TDD, APIs)
// ---------------------------------------------------------------------------

export type PageVerification = {
  verifiedAt: Date;
  verifiedByLabel: string;
  verifiedUntil: Date;
  // From verifiedUntil (owner's zone): shown to everyone as "Needs review" (FR-60).
  expired: boolean;
  // Distinct editors other than the verifier since verification (FR-61).
  editedSinceBy: number;
};

export type PageTreeNode = {
  id: string;
  title: string;
  icon: string | null;
  kind: PageKindValue;
  access: PageAccessLevel;
  parentId: string | null;
  position: string;
  hasChildren: boolean;
  verified: boolean;
  needsReview: boolean;
  // Present for the first two levels and expanded pages.
  children?: PageTreeNode[];
};

export type PageTree = {
  workspace: PageTreeNode[];
  // The member's own private pages (FR-2).
  private: PageTreeNode[];
};

export type PageBreadcrumb = { id: string; title: string; icon: string | null };

export type PageViewer = {
  canRead: boolean;
  canComment: boolean;
  canEdit: boolean;
  // Access, page editors, owner, delete forever (FRD Permissions).
  canManage: boolean;
  canTrash: boolean;
  canVerify: boolean;
};

export type PageMeta = {
  id: string;
  workspaceId: string;
  kind: PageKindValue;
  title: string;
  icon: string | null;
  access: PageAccessLevel;
  parentId: string | null;
  databaseId: string | null;
  isTemplate: boolean;
  fromTemplate: string | null;
  createdBy: { id: string | null; label: string };
  owner: { id: string; label: string } | null;
  editors: { id: string; label: string }[];
  createdAt: Date;
  lastEditedAt: Date | null;
  lastEditedLabel: string | null;
  archivedAt: Date | null;
  wordCount: number;
  breadcrumbs: PageBreadcrumb[];
  viewer: PageViewer;
  verification: PageVerification | null;
  counts: { children: number; comments: number; backlinks: number; decisions: number };
};

export type PageListItem = {
  id: string;
  workspaceId: string;
  kind: PageKindValue;
  title: string;
  icon: string | null;
  access: PageAccessLevel;
  // The parent's title, "Private" or the database's title.
  location: string | null;
  // Where it sits (the move picker leaves out rows and databases).
  parentId: string | null;
  databaseId: string | null;
  owner: { id: string; label: string } | null;
  lastEditedAt: Date | null;
  lastEditedLabel: string | null;
  createdAt: Date;
  isTemplate: boolean;
  archivedAt: Date | null;
  // Who moved it to the trash (the Trash filter, F4).
  archivedByLabel: string | null;
  verification: PageVerification | null;
};

export type PageListResult = { items: PageListItem[]; nextCursor: string | null };

export type BacklinkItem = {
  pageId: string;
  title: string;
  icon: string | null;
  // The linking block's text, first 140 characters (FR-27).
  snippet: string;
  blockId: string;
};

export type DecisionCard = {
  id: string;
  // A deleted or unknown decision renders "This decision was deleted".
  state: "ok" | "deleted";
  type: string | null;
  question: string | null;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED" | null;
  outcome: string | null;
  owner: { id: string; label: string } | null;
  reviews: { approved: number; requested: number } | null;
  revisitAt: Date | null;
  supersededBy: { id: string; question: string } | null;
};

export type PageDecisionItem = {
  decision: DecisionCard;
  // How the page holds it: proposed from it, embedded in it, or both.
  sourced: boolean;
  embedded: boolean;
};

export type DecisionPages = {
  // null when the viewer cannot read the source page ("From a private page").
  source: { pageId: string; title: string; icon: string | null; blockId: string | null } | null;
  sourceHidden: boolean;
  mentionedIn: BacklinkItem[];
};

export type PickTarget = {
  kind: PickTargetKind;
  id: string;
  title: string;
  icon: string | null;
  // A decision's status, or a page's location.
  hint: string | null;
};

export type PageInput = z.infer<typeof pageRefInputSchema>;
export type CreatePageInput = z.infer<typeof createPageInputSchema>;
export type UpdatePageInput = z.infer<typeof updatePageInputSchema>;
export type MovePageInput = z.infer<typeof movePageInputSchema>;
export type PageListInput = z.infer<typeof pageListInputSchema>;
export type PageTreeInput = z.infer<typeof pageTreeInputSchema>;
export type SetPageAccessInput = z.infer<typeof setPageAccessInputSchema>;
export type SetPageEditorsInput = z.infer<typeof setPageEditorsInputSchema>;
export type SetPageOwnerInput = z.infer<typeof setPageOwnerInputSchema>;
export type PagePickTargetsInput = z.infer<typeof pagePickTargetsInputSchema>;
export type PageDecisionInput = z.infer<typeof pageDecisionInputSchema>;
export type PageEmbedsInput = z.infer<typeof pageEmbedsInputSchema>;
export type VerifyPageInput = z.infer<typeof verifyPageInputSchema>;
