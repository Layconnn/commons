import { z } from "zod";

// "channels": public channels and polls (real time FRD, FR-64).
export const ACTIVITY_FILTERS = ["all", "discussions", "comments", "decisions", "channels", "members"] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

export const listActivityInputSchema = z.object({
  workspaceId: z.string().cuid(),
  filter: z.enum(ACTIVITY_FILTERS).default("all"),
  cursor: z.string().cuid().optional(),
  take: z.number().int().min(1).max(50).default(20),
});

export type ListActivityInput = z.infer<typeof listActivityInputSchema>;
