"use client";

import { useRef, useState } from "react";

import { OUTCOME_RESULT_LABELS, OUTCOME_RESULTS, type OutcomeNextStep, type OutcomeResult } from "@repo/validators/follow-through";
import { decisionError } from "./decisionUI";
import { FollowThroughDialog, NextDayPicker, type FollowThroughDecision } from "./RevisitDialog";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { useFollowThroughActions } from "@/hooks/useFollowThrough";
import { addMonths, formatDay, isDue, localToday } from "@/lib/follow-through-dates";

const LEARNING_MAX = 2000;

// The result as a pill with its words (never colour alone, NFR-4).
export function OutcomeResultPill({ result }: { result: OutcomeResult }) {
  const tone = result === "WORKED" ? "decided" : result === "DID_NOT_WORK" ? "attention" : result === "PARTLY" ? "proposal" : "neutral";
  return <StatusPill tone={tone}>{OUTCOME_RESULT_LABELS[result]}</StatusPill>;
}

const RESULT_HINTS: Record<OutcomeResult, string> = {
  WORKED: "It did what we hoped.",
  PARTLY: "Some of it worked, some did not.",
  DID_NOT_WORK: "It did not get the result we wanted.",
  TOO_EARLY: "Check again on a later date.",
};

const NEXT_STEPS: Array<{ value: OutcomeNextStep; label: string }> = [
  { value: "KEEP", label: "Keep the decision" },
  { value: "REVISIT", label: "Revisit it on a date" },
  { value: "SUPERSEDE", label: "Supersede it" },
];

// F9: record how a finalized decision turned out (FR-28). "Too early to
// tell" needs the next review date; "Revisit" needs the revisit date. When
// both apply, one date serves both.
export function OutcomeReview({ workspaceId, decision, canSupersede, onClose, onSupersede }: {
  workspaceId: string;
  decision: FollowThroughDecision;
  canSupersede: boolean;
  onClose: () => void;
  onSupersede: () => void;
}) {
  const { recordOutcome } = useFollowThroughActions(workspaceId, decision.id);
  const [result, setResult] = useState<OutcomeResult | null>(null);
  const [learning, setLearning] = useState("");
  const [nextStep, setNextStep] = useState<OutcomeNextStep>("KEEP");
  const [nextAt, setNextAt] = useState(() => addMonths(localToday(), 3));
  const [problem, setProblem] = useState<string | null>(null);
  const submitting = useRef(false);
  const pending = recordOutcome.isPending;
  const needsDate = result === "TOO_EARLY" || nextStep === "REVISIT";
  const dateLabel = result === "TOO_EARLY" && nextStep === "REVISIT" ? "Next outcome review and revisit on" : result === "TOO_EARLY" ? "Next outcome review on" : "Revisit on";
  const due = decision.outcomeReviewAt ? (isDue(decision.outcomeReviewAt) ? `Outcome review due since ${formatDay(decision.outcomeReviewAt)}.` : `Outcome review planned for ${formatDay(decision.outcomeReviewAt)}.`) : "No outcome review date was set.";

  const submit = async () => {
    if (submitting.current) return;
    if (!result) { setProblem("Choose how it went."); return; }
    if (needsDate && (!nextAt || nextAt <= localToday())) { setProblem("Choose a date from tomorrow on."); return; }
    setProblem(null);
    submitting.current = true;
    try {
      await recordOutcome.mutateAsync({
        workspaceId, decisionId: decision.id, expectedVersion: decision.version, result, nextStep,
        ...(learning.trim() ? { learning: learning.trim() } : {}),
        ...(needsDate ? { nextAt } : {}),
      });
      onClose();
      if (nextStep === "SUPERSEDE" && canSupersede) onSupersede();
    } catch { /* The answers stay for another try. */ }
    finally { submitting.current = false; }
  };

  return <FollowThroughDialog
    titleId="outcome-title" label="Outcome review" title="How did it go?" busy={pending} onClose={onClose}
    description={<><strong className="text-text-primary">{decision.question}</strong> · {due}</>}
    footer={<>
      <Button variant="ghost" disabled={pending} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={pending} onClick={() => void submit()}>{pending ? "Recording..." : "Record outcome"}</Button>
    </>}
  >
    <fieldset disabled={pending} className="mt-5">
      <legend className="text-sm font-medium text-text-primary">Result</legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{OUTCOME_RESULTS.map((value) => <label key={value} className={`flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm focus-within:outline-2 focus-within:outline-focus-ring ${result === value ? "border-brand-link bg-callout" : "border-border-subtle hover:bg-surface-hover"}`}>
        <input type="radio" name="outcome-result" value={value} checked={result === value} onChange={() => { setResult(value); setProblem(null); }} className="mt-1 accent-brand-accent" />
        <span className="min-w-0"><span className="block font-medium text-text-primary">{OUTCOME_RESULT_LABELS[value]}</span><span className="mt-0.5 block text-xs text-text-muted">{RESULT_HINTS[value]}</span></span>
      </label>)}</div>
    </fieldset>
    <div className="mt-5">
      <label htmlFor="outcome-learning" className="block text-sm font-medium text-text-primary">What did the team learn? <span className="font-normal text-text-muted">(optional)</span></label>
      <textarea id="outcome-learning" rows={4} maxLength={LEARNING_MAX} value={learning} disabled={pending} onChange={(event) => setLearning(event.target.value)} aria-describedby="outcome-learning-count" className="mt-2 min-h-24 w-full resize-y rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25" />
      <p id="outcome-learning-count" className="mt-1 text-xs text-text-muted">{learning.length} of {LEARNING_MAX} characters</p>
    </div>
    <fieldset disabled={pending} className="mt-5">
      <legend className="text-sm font-medium text-text-primary">Next step</legend>
      <div className="mt-2 flex flex-wrap gap-2">{NEXT_STEPS.map((item) => <label key={item.value} className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-[9px] border px-3 text-[0.8125rem] focus-within:outline-2 focus-within:outline-focus-ring ${nextStep === item.value ? "border-brand-link bg-callout text-text-primary" : "border-border text-text-secondary hover:bg-surface-hover"}`}>
        <input type="radio" name="outcome-next-step" value={item.value} checked={nextStep === item.value} onChange={() => { setNextStep(item.value); setProblem(null); }} className="accent-brand-accent" />
        {item.label}
      </label>)}</div>
      {nextStep === "SUPERSEDE" && !canSupersede ? <p className="mt-2 text-xs text-text-muted">A workspace manager replaces the decision; the outcome is recorded now.</p> : null}
      {needsDate ? <NextDayPicker id="outcome-next" label={dateLabel} value={nextAt} onChange={(value) => { setNextAt(value); setProblem(null); }} disabled={pending} /> : null}
    </fieldset>
    {problem ? <p role="alert" className="mt-3 text-sm text-danger">{problem}</p> : null}
    {recordOutcome.error ? <p role="alert" className="mt-4 text-sm text-danger">{recordOutcome.error.data?.code === "BAD_REQUEST" ? recordOutcome.error.message : decisionError(recordOutcome.error, "Could not record the outcome. Your answers are still here.")}</p> : null}
  </FollowThroughDialog>;
}
