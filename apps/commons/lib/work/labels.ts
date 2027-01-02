import type { GitHubLinkStateValue } from "@repo/validators/github";
import type { ProjectStatusValue } from "@repo/validators/project";
import type { RuleTrigger } from "@repo/validators/automation";
import type { DeliveryChip, TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";

// Words for the work features (work FRD, "States and copy"). Status and
// priority are never shown by colour or icon alone (NFR-5): every icon name
// here travels with its label.

export const STATUS_LABELS: Record<TaskStatusValue, string> = {
  BACKLOG: "Backlog",
  TODO: "Todo",
  IN_PROGRESS: "In progress",
  IN_REVIEW: "In review",
  DONE: "Done",
  CANCELED: "Canceled",
};

// lucide-react icon names, paired with the label wherever they show.
export const STATUS_ICONS: Record<TaskStatusValue, string> = {
  BACKLOG: "circle-dashed",
  TODO: "circle",
  IN_PROGRESS: "circle-dot",
  IN_REVIEW: "circle-ellipsis",
  DONE: "circle-check",
  CANCELED: "circle-x",
};

export const PRIORITY_LABELS: Record<TaskPriorityValue, string> = {
  NONE: "No priority",
  URGENT: "Urgent",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

export const PRIORITY_ICONS: Record<TaskPriorityValue, string> = {
  NONE: "minus",
  URGENT: "siren",
  HIGH: "signal-high",
  MEDIUM: "signal-medium",
  LOW: "signal-low",
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatusValue, string> = {
  PLANNED: "Planned",
  ACTIVE: "Active",
  PAUSED: "Paused",
  COMPLETED: "Completed",
  CANCELED: "Canceled",
};

// Pull request, issue and commit states (F13.3). "In review" is an open pull
// request with a review requested.
export const LINK_STATE_LABELS: Record<GitHubLinkStateValue, string> = {
  OPEN: "Open",
  DRAFT: "Draft",
  MERGED: "Merged",
  CLOSED: "Closed",
  UNKNOWN: "Unknown",
};

export function linkStateLabel(state: GitHubLinkStateValue, reviewRequested = false): string {
  return state === "OPEN" && reviewRequested ? "In review" : LINK_STATE_LABELS[state];
}

export const TRIGGER_LABELS: Record<RuleTrigger, string> = {
  TASK_CREATED: "a task is created",
  TASK_STATUS_CHANGED: "a task's status changes",
  TASK_ASSIGNED: "a task is assigned",
  TASK_OVERDUE: "a task becomes overdue",
  DECISION_FINALIZED: "a decision is decided",
  DECISION_DELIVERED: "a decision is delivered",
  DECISION_SUPERSEDED: "a decision is replaced",
  PR_OPENED: "a pull request opens",
  PR_READY: "a pull request is ready for review",
  PR_MERGED: "a pull request is merged",
  PR_CLOSED: "a pull request is closed without merging",
  CYCLE_ENDED: "a cycle ends",
};

// Who made a change (FRD, "Actors"; FR-70).
export const ACTOR_GITHUB = "GitHub";
export const ACTOR_SYSTEM = "Commons";
export function ruleActorLabel(ruleName: string): string {
  return `Commons automation · ${ruleName}`;
}

// The delivery chip (FR-22): "No tasks", "2/5 tasks" or "Delivered".
export function deliveryChipLabel(chip: Pick<DeliveryChip, "total" | "done" | "delivered">): string {
  if (chip.delivered) return "Delivered";
  if (!chip.total) return "No tasks";
  return `${chip.done}/${chip.total} tasks`;
}

export const CHIP_COPY = {
  replaced: "Decision replaced",
  noDecision: "No decision",
  actionItem: "Action item",
  carriedOver: "Carried over",
} as const;

export const EMPTY_COPY = {
  tasks: "No tasks yet. Press C to create one, or turn a decision's follow-ups into tasks.",
  myTasks: "Nothing assigned to you. Enjoy it.",
  delivery: "No tasks serve this decision yet.",
  projects: "No projects yet. A project groups tasks toward one or more decisions.",
  cyclesOff: "Cycles are off. A manager can turn them on in workspace settings.",
  reportNotEnough: "Not enough data yet. Check back after a few days of the cycle.",
  automations: "No rules yet. Start from a template.",
  ruleLog: "This rule hasn't run yet.",
  whyNoMatch: "Commons has no record of this yet. Put a task key like COM-42 in the pull request title or branch, or add the link to a task.",
  githubNotSetUp: "GitHub isn't set up on this server yet. You can still paste GitHub links into tasks and decisions.",
  noDecision: "This task doesn't say which decision it serves. Choose one.",
} as const;

export const ERROR_COPY = {
  prefixTaken: (prefix: string) => `Another workspace connected to this GitHub account uses ${prefix}. Choose another prefix.`,
  connectionFailed: "We couldn't confirm that installation. Try again from Commons.",
  supersededPick: (question: string) => `This decision was replaced by "${question}". Link the new decision instead?`,
  privateSource: (workspace: string) => `This task will be visible to everyone in ${workspace}.`,
  completeProject: (open: number) => `${open} ${open === 1 ? "task is" : "tasks are"} still open. Cancel them, leave them open, or move them to another project?`,
  ruleOff: (reason: string) => `This rule was turned off after 5 failed runs. Last error: ${reason}.`,
  hourlyLimit: "Automations paused for this hour: 300 actions ran. They resume on their own.",
  publishPermission: (repo: string) => `The Commons GitHub App needs Contents and Pull requests write access to ${repo}. Change it in Manage on GitHub.`,
  keyNotFound: (key: string) => `Task ${key} not found. It may have been deleted.`,
  taskDeleted: "This task was deleted.",
} as const;
