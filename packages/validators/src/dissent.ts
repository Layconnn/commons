import { z } from "zod";

const id = z.string().cuid();

// Dissent notes (signature depth FRD, FR-11, FR-12): one per member on a
// finalized or superseded decision, editable with history, withdrawable.
export const DISSENT_BODY_MIN = 10;
export const DISSENT_BODY_MAX = 2000;
export const dissentBodySchema = z.string().trim().min(DISSENT_BODY_MIN, "Say why in at least 10 characters.").max(DISSENT_BODY_MAX);

export const listDissentInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
});

export const recordDissentInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
  body: dissentBodySchema,
});

export const editDissentInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
  dissentId: id,
  body: dissentBodySchema,
});

export const withdrawDissentInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
  dissentId: id,
});

export const dissentHistoryInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
  dissentId: id,
});

export type ListDissentInput = z.infer<typeof listDissentInputSchema>;
export type RecordDissentInput = z.infer<typeof recordDissentInputSchema>;
export type EditDissentInput = z.infer<typeof editDissentInputSchema>;
export type WithdrawDissentInput = z.infer<typeof withdrawDissentInputSchema>;
export type DissentHistoryInput = z.infer<typeof dissentHistoryInputSchema>;
