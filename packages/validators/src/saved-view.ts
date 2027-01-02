import { z } from "zod";

const id = z.string().cuid();

// Saved views (signature depth FRD, FR-37, FR-38): personal, per workspace.
// TASKS: the Tasks page (work FRD, FR-7).
export const SAVED_VIEW_PAGES = ["DECISIONS", "TIMELINE", "GRAPH", "DISCUSSIONS", "TASKS"] as const;
export type SavedViewPage = (typeof SAVED_VIEW_PAGES)[number];
export const SAVED_VIEWS_MAX = 50;
export const SAVED_VIEW_QUERY_MAX = 500;

const name = z.string().trim().min(1, "Name the view.").max(60, "Keep the name under 60 characters.");

export const listSavedViewsInputSchema = z.object({
  workspaceId: id,
});

export const createSavedViewInputSchema = z.object({
  workspaceId: id,
  name,
  page: z.enum(SAVED_VIEW_PAGES),
  // Serialized by lib/decision-filters.ts; re-parsed on read.
  query: z.string().max(SAVED_VIEW_QUERY_MAX),
});

export const renameSavedViewInputSchema = z.object({
  viewId: id,
  name,
});

export const moveSavedViewInputSchema = z.object({
  viewId: id,
  direction: z.enum(["up", "down"]),
});

export const deleteSavedViewInputSchema = z.object({
  viewId: id,
});

export type ListSavedViewsInput = z.infer<typeof listSavedViewsInputSchema>;
export type CreateSavedViewInput = z.infer<typeof createSavedViewInputSchema>;
export type RenameSavedViewInput = z.infer<typeof renameSavedViewInputSchema>;
export type MoveSavedViewInput = z.infer<typeof moveSavedViewInputSchema>;
export type DeleteSavedViewInput = z.infer<typeof deleteSavedViewInputSchema>;
