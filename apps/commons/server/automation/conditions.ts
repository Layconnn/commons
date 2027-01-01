import type { RuleCondition } from "@repo/validators/automation";
import type { DecisionType } from "@repo/validators/decision-templates";
import type { TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";

import { conditionPhrase } from "../../lib/work/rule-summary";

// Conditions of a rule (work FRD, FR-64; TDD, Automations): pure, so the
// engine loads the state once and every rule's conditions are checked
// against it. All conditions must match. A condition that needs something
// the subject does not have (a decision type on a task without a decision,
// a repository on an event without one) does not match.

export type ConditionState = {
  // The task of a task or pull request trigger.
  task?: {
    projectId: string | null;
    priority: TaskPriorityValue;
    assigneeId: string | null;
    status: TaskStatusValue;
    decisionId: string | null;
    createdByRuleId: string | null;
  } | null;
  // The task's decision, or the decision of a decision trigger.
  decision?: { type: DecisionType } | null;
  // From the work event's payload: a status change's from and to; a pull
  // request's closing flag and repository (owner/name, lower case).
  event?: { from?: string | null; to?: string | null; closing?: boolean; repo?: string | null };
};

export function conditionMatches(condition: RuleCondition, state: ConditionState): boolean {
  const task = state.task ?? null;
  switch (condition.type) {
    case "project":
      if (!task) return false;
      if (condition.op === "isEmpty") return task.projectId === null;
      return condition.op === "is" ? task.projectId === condition.projectId : task.projectId !== condition.projectId;
    case "priority":
      if (!task) return false;
      return condition.op === "is" ? task.priority === condition.value : task.priority !== condition.value;
    case "assignee":
      if (!task) return false;
      return condition.op === "isEmpty" ? task.assigneeId === null : task.assigneeId === condition.userId;
    case "status":
      if (!task) return false;
      return condition.op === "is" ? task.status === condition.value : task.status !== condition.value;
    case "hasDecision":
      if (!task) return false;
      return condition.value ? task.decisionId !== null : task.decisionId === null;
    case "decisionType":
      return state.decision?.type === condition.value;
    case "prCloses":
      return state.event?.closing === true;
    case "repository":
      return Boolean(state.event?.repo) && state.event!.repo!.toLowerCase() === condition.repo;
    case "createdBy":
      if (!task) return false;
      return condition.value === "rule" ? task.createdByRuleId !== null : task.createdByRuleId === null;
    case "statusChange":
      return statusChangeMatches(condition, state.event);
  }
}

// The optional from and to of "task status changed" (FR-63): null means any.
export function statusChangeMatches(condition: Extract<RuleCondition, { type: "statusChange" }>, event: ConditionState["event"]): boolean {
  if (condition.from && event?.from !== condition.from) return false;
  if (condition.to && event?.to !== condition.to) return false;
  return true;
}

// The first condition that does not match, or null when all do.
export function firstUnmet(conditions: readonly RuleCondition[], state: ConditionState): RuleCondition | null {
  return conditions.find((condition) => !conditionMatches(condition, state)) ?? null;
}

export function matches(conditions: readonly RuleCondition[], state: ConditionState): boolean {
  return firstUnmet(conditions, state) === null;
}

// The run log's reason for a skipped run: "Condition not met: priority is
// High." Names are not resolved here ("a project", "a member").
export function unmetReason(condition: RuleCondition): string {
  const phrase = conditionPhrase(condition) ?? "the status change";
  return `Condition not met: ${phrase}.`;
}
