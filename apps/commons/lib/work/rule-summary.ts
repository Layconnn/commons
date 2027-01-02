import { DECISION_TYPE_LABELS } from "@repo/validators/decision-templates";
import type { RuleAction, RuleCondition, RuleDefinition } from "@repo/validators/automation";

import { PRIORITY_LABELS, STATUS_LABELS, TRIGGER_LABELS } from "./labels";

// The plain-language sentence of a rule (work FRD, FR-62; F15.2): "When a
// pull request is merged, if it closes the task, then set status to Done."
// Names come from the caller (members, projects, channels); an id it does
// not know reads as "a member", "a project" or "a channel".

export type RuleNames = {
  members?: ReadonlyMap<string, string>;
  projects?: ReadonlyMap<string, string>;
  channels?: ReadonlyMap<string, string>;
};

const named = (map: ReadonlyMap<string, string> | undefined, id: string | undefined, fallback: string) => (id && map?.get(id)) || fallback;

// "a, b and c"
function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

function triggerPhrase(rule: Pick<RuleDefinition, "trigger" | "conditions">): string {
  if (rule.trigger !== "TASK_STATUS_CHANGED") return TRIGGER_LABELS[rule.trigger];
  const change = rule.conditions.find((condition) => condition.type === "statusChange");
  if (!change || (!change.from && !change.to)) return TRIGGER_LABELS.TASK_STATUS_CHANGED;
  const from = change.from ? ` from ${STATUS_LABELS[change.from]}` : "";
  const to = change.to ? ` to ${STATUS_LABELS[change.to]}` : "";
  return `a task's status changes${from}${to}`;
}

export function conditionPhrase(condition: RuleCondition, names: RuleNames = {}): string | null {
  switch (condition.type) {
    case "project":
      if (condition.op === "isEmpty") return "it has no project";
      return `the project ${condition.op === "is" ? "is" : "isn't"} ${named(names.projects, condition.projectId, "a project")}`;
    case "priority": return `priority ${condition.op === "is" ? "is" : "isn't"} ${PRIORITY_LABELS[condition.value]}`;
    case "assignee":
      return condition.op === "isEmpty" ? "it's unassigned" : `it's assigned to ${named(names.members, condition.userId, "a member")}`;
    case "status": return `status ${condition.op === "is" ? "is" : "isn't"} ${STATUS_LABELS[condition.value]}`;
    case "hasDecision": return condition.value ? "it serves a decision" : "it serves no decision";
    case "decisionType": return `the decision is ${DECISION_TYPE_LABELS[condition.value]}`;
    case "prCloses": return "it closes the task";
    case "repository": return `the repository is ${condition.repo}`;
    case "createdBy": return condition.value === "rule" ? "a rule created it" : "a person created it";
    // Part of the trigger phrase.
    case "statusChange": return null;
  }
}

export function actionPhrase(action: RuleAction, names: RuleNames = {}): string {
  switch (action.type) {
    case "setStatus": return `set status to ${STATUS_LABELS[action.value]}`;
    case "setPriority": return `set priority to ${PRIORITY_LABELS[action.value]}`;
    case "assign":
      switch (action.to.kind) {
        case "member": return `assign it to ${named(names.members, action.to.userId, "a member")}`;
        case "decisionOwner": return "assign it to the decision's owner";
        case "prAuthor": return "assign it to the pull request's author";
        case "nobody": return "unassign it";
      }
      break;
    case "moveToProject": return action.projectId ? `move it to ${named(names.projects, action.projectId, "a project")}` : "take it out of its project";
    case "addToCycle": return `add it to the ${action.which} cycle`;
    case "createFollowUpTasks": return "create tasks from its follow-ups";
    case "notify":
      switch (action.who.kind) {
        case "assignee": return "notify the assignee";
        case "decisionOwner": return "notify the decision's owner";
        case "projectLead": return "notify the project lead";
        case "member": return `notify ${named(names.members, action.who.userId, "a member")}`;
      }
      break;
    case "postInChannel": {
      const channel = named(names.channels, action.conversationId, "");
      return channel ? `post in #${channel.replace(/^#/, "")}` : "post in a channel";
    }
    case "comment": return "add a comment";
  }
  return "do something";
}

export function summarizeRule(rule: Pick<RuleDefinition, "trigger" | "conditions" | "actions">, names: RuleNames = {}): string {
  const conditions = rule.conditions.map((condition) => conditionPhrase(condition, names)).filter((phrase): phrase is string => Boolean(phrase));
  const actions = rule.actions.map((action) => actionPhrase(action, names));
  const when = `When ${triggerPhrase(rule)}`;
  const condition = conditions.length ? `, if ${joinWords(conditions)}` : "";
  const then = actions.length ? `, then ${joinWords(actions)}` : "";
  return `${when}${condition}${then}.`;
}
