"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import type { DecisionType } from "@repo/validators/decision";
import { SIMILAR_QUESTION_MIN, type CheckDraftResult, type DecisionCheckChoice, type DecisionCheckChoiceInput } from "@repo/validators/intelligence";
import { SupersedeDecisionDialog } from "@/components/decision/SupersedeDecisionDialog";
import { useAiState } from "@/components/intelligence/useAiState";
import { CHECK_TIMEOUT_MS } from "@/lib/ai/limits";
import { interruptingVerdicts, replaceTarget } from "@/lib/intelligence/checks";
import { trpc } from "@/lib/trpc/api-client";

import { CheckDialog } from "./CheckDialog";

export type DecisionCheckDraft = {
  question: string;
  outcome?: string;
  rationale?: string;
  type?: DecisionType;
  // Set when finalizing a saved proposal.
  decisionId?: string;
};

export const CHECKING_STATUS = "Checking against similar decisions…";

// The check may take at most 8 seconds; then the decision saves unchecked (FR-37).
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(null); });
  });
}

type Pending = { result: CheckDraftResult; draft: DecisionCheckDraft; resolve: (choice: DecisionCheckChoice | null) => void };
type Replacing = { old: { id: string; question: string; version: number }; replacementId: string };

// Wraps Propose and Finalize (H6 FRD, F7, FR-37, FR-39, FR-42): when AI is
// ready and similar decisions exist, checks first (at most 8 seconds), then
// submits or opens the check dialog; submit receives the dialog's choice for
// decision.create / decision.finalize (input.check). Without AI, with nothing
// similar, or when the check fails or takes too long, it submits with no
// check and the record shows "Not checked". Finalizing a decision already
// checked at its current version does not check again. "Finalize as a
// replacement" opens H2's supersede flow once the decision is final.
export function useDecisionCheck({ workspaceId, mode }: { workspaceId: string; mode: "propose" | "finalize" }): {
  run: (draft: DecisionCheckDraft, submit: (check?: DecisionCheckChoiceInput) => unknown) => Promise<void>;
  checking: boolean;
  // "Checking against similar decisions…" while it runs.
  status: string | null;
  // The dialog to render next to the form (null until a verdict needs it).
  dialog: ReactNode;
} {
  const ai = useAiState(workspaceId);
  const utils = trpc.useUtils();
  const checkDraft = trpc.decisionCheck.checkDraft.useMutation();
  const [checking, setChecking] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [replacing, setReplacing] = useState<Replacing | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  // Leaving the page with the dialog open cancels: nothing is saved.
  useEffect(() => () => pendingRef.current?.resolve(null), []);
  const ready = ai.data?.state === "ready";

  const run = useCallback(async (draft: DecisionCheckDraft, submit: (check?: DecisionCheckChoiceInput) => unknown) => {
    const question = draft.question.trim();
    if (!ready || question.length < SIMILAR_QUESTION_MIN) { await submit(undefined); return; }
    if (mode === "finalize" && draft.decisionId) {
      const stored = await utils.decisionCheck.list.fetch({ workspaceId, decisionId: draft.decisionId }).catch(() => null);
      if (stored && stored.checkedVersion !== null && stored.checkedVersion === stored.currentVersion) { await submit(undefined); return; }
    }
    const outcome = draft.outcome?.trim() || undefined;
    const similar = await utils.decisionCheck.similar.fetch({ workspaceId, question: question.slice(0, 240), ...(outcome ? { outcome: outcome.slice(0, 5000) } : {}), ...(draft.decisionId ? { excludeId: draft.decisionId } : {}) }).catch(() => []);
    if (!similar.length) { await submit(undefined); return; }
    setChecking(true);
    const result = await within(checkDraft.mutateAsync({
      workspaceId, question: question.slice(0, 240), type: draft.type ?? "GENERAL",
      ...(outcome ? { outcome: outcome.slice(0, 5000) } : {}),
      ...(draft.rationale?.trim() ? { rationale: draft.rationale.trim().slice(0, 5000) } : {}),
      ...(draft.decisionId ? { decisionId: draft.decisionId } : {}),
    }), CHECK_TIMEOUT_MS);
    setChecking(false);
    if (!result?.checkId) { await submit(undefined); return; }
    const checkId = result.checkId;
    if (!interruptingVerdicts(result.verdicts).length) { await submit({ checkId, choice: "anyway" }); return; }
    const choice = await new Promise<DecisionCheckChoice | null>((resolve) => {
      const next = { result, draft, resolve };
      pendingRef.current = next;
      setPending(next);
    });
    pendingRef.current = null;
    setPending(null);
    if (!choice) return;
    await submit({ checkId, choice });
    const target = choice === "replace" && mode === "finalize" && draft.decisionId ? replaceTarget(result.verdicts) : null;
    if (target && draft.decisionId) {
      const old = await utils.decision.getById.fetch({ workspaceId, decisionId: target.candidate.id }).catch(() => null);
      if (old && old.status === "DECIDED") setReplacing({ old: { id: old.id, question: old.question, version: old.version }, replacementId: draft.decisionId });
    }
  }, [checkDraft, mode, ready, utils, workspaceId]);

  const dialog = pending
    ? <CheckDialog mode={mode} result={pending.result} draft={pending.draft} onChoose={(choice) => pending.resolve(choice)} onCancel={() => pending.resolve(null)} />
    : replacing
      ? <SupersedeDecisionDialog workspaceId={workspaceId} oldDecision={replacing.old} initialReplacementId={replacing.replacementId} onClose={() => setReplacing(null)} />
      : null;
  return { run, checking, status: checking ? CHECKING_STATUS : null, dialog };
}
