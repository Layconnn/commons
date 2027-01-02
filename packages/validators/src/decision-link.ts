import { z } from "zod";

const id = z.string().cuid();

// Links between decisions (signature depth FRD, FR-29, FR-30). Replaces and
// replaced by come from supersession, not from links.
export const DECISION_LINK_TYPES = ["DEPENDS_ON", "CONFLICTS_WITH", "RELATES_TO"] as const;
export type DecisionLinkType = (typeof DECISION_LINK_TYPES)[number];

// The wording on each side of a link (F10).
export const DECISION_LINK_LABELS: Record<DecisionLinkType, { from: string; to: string }> = {
  DEPENDS_ON: { from: "Depends on", to: "Needed by" },
  CONFLICTS_WITH: { from: "Conflicts with", to: "Conflicts with" },
  RELATES_TO: { from: "Related to", to: "Related to" },
};

export const listDecisionLinksInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
});

export const addDecisionLinkInputSchema = z.object({
  workspaceId: id,
  fromId: id,
  toId: id,
  type: z.enum(DECISION_LINK_TYPES),
}).refine((value) => value.fromId !== value.toId, {
  message: "A decision can't link to itself.",
  path: ["toId"],
});

export const removeDecisionLinkInputSchema = z.object({
  workspaceId: id,
  linkId: id,
});

export const decisionLinkCandidatesInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
  query: z.string().trim().max(200).optional(),
  take: z.number().int().min(1).max(30).default(20),
});

export type ListDecisionLinksInput = z.infer<typeof listDecisionLinksInputSchema>;
export type AddDecisionLinkInput = z.infer<typeof addDecisionLinkInputSchema>;
export type RemoveDecisionLinkInput = z.infer<typeof removeDecisionLinkInputSchema>;
export type DecisionLinkCandidatesInput = z.infer<typeof decisionLinkCandidatesInputSchema>;
