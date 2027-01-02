import { z } from "zod";

import { DECISION_STATUSES, DECISION_TYPES } from "./decision";

const id = z.string().cuid();

// ADR export (work FRD, FR-71 to FR-75): one decision as a Markdown ADR, a
// zip of many, and publishing them to a repository through the GitHub App.

export const ADR_MAX_FILES = 2_000;
export const ADR_DEFAULT_PATH = "docs/adr";
export const ADR_BRANCH = "commons/adrs";
export const ADR_PULL_TITLE = "Update architecture decision records from Commons";

// A relative folder: no leading slash, no "..", no empty segments (FR-75).
export const adrPathSchema = z.string().trim().min(1).max(200)
  .regex(/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/, "Use a folder like docs/adr.")
  .refine((value) => !value.split("/").some((segment) => segment === "." || segment === ".."), "The folder can't go up a level.");

// Export filters (F16.2): types (all when empty), statuses, names on or off.
export const adrOptionsSchema = z.object({
  types: z.array(z.enum(DECISION_TYPES)).max(DECISION_TYPES.length).default([]),
  statuses: z.array(z.enum(DECISION_STATUSES)).min(1).max(DECISION_STATUSES.length).default(["DECIDED", "SUPERSEDED"]),
  names: z.boolean().default(true),
});
export type AdrOptions = z.infer<typeof adrOptionsSchema>;

export const adrPreviewInputSchema = z.object({ workspaceId: id, decisionId: id, names: z.boolean().default(true) });
export const adrPublishTargetsInputSchema = z.object({ workspaceId: id });
export const adrPublishInputSchema = z.object({
  workspaceId: id,
  // GitHub's repository id, as a string (it can exceed 2^53 in principle).
  repoId: z.string().regex(/^\d{1,20}$/),
  path: adrPathSchema.default(ADR_DEFAULT_PATH),
  // Names are off by default when publishing (FR-75).
  names: z.boolean().default(false),
});
export const adrPublishStatusInputSchema = z.object({ workspaceId: id });
// "decision 7" or "D7" in Cmd-K (FR-71): the decision with that number.
export const adrDecisionByNumberInputSchema = z.object({ workspaceId: id, number: z.number().int().min(1).max(9_999_999) });

// The zip route's query (app/api/workspaces/[workspaceId]/adr).
export const adrZipQuerySchema = z.object({
  types: z.string().max(200).optional(),
  statuses: z.string().max(100).optional(),
  names: z.enum(["0", "1"]).optional(),
});

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type AdrPreview = { fileName: string; markdown: string };

export type AdrPublishTarget = {
  repoId: string;
  fullName: string;
  canWrite: boolean;
  // When the App lacks write access (FR-75): what it needs.
  missing: string | null;
};

export type AdrPublishStatus = {
  connected: boolean;
  repoId: string | null;
  path: string;
  pullUrl: string | null;
  publishedAt: Date | null;
};

export type AdrPublishResult = { pullUrl: string; files: number; createdPull: boolean };

export type AdrPublishInput = z.infer<typeof adrPublishInputSchema>;
