"use client";

import type { ReactNode } from "react";

import type { DecisionType } from "@repo/validators/decision";
import type { DecisionCheckChoiceInput } from "@repo/validators/intelligence";

export type DecisionCheckDraft = {
  question: string;
  outcome?: string;
  rationale?: string;
  type?: DecisionType;
  // Set when finalizing a saved proposal.
  decisionId?: string;
};

// Wraps Propose and Finalize (H6 FRD, F7, FR-37, FR-39): when AI is ready and
// similar decisions exist, checks first (at most 8 seconds), then submits or
// opens the check dialog; submit receives the dialog's choice for
// decision.create / decision.finalize (input.check).
// Row 1 stub with the final signature: passes straight through to submit.
export function useDecisionCheck({ workspaceId, mode }: { workspaceId: string; mode: "propose" | "finalize" }): {
  run: (draft: DecisionCheckDraft, submit: (check?: DecisionCheckChoiceInput) => unknown) => Promise<void>;
  checking: boolean;
  // "Checking against 12 decisions…" while it runs.
  status: string | null;
  // The dialog to render next to the form (null until a verdict needs it).
  dialog: ReactNode;
} {
  void workspaceId;
  void mode;
  return {
    run: async (_draft, submit) => {
      void _draft;
      await submit(undefined);
    },
    checking: false,
    status: null,
    dialog: null,
  };
}
