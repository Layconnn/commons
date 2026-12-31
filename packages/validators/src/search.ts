import { z } from "zod";

// MESSAGE: messages the searcher can see (real time FRD, FR-28). PAGE: pages
// and database rows the searcher can read, not trashed or templates (knowledge FRD, FR-12).
// TASK and PROJECT: tasks by key, title and description, and projects, in the
// searcher's workspaces (work FRD, FR-13, FR-30).
export const SEARCH_RESULT_TYPES = ["DECISION", "DISCUSSION", "COMMENT", "MESSAGE", "PAGE", "TASK", "PROJECT"] as const;
export type SearchResultType = (typeof SEARCH_RESULT_TYPES)[number];

export const searchInputSchema = z.object({
  query: z.string().trim().max(200),
  workspaceId: z.string().cuid().optional(),
  types: z.array(z.enum(SEARCH_RESULT_TYPES)).min(1).max(SEARCH_RESULT_TYPES.length).optional(),
  status: z.enum(["PROPOSED", "DECIDED", "SUPERSEDED"]).optional(),
  authorId: z.string().cuid().optional(),
  updatedAfter: z.coerce.date().optional(),
  cursor: z.string().max(40).optional(),
  take: z.number().int().min(1).max(50).default(20),
});

export type SearchInput = z.infer<typeof searchInputSchema>;
