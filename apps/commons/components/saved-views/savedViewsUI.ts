import type { DecisionFilters } from "@repo/validators/decision";
import { DECISION_TYPE_LABELS } from "@repo/validators/decision-templates";
import type { SavedViewPage } from "@repo/validators/saved-view";

import { FILTER_KEYS, type FilterKey } from "@/lib/decision-filters";

// Shared words for saved views (signature depth FRD, F13, FR-37, FR-38).

type MutationError = { data?: { code?: string } | null; message?: string } | null | undefined;

export const PAGE_LABELS: Record<SavedViewPage, string> = {
  DECISIONS: "Decisions",
  TIMELINE: "Timeline",
  GRAPH: "Graph",
  DISCUSSIONS: "Discussions",
  TASKS: "Tasks",
};

export const FILTER_LABELS: Record<FilterKey, string> = {
  type: "Type",
  owner: "Owner",
  status: "Status",
  confidence: "Confidence",
  health: "Health",
  team: "Team",
};

const STATUS_LABELS: Record<string, string> = { PROPOSED: "Proposal", DECIDED: "Decided", SUPERSEDED: "Replaced" };
const CONFIDENCE_LABELS: Record<string, string> = { LOW: "Low confidence", MEDIUM: "Medium confidence", HIGH: "High confidence" };
const HEALTH_LABELS: Record<string, string> = {
  "overdue-revisit": "Overdue revisit",
  "waiting-review": "Waiting on review",
  "failed-assumption": "Failed assumption",
  "outcome-due": "Outcome review due",
  "no-owner": "No owner",
  "decided-no-plan": "Decided, no plan",
};

function valueLabel(key: FilterKey, value: string): string {
  switch (key) {
    case "type": return DECISION_TYPE_LABELS[value as keyof typeof DECISION_TYPE_LABELS] ?? value;
    case "owner": return value === "none" ? "No owner" : "A chosen member";
    case "status": return STATUS_LABELS[value] ?? value;
    case "confidence": return CONFIDENCE_LABELS[value] ?? value;
    case "health": return HEALTH_LABELS[value] ?? value;
    case "team": return value === "none" ? "No team" : "A chosen team";
  }
}

// "Status: Decided, Type: ADR", or null with no filters.
export function describeFilters(filters: DecisionFilters): string | null {
  const parts = FILTER_KEYS.flatMap((key) => {
    const value = filters[key];
    return value === undefined ? [] : [`${FILTER_LABELS[key]}: ${valueLabel(key, value)}`];
  });
  return parts.length ? parts.join(", ") : null;
}

// "the Owner filter", "the Owner and Type filters".
export function droppedPhrase(dropped: string[]): string {
  const names = dropped.map((key) => FILTER_LABELS[key as FilterKey] ?? key);
  if (names.length <= 1) return `the ${names[0] ?? "unknown"} filter`;
  return `the ${names.slice(0, -1).join(", ")} and ${names.at(-1)} filters`;
}

export function savedViewError(error: MutationError, fallback: string) {
  if (!error) return null;
  const code = error.data?.code;
  // The server's own words for the 50-view limit.
  if (code === "CONFLICT" && error.message) return error.message;
  if (code === "FORBIDDEN" || code === "UNAUTHORIZED") return "You no longer have access to this workspace.";
  if (code === "NOT_FOUND") return "This view is no longer available.";
  if (code === "TOO_MANY_REQUESTS") return "Too many attempts. Please wait a moment and try again.";
  return fallback;
}

export function nameProblem(name: string): string | null {
  const length = name.trim().length;
  if (!length) return "Name the view.";
  if (length > 60) return "Keep the name under 60 characters.";
  return null;
}

export const fieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary focus-visible:border-focus-ring focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/25";
