import type { inferRouterOutputs } from "@trpc/server";
import type { DecisionHealthFilter } from "@repo/validators/decision";
import { REVIEW_WAIT_DAYS } from "@repo/validators/decision-insights";

import type { AppRouter } from "@/server/api/root";

// The health measures (FRD F12, FR-35), shared by the health board and
// Home's health cards so both say the same thing and open the same lists.
export type HealthCounts = inferRouterOutputs<AppRouter>["decisionInsights"]["health"]["counts"];
export type HealthKey = keyof HealthCounts;

export type HealthMeasure = {
  key: HealthKey;
  label: string;
  // "2 overdue revisits": the count in a sentence.
  one: string;
  many: string;
  description: string;
  // The decision list filter it opens, or null for open questions, which
  // live in discussions.
  filter: DecisionHealthFilter | null;
};

export const HEALTH_MEASURES: readonly HealthMeasure[] = [
  { key: "overdueRevisits", label: "Overdue revisits", one: "overdue revisit", many: "overdue revisits", description: "Decisions past their revisit date that nobody has revisited yet.", filter: "overdue-revisit" },
  { key: "waitingReviews", label: "Waiting on review", one: "proposal waiting on review", many: "proposals waiting on review", description: `Proposals with a review still pending after more than ${REVIEW_WAIT_DAYS} days.`, filter: "waiting-review" },
  { key: "failedAssumptions", label: "Failed assumptions", one: "decision with a failed assumption", many: "decisions with a failed assumption", description: "Decisions resting on an assumption that was marked failed.", filter: "failed-assumption" },
  { key: "openQuestions", label: "Open questions", one: "open question", many: "open questions", description: "Questions asked in discussions that are not answered yet.", filter: null },
  { key: "outcomeReviewsDue", label: "Outcome reviews due", one: "outcome review due", many: "outcome reviews due", description: "Finalized decisions whose outcome review date has come.", filter: "outcome-due" },
  { key: "noOwner", label: "No owner", one: "decision with no owner", many: "decisions with no owner", description: "Decisions that nobody owns, for example after their owner left.", filter: "no-owner" },
  // Work (H5 FR-24).
  { key: "decidedNoPlan", label: "Decided, no plan", one: "decision with no plan", many: "decisions with no plan", description: "Decided more than 7 days ago, not a policy, and no task serves it yet.", filter: "decided-no-plan" },
];

export const HEALTH_FILTER_LABELS: Record<DecisionHealthFilter, string> = {
  "overdue-revisit": "Overdue revisits",
  "waiting-review": "Waiting on review",
  "failed-assumption": "Failed assumptions",
  "outcome-due": "Outcome reviews due",
  "no-owner": "No owner",
  // Work (H5 FR-24).
  "decided-no-plan": "Decided, no plan",
};

export function measureSentence(measure: HealthMeasure, count: number) {
  return `${count} ${count === 1 ? measure.one : measure.many}`;
}

// Where a count opens: the filtered decision list, or the discussions.
export function measureHref(workspaceId: string, measure: HealthMeasure) {
  const base = `/workspace/${workspaceId}`;
  return measure.filter ? `${base}/decisions?health=${measure.filter}` : `${base}/discussions`;
}
