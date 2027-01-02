import { z } from "zod";

import { decisionFiltersSchema } from "./decision";

const id = z.string().cuid();

// Timeline, health and graph (signature depth FRD, FR-31, FR-33 to FR-36).
export const TIMELINE_PAGE_SIZE = 50;
export const GRAPH_NODE_LIMIT = 300;
// A proposal waits too long on review after this many days (FR-35).
export const REVIEW_WAIT_DAYS = 7;

export const decisionTimelineInputSchema = decisionFiltersSchema.extend({
  workspaceId: id,
  cursor: z.string().max(64).optional(),
  take: z.number().int().min(1).max(100).default(TIMELINE_PAGE_SIZE),
});

export const decisionHealthInputSchema = z.object({
  workspaceId: id,
});

export const decisionGraphInputSchema = decisionFiltersSchema.pick({ type: true, status: true }).extend({
  workspaceId: id,
  // "Show all": past the 300 most recently updated decisions.
  all: z.boolean().default(false),
});

export type DecisionTimelineInput = z.infer<typeof decisionTimelineInputSchema>;
export type DecisionHealthInput = z.infer<typeof decisionHealthInputSchema>;
export type DecisionGraphInput = z.infer<typeof decisionGraphInputSchema>;
