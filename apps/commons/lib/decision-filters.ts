import {
  DECISION_CONFIDENCES,
  DECISION_HEALTH_FILTERS,
  DECISION_STATUSES,
  DECISION_TYPES,
  type DecisionFilters,
} from "@repo/validators/decision";
import type { SavedViewPage } from "@repo/validators/saved-view";

import { parseTaskQuery, serializeTaskQuery } from "./work/task-filters";

// The one filter codec (signature depth TDD, "Filters are one codec"; FR-34,
// FR-38): the decision list, timeline, graph and saved views read and write
// filters in the address with it, so a saved view is a page plus a query.
//
// Address keys: type, owner, status, confidence, health, team. Unknown keys and
// values are dropped and reported, so a stale saved view opens with that
// filter removed and a notice. `view` is not a filter: it names the saved
// view an address was opened from, so the page can show that notice.

export type FilterKey = keyof DecisionFilters;

export const FILTER_KEYS: readonly FilterKey[] = ["type", "owner", "status", "confidence", "health", "team"];

// Address keys the codec leaves alone (neither kept nor reported as dropped).
export const SAVED_VIEW_PARAM = "view";

// Which filters each page offers.
export const PAGE_FILTERS: Record<SavedViewPage, readonly FilterKey[]> = {
  DECISIONS: ["type", "owner", "status", "confidence", "health", "team"],
  TIMELINE: ["type", "owner", "status", "confidence", "team"],
  GRAPH: ["type", "status"],
  // The discussions list has no decision filters yet; its saved views keep the page only.
  DISCUSSIONS: [],
  // The Tasks page keeps its own state in the address (work FR-7): parseFilters
  // and serializeFilters hand it to lib/work/task-filters.ts.
  TASKS: [],
};

const CUID = /^c[a-z0-9]{20,32}$/;

const VALID: Record<FilterKey, (value: string) => boolean> = {
  type: (value) => (DECISION_TYPES as readonly string[]).includes(value),
  owner: (value) => value === "none" || CUID.test(value),
  status: (value) => (DECISION_STATUSES as readonly string[]).includes(value),
  confidence: (value) => (DECISION_CONFIDENCES as readonly string[]).includes(value),
  health: (value) => (DECISION_HEALTH_FILTERS as readonly string[]).includes(value),
  // The owning team (H7 FR-12); its filter is row 2's TeamFilter.
  team: (value) => value === "none" || CUID.test(value),
};

export type ParsedFilters = {
  filters: DecisionFilters;
  // Keys present in the address that were not kept (unknown key or value).
  dropped: string[];
};

type QueryLike = string | URLSearchParams | { toString(): string };

function toParams(query: QueryLike): URLSearchParams {
  if (query instanceof URLSearchParams) return query;
  const text = String(query);
  return new URLSearchParams(text.startsWith("?") ? text.slice(1) : text);
}

// Reads filters from an address query. Only the page's keys are kept; the
// first value of a repeated key wins. `knownOwners`, when given, also drops
// an owner who is no longer a member (FR-38).
export function parseFilters(query: QueryLike, page: SavedViewPage = "DECISIONS", options: { knownOwners?: ReadonlySet<string> } = {}): ParsedFilters {
  const params = toParams(query);
  if (page === "TASKS") {
    // The task codec's keys travel as they are, in this shape (work FR-7).
    const parsed = parseTaskQuery(params);
    return { filters: Object.fromEntries(new URLSearchParams(serializeTaskQuery(parsed.state))) as DecisionFilters, dropped: parsed.dropped };
  }
  const allowed = new Set<string>(PAGE_FILTERS[page]);
  const filters: Record<string, string> = {};
  const dropped: string[] = [];
  for (const [key, value] of params) {
    if (key === SAVED_VIEW_PARAM || key in filters || dropped.includes(key)) continue;
    const valid = allowed.has(key) && VALID[key as FilterKey](value)
      && !(key === "owner" && value !== "none" && options.knownOwners && !options.knownOwners.has(value));
    if (valid) filters[key] = value;
    else dropped.push(key);
  }
  return { filters: filters as DecisionFilters, dropped };
}

// Writes filters as a query string (without "?"), keys in a fixed order so
// the same filters always give the same address and saved view.
export function serializeFilters(filters: DecisionFilters, page: SavedViewPage = "DECISIONS"): string {
  if (page === "TASKS") return serializeTaskQuery(parseTaskQuery(new URLSearchParams(filters as Record<string, string>)).state);
  const params = new URLSearchParams();
  for (const key of PAGE_FILTERS[page]) {
    const value = filters[key];
    if (value !== undefined && VALID[key](value)) params.set(key, value);
  }
  return params.toString();
}

export function hasFilters(filters: DecisionFilters): boolean {
  return FILTER_KEYS.some((key) => filters[key] !== undefined);
}

// The page each saved view opens (FR-37).
export function pagePath(workspaceId: string, page: SavedViewPage): string {
  const base = `/workspace/${workspaceId}`;
  switch (page) {
    case "DECISIONS": return `${base}/decisions`;
    case "TIMELINE": return `${base}/decisions/timeline`;
    case "GRAPH": return `${base}/decisions/graph`;
    case "DISCUSSIONS": return `${base}/discussions`;
    case "TASKS": return `${base}/tasks`;
  }
}

export function viewHref(workspaceId: string, page: SavedViewPage, query: string): string {
  const clean = serializeFilters(parseFilters(query, page).filters, page);
  return clean ? `${pagePath(workspaceId, page)}?${clean}` : pagePath(workspaceId, page);
}
