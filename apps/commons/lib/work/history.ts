import type { TaskHistoryItem, TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";

import { LINK_STATE_LABELS, PRIORITY_LABELS, STATUS_LABELS } from "./labels";

// History lines (work FRD, F3.4, FR-16): "Ada changed status from Todo to In
// progress", "Commons automation · Move on PR changed status from Todo to In
// progress", "GitHub linked pull request acme/web#118". Pure: the activity
// list renders the actor and the rest of the sentence separately. Values are
// the snapshots applyTaskChanges wrote (server/work/task-write.ts), so a
// renamed project or decision reads as it was then.

type Value = unknown;
type Named = { id?: string; label?: string; name?: string; number?: number | null; question?: string };

const record = (value: Value): Named | null => (value && typeof value === "object" ? value as Named : null);
const quoted = (text: string) => `“${text.length > 80 ? `${text.slice(0, 79)}…` : text}”`;

function status(value: Value): string {
  return typeof value === "string" && value in STATUS_LABELS ? STATUS_LABELS[value as TaskStatusValue] : "none";
}

function priority(value: Value): string {
  return typeof value === "string" && value in PRIORITY_LABELS ? PRIORITY_LABELS[value as TaskPriorityValue] : "No priority";
}

function person(value: Value): string {
  return record(value)?.label?.trim() || "a former member";
}

function decision(value: Value): string {
  const row = record(value);
  if (!row) return "a decision";
  const number = typeof row.number === "number" ? `#${row.number} ` : "";
  return `${number}${row.question ? quoted(row.question) : "a decision"}`.trim();
}

function project(value: Value): string {
  const name = record(value)?.name;
  return name ? quoted(name) : "a project";
}

function cycle(value: Value): string {
  const number = record(value)?.number;
  return typeof number === "number" ? `Cycle ${number}` : "a cycle";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2027-01-04" → "4 Jan 2027", read as a calendar day (no time zone).
export function dayLabel(value: Value): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return "a day";
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return `${day} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

function points(value: Value): string {
  return typeof value === "number" ? `${value} ${value === 1 ? "point" : "points"}` : "none";
}

// A GitHub link as history stores it (rows 7 and 8): kind, repository,
// number or SHA, and state.
type LinkValue = { kind?: string; repo?: string; repoFullName?: string; number?: number | null; sha?: string | null; state?: string; title?: string };

function linkName(value: Value): string {
  const link = (record(value) ?? {}) as LinkValue;
  const kind = link.kind === "PULL_REQUEST" ? "pull request" : link.kind === "ISSUE" ? "issue" : link.kind === "COMMIT" ? "commit" : "link";
  const repo = link.repoFullName ?? link.repo ?? "";
  const ref = typeof link.number === "number" ? `${repo}#${link.number}` : link.sha ? `${repo}@${link.sha.slice(0, 7)}` : repo;
  return ref ? `${kind} ${ref}` : kind;
}

function linkState(value: Value): string {
  const state = (record(value) as LinkValue | null)?.state ?? (typeof value === "string" ? value : "");
  return state in LINK_STATE_LABELS ? LINK_STATE_LABELS[state as keyof typeof LINK_STATE_LABELS] : "Unknown";
}

function team(value: Value): string {
  const row = record(value) as { handle?: string | null; name?: string } | null;
  return row?.handle ? `@${row.handle}` : row?.name ?? "a team";
}

// The sentence after the actor's name.
export function historySentence(item: Pick<TaskHistoryItem, "field" | "from" | "to">): string {
  const { field, from, to } = item;
  switch (field) {
    case "created": return "created the task";
    case "title": return typeof from === "string" && typeof to === "string" ? `renamed the task from ${quoted(from)} to ${quoted(to)}` : "renamed the task";
    case "description": return "updated the description";
    case "status": return `changed status from ${status(from)} to ${status(to)}`;
    case "priority": return `changed priority from ${priority(from)} to ${priority(to)}`;
    case "estimate":
      if (to === null || to === undefined) return "removed the estimate";
      return from === null || from === undefined ? `set the estimate to ${points(to)}` : `changed the estimate from ${points(from)} to ${points(to)}`;
    case "assignee":
      if (to === null || to === undefined) return `unassigned ${person(from)}`;
      return from === null || from === undefined ? `assigned ${person(to)}` : `reassigned from ${person(from)} to ${person(to)}`;
    case "unassigned_left": return `unassigned ${person(from)}: left the workspace`;
    case "due":
      if (to === null || to === undefined) return "removed the due date";
      return from === null || from === undefined ? `set the due date to ${dayLabel(to)}` : `changed the due date from ${dayLabel(from)} to ${dayLabel(to)}`;
    case "decision":
      if (to === null || to === undefined) return `unlinked decision ${decision(from)}`;
      return from === null || from === undefined ? `linked decision ${decision(to)}` : `changed the decision from ${decision(from)} to ${decision(to)}`;
    case "project":
      if (to === null || to === undefined) return `removed the task from project ${project(from)}`;
      return from === null || from === undefined ? `moved the task to project ${project(to)}` : `moved the task from project ${project(from)} to ${project(to)}`;
    case "cycle":
      if (to === null || to === undefined) return `removed the task from ${cycle(from)}`;
      return from === null || from === undefined ? `added the task to ${cycle(to)}` : `moved the task from ${cycle(from)} to ${cycle(to)}`;
    case "carried_over": return `carried the task over from ${cycle(from)} to ${cycle(to)}`;
    // Enterprise (H7 FR-12): the owning team.
    case "team":
      if (to === null || to === undefined) return `removed the owning team ${team(from)}`;
      return from === null || from === undefined ? `set the owning team to ${team(to)}` : `changed the owning team from ${team(from)} to ${team(to)}`;
    case "comment": return "commented";
    case "link_added":
    case "link": return to === null || to === undefined ? `unlinked ${linkName(from)}` : `linked ${linkName(to)}`;
    case "link_removed": return `unlinked ${linkName(from ?? to)}`;
    case "link_state": return `${linkName(to ?? from)} changed from ${linkState(from)} to ${linkState(to)}`;
    default: return `changed ${field.replaceAll("_", " ")}`;
  }
}

// "Ada changed status from Todo to In progress" (for screen readers and tests).
export function historyLine(item: Pick<TaskHistoryItem, "field" | "from" | "to" | "actor">): string {
  return `${item.actor.label} ${historySentence(item)}`;
}
