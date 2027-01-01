"use client";

import { ExternalLink } from "lucide-react";
import { useWatch, type Control } from "react-hook-form";

import { SIMILAR_QUESTION_MIN, type SimilarDecision } from "@repo/validators/intelligence";
import type { DecisionDraft } from "@/components/decision/decisionFields";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { useDebounced } from "@/hooks/useDebounced";
import { trpc } from "@/lib/trpc/api-client";

// Similar decisions under the question while writing (H6 FRD, F6, FR-36,
// FR-42): up to three, once the question has 12 characters, no AI, so it
// works when AI is off. Updated at most every 600 ms while typing; each opens
// in a new tab so the draft stays. Nothing is shown when none match.
// Live: decisionCheck.similar follows every decision change (lib/live/rules.ts).
export const SIMILAR_DEBOUNCE_MS = 600;

const shortDate = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

export function decisionName(decision: Pick<SimilarDecision, "number" | "question">): string {
  return decision.number ? `Decision ${decision.number}: ${decision.question}` : decision.question;
}

// One similar decision: status, number or question, decided date. Shared by
// the form and the record's Checks panel.
export function SimilarDecisionRow({ decision }: { decision: SimilarDecision }) {
  return <li className="canopy-row flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border-subtle px-3.5 py-2.5 first:border-t-0">
    <DecisionStatus status={decision.status} />
    <a href={decision.href} target="_blank" rel="noreferrer" className="group inline-flex min-h-6 min-w-0 flex-1 items-center gap-1.5 text-sm font-medium text-text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
      <span className="min-w-0 wrap-anywhere">{decisionName(decision)}</span>
      <ExternalLink size={13} aria-hidden="true" className="shrink-0 text-text-muted group-hover:text-text-secondary" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
    {decision.decidedAt ? <span className="text-xs text-text-muted">Decided <time dateTime={decision.decidedAt}>{shortDate(decision.decidedAt)}</time></span> : null}
  </li>;
}

export function SimilarDecisionList({ items, labelledBy }: { items: SimilarDecision[]; labelledBy: string }) {
  return <ul aria-labelledby={labelledBy} className="mt-2 overflow-hidden rounded-xl border border-border-subtle bg-surface">
    {items.map((item) => <SimilarDecisionRow key={item.id} decision={item} />)}
  </ul>;
}

export function SimilarDecisions({ workspaceId, question, outcome, excludeId }: {
  workspaceId: string;
  question: string;
  outcome?: string;
  // The decision being edited.
  excludeId?: string;
}) {
  const typedQuestion = useDebounced(question.trim(), SIMILAR_DEBOUNCE_MS);
  const typedOutcome = useDebounced(outcome?.trim() ?? "", SIMILAR_DEBOUNCE_MS);
  const enabled = Boolean(workspaceId) && typedQuestion.length >= SIMILAR_QUESTION_MIN;
  const similar = trpc.decisionCheck.similar.useQuery(
    { workspaceId, question: typedQuestion.slice(0, 240), ...(typedOutcome ? { outcome: typedOutcome.slice(0, 5000) } : {}), ...(excludeId ? { excludeId } : {}) },
    { enabled, placeholderData: (previous) => previous, staleTime: 30_000, retry: false },
  );
  const items = enabled ? similar.data ?? [] : [];
  if (!items.length) return null;
  return <section aria-labelledby="similar-decisions-heading" className="min-w-0 rounded-2xl border border-border-subtle bg-surface-subtle px-4 py-3.5">
    <h3 id="similar-decisions-heading" className="type-canopy-label m-0 text-xs">Similar decisions</h3>
    <p className="mt-1 text-xs leading-5 text-text-muted">Already in the record. Open one to compare before you propose.</p>
    <SimilarDecisionList items={items} labelledBy="similar-decisions-heading" />
  </section>;
}

// The create form's slot: follows its question and outcome as they are typed.
export function SimilarDecisionsForForm({ workspaceId, control, excludeId }: { workspaceId: string; control: Control<DecisionDraft>; excludeId?: string }) {
  const [question, outcome] = useWatch({ control, name: ["question", "outcome"] });
  return <SimilarDecisions workspaceId={workspaceId} question={question ?? ""} outcome={outcome ?? ""} excludeId={excludeId} />;
}
