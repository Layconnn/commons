import {
  TASK_DUE_FILTERS,
  TASK_GROUPS,
  TASK_PRIORITIES,
  TASK_SORTS,
  TASK_STATUSES,
  TASK_TABS,
  type TaskFilters,
  type TaskGroup,
  type TaskPriorityValue,
  type TaskSort,
  type TaskStatusValue,
  type TaskTab,
} from "@repo/validators/task";

import { PRIORITY_LABELS, STATUS_LABELS } from "./labels";

// The Tasks page's state in the address (work FRD, F2, FR-5, FR-7): tab,
// filters, grouping, sort and list or board. Saved views store exactly this
// query (lib/decision-filters.ts hands page TASKS to it), so a view is the
// page plus its address. Defaults are left out, keys come in a fixed order,
// and unknown keys or values are dropped and reported, like the decision
// filters.
//
// Keys: tab, status, assignee, priority, decision, project, cycle, due, team, q,
// group, sort, layout. Lists are comma-separated ("status=TODO,IN_PROGRESS").

export type TaskLayout = "list" | "board";

export type TaskPageState = {
  tab: TaskTab;
  filters: TaskFilters;
  group: TaskGroup;
  sort: TaskSort;
  layout: TaskLayout;
};

export const DEFAULT_TASK_STATE: TaskPageState = { tab: "all", filters: {}, group: "status", sort: "manual", layout: "list" };

export const TASK_QUERY_KEYS = ["tab", "status", "assignee", "priority", "decision", "project", "cycle", "due", "team", "q", "group", "sort", "layout"] as const;

const CUID = /^c[a-z0-9]{20,32}$/;
const LAYOUTS: readonly TaskLayout[] = ["list", "board"];
// Not filters: the saved view an address was opened from, and "new task".
const IGNORED = new Set(["view", "new"]);

type QueryLike = string | URLSearchParams | { toString(): string };

function toParams(query: QueryLike): URLSearchParams {
  if (query instanceof URLSearchParams) return query;
  const text = String(query);
  return new URLSearchParams(text.startsWith("?") ? text.slice(1) : text);
}

function list<T extends string>(value: string, allowed: readonly T[]): T[] | null {
  const items = value.split(",").map((item) => item.trim()).filter(Boolean);
  if (!items.length || !items.every((item) => (allowed as readonly string[]).includes(item))) return null;
  return allowed.filter((item) => items.includes(item));
}

export function parseTaskQuery(query: QueryLike): { state: TaskPageState; dropped: string[] } {
  const params = toParams(query);
  const state: TaskPageState = { ...DEFAULT_TASK_STATE, filters: {} };
  const dropped: string[] = [];
  const seen = new Set<string>();
  for (const [key, raw] of params) {
    if (IGNORED.has(key) || seen.has(key)) continue;
    seen.add(key);
    const value = raw.trim();
    let ok = true;
    switch (key) {
      case "tab": ok = (TASK_TABS as readonly string[]).includes(value); if (ok) state.tab = value as TaskTab; break;
      case "status": { const items = list<TaskStatusValue>(value, TASK_STATUSES); ok = Boolean(items); if (items) state.filters.statuses = items; break; }
      case "priority": { const items = list<TaskPriorityValue>(value, TASK_PRIORITIES); ok = Boolean(items); if (items) state.filters.priorities = items; break; }
      case "assignee": ok = value === "me" || value === "none" || CUID.test(value); if (ok) state.filters.assignee = value; break;
      case "decision": ok = value === "none" || CUID.test(value); if (ok) state.filters.decision = value; break;
      case "project": ok = value === "none" || CUID.test(value); if (ok) state.filters.project = value; break;
      case "cycle": ok = value === "none" || value === "current" || CUID.test(value); if (ok) state.filters.cycle = value; break;
      case "due": ok = (TASK_DUE_FILTERS as readonly string[]).includes(value); if (ok) state.filters.due = value as TaskFilters["due"]; break;
      // The owning team (H7 FR-12).
      case "team": ok = value === "none" || CUID.test(value); if (ok) state.filters.team = value; break;
      case "q": ok = value.length > 0 && value.length <= 200; if (ok) state.filters.query = value; break;
      case "group": ok = (TASK_GROUPS as readonly string[]).includes(value); if (ok) state.group = value as TaskGroup; break;
      case "sort": ok = (TASK_SORTS as readonly string[]).includes(value); if (ok) state.sort = value as TaskSort; break;
      case "layout": ok = (LAYOUTS as readonly string[]).includes(value); if (ok) state.layout = value as TaskLayout; break;
      default: ok = false;
    }
    if (!ok) dropped.push(key);
  }
  return { state, dropped };
}

// Without "?". The same state always gives the same address.
export function serializeTaskQuery(state: TaskPageState): string {
  const params = new URLSearchParams();
  const { filters } = state;
  if (state.tab !== DEFAULT_TASK_STATE.tab) params.set("tab", state.tab);
  if (filters.statuses?.length) params.set("status", TASK_STATUSES.filter((status) => filters.statuses!.includes(status)).join(","));
  if (filters.assignee) params.set("assignee", filters.assignee);
  if (filters.priorities?.length) params.set("priority", TASK_PRIORITIES.filter((priority) => filters.priorities!.includes(priority)).join(","));
  if (filters.decision) params.set("decision", filters.decision);
  if (filters.project) params.set("project", filters.project);
  if (filters.cycle) params.set("cycle", filters.cycle);
  if (filters.due) params.set("due", filters.due);
  if (filters.team) params.set("team", filters.team);
  if (filters.query?.trim()) params.set("q", filters.query.trim());
  if (state.group !== DEFAULT_TASK_STATE.group) params.set("group", state.group);
  if (state.sort !== DEFAULT_TASK_STATE.sort) params.set("sort", state.sort);
  if (state.layout !== DEFAULT_TASK_STATE.layout) params.set("layout", state.layout);
  return params.toString();
}

export function activeFilterCount(filters: TaskFilters): number {
  return [filters.statuses?.length, filters.assignee, filters.priorities?.length, filters.decision, filters.project, filters.cycle, filters.due, filters.team, filters.query?.trim()].filter(Boolean).length;
}

export const TAB_LABELS: Record<TaskTab, string> = { all: "All", active: "Active", backlog: "Backlog" };
export const GROUP_LABELS: Record<TaskGroup, string> = { status: "Status", assignee: "Assignee", priority: "Priority", project: "Project", decision: "Decision", none: "No grouping" };
export const SORT_LABELS: Record<TaskSort, string> = { manual: "Manual", priority: "Priority", due: "Due date", created: "Created", updated: "Updated" };
export const DUE_FILTER_LABELS: Record<NonNullable<TaskFilters["due"]>, string> = { overdue: "Overdue", week: "Due this week", none: "No due date" };

// "Active, Status: Todo, Assignee: Me" for the saved-view dialog; null when
// the page opens as it is by default. Ids are named generically: the view
// keeps them, the dialog does not need to look them up.
export function describeTaskState(state: TaskPageState): string | null {
  const { filters } = state;
  const parts: string[] = [];
  if (state.tab !== "all") parts.push(TAB_LABELS[state.tab]);
  if (filters.statuses?.length) parts.push(`Status: ${filters.statuses.map((status) => STATUS_LABELS[status]).join(", ")}`);
  if (filters.assignee) parts.push(`Assignee: ${filters.assignee === "me" ? "Me" : filters.assignee === "none" ? "No one" : "a member"}`);
  if (filters.priorities?.length) parts.push(`Priority: ${filters.priorities.map((priority) => PRIORITY_LABELS[priority]).join(", ")}`);
  if (filters.decision) parts.push(filters.decision === "none" ? "No decision" : "One decision");
  if (filters.project) parts.push(filters.project === "none" ? "No project" : "One project");
  if (filters.cycle) parts.push(filters.cycle === "none" ? "No cycle" : filters.cycle === "current" ? "Current cycle" : "One cycle");
  if (filters.due) parts.push(DUE_FILTER_LABELS[filters.due]);
  if (filters.query?.trim()) parts.push(`“${filters.query.trim()}”`);
  if (state.group !== "status") parts.push(`grouped by ${GROUP_LABELS[state.group].toLowerCase()}`);
  if (state.sort !== "manual") parts.push(`sorted by ${SORT_LABELS[state.sort].toLowerCase()}`);
  if (state.layout === "board") parts.push("as a board");
  return parts.length ? parts.join(", ") : null;
}
