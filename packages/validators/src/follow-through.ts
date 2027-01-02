import { z } from "zod";

import { ASSUMPTION_STATES, dateOnlySchema } from "./decision";

const id = z.string().cuid();

// Revisits and outcome reviews (signature depth FRD, FR-24, FR-28).

export const REVISIT_CHOICES = ["KEEP_NEXT", "KEEP_DONE", "SUPERSEDE"] as const;
export type RevisitChoice = (typeof REVISIT_CHOICES)[number];

export const OUTCOME_RESULTS = ["WORKED", "PARTLY", "DID_NOT_WORK", "TOO_EARLY"] as const;
export type OutcomeResult = (typeof OUTCOME_RESULTS)[number];
export const OUTCOME_RESULT_LABELS: Record<OutcomeResult, string> = {
  WORKED: "Worked",
  PARTLY: "Partly worked",
  DID_NOT_WORK: "Did not work",
  TOO_EARLY: "Too early to tell",
};

export const OUTCOME_NEXT_STEPS = ["KEEP", "REVISIT", "SUPERSEDE"] as const;
export type OutcomeNextStep = (typeof OUTCOME_NEXT_STEPS)[number];

export const recordRevisitInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
  expectedVersion: z.number().int().positive(),
  // Every current assumption, marked Holds or Failed.
  assumptions: z.array(z.object({
    id,
    state: z.enum(ASSUMPTION_STATES),
    note: z.string().trim().max(500).nullable().optional(),
  })).max(10),
  choice: z.enum(REVISIT_CHOICES),
  // The next revisit date, for KEEP_NEXT.
  nextAt: dateOnlySchema.optional(),
}).refine((value) => value.choice !== "KEEP_NEXT" || Boolean(value.nextAt), {
  message: "Choose the next revisit date.",
  path: ["nextAt"],
});

export const recordOutcomeInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
  expectedVersion: z.number().int().positive(),
  result: z.enum(OUTCOME_RESULTS),
  learning: z.string().trim().max(2000).optional(),
  nextStep: z.enum(OUTCOME_NEXT_STEPS),
  // The next review (TOO_EARLY) or revisit (REVISIT) date.
  nextAt: dateOnlySchema.optional(),
}).refine((value) => value.result !== "TOO_EARLY" || Boolean(value.nextAt), {
  message: "Too early to tell needs a new review date.",
  path: ["nextAt"],
}).refine((value) => value.nextStep !== "REVISIT" || Boolean(value.nextAt), {
  message: "Choose the revisit date.",
  path: ["nextAt"],
});

export const followThroughHistoryInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
});

export type RecordRevisitInput = z.infer<typeof recordRevisitInputSchema>;
export type RecordOutcomeInput = z.infer<typeof recordOutcomeInputSchema>;
export type FollowThroughHistoryInput = z.infer<typeof followThroughHistoryInputSchema>;
