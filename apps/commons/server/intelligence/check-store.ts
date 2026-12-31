import type { DecisionCheckChoiceInput } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

// A check dialog's choice, applied when a decision is proposed or finalized
// (H6 TDD, Features, row 6; FRD FR-37, FR-39, FR-41). decisionService.create
// and finalize call this inside their transaction, with the check the client
// sent (or null). Row 6 fills the body: it reads the cached verdicts by
// checkId (the actor's, this workspace's, under 15 minutes old), writes
// DecisionCheck rows for the decision's version, applies the choice (link:
// CONFLICTS_WITH through linkDecisionsTx; anyway: acknowledgedAt; replace:
// nothing here, the client opens the supersede flow after finalize) and
// plans DECISION_CONFLICT for contradictions that stand.
// Row 1 stub: does nothing, so proposing and finalizing behave as before.

export type CheckedDecision = {
  id: string;
  workspaceId: string;
  version: number;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  question: string;
};

export type CheckActor = { userId: string; label: string };

export async function afterDecisionChecked(
  tx: Prisma.TransactionClient,
  decision: CheckedDecision,
  check: DecisionCheckChoiceInput | null,
  actor: CheckActor,
): Promise<void> {
  void tx;
  void decision;
  void check;
  void actor;
}
