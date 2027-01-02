import { z } from "zod";

// "channels": public channels and polls (real time FRD, FR-64). "pages":
// pages and databases outside Private (knowledge FRD, FR-70). "work":
// tasks, projects, cycles, GitHub and rules (work FRD, FR-76).
export const ACTIVITY_FILTERS = ["all", "discussions", "comments", "decisions", "channels", "pages", "work", "members"] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

export const listActivityInputSchema = z.object({
  workspaceId: z.string().cuid(),
  filter: z.enum(ACTIVITY_FILTERS).default("all"),
  cursor: z.string().cuid().optional(),
  take: z.number().int().min(1).max(50).default(20),
});

export type ListActivityInput = z.infer<typeof listActivityInputSchema>;
