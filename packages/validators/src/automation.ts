import { z } from "zod";

import { DECISION_TYPES } from "./decision";
import { TASK_COMMENT_MAX, TASK_PRIORITIES, TASK_STATUSES } from "./task";

const id = z.string().cuid();

// Automations (work FRD, FR-61 to FR-70): data-only rules of one trigger, up
// to 5 conditions (all must match) and 1 to 5 actions (in order). Validated
// here on save and again on every run (server/automation/engine.ts).

export const RULES_MAX = 25;
export const RULE_CONDITIONS_MAX = 5;
export const RULE_ACTIONS_MAX = 5;
export const RULE_NAME_MAX = 80;
export const RULE_MESSAGE_MAX = 200;
export const RULE_RUNS_SHOWN = 100;

// Every work event kind except LINKS_CHANGED, which is internal (FR-63).
export const RULE_TRIGGERS = [
  "TASK_CREATED", "TASK_STATUS_CHANGED", "TASK_ASSIGNED", "TASK_OVERDUE",
  "DECISION_FINALIZED", "DECISION_DELIVERED", "DECISION_SUPERSEDED",
  "PR_OPENED", "PR_READY", "PR_MERGED", "PR_CLOSED",
  "CYCLE_ENDED",
] as const;
export type RuleTrigger = (typeof RULE_TRIGGERS)[number];

export const TASK_TRIGGERS = ["TASK_CREATED", "TASK_STATUS_CHANGED", "TASK_ASSIGNED", "TASK_OVERDUE"] as const satisfies readonly RuleTrigger[];
export const PR_TRIGGERS = ["PR_OPENED", "PR_READY", "PR_MERGED", "PR_CLOSED"] as const satisfies readonly RuleTrigger[];
export const DECISION_TRIGGERS = ["DECISION_FINALIZED", "DECISION_DELIVERED", "DECISION_SUPERSEDED"] as const satisfies readonly RuleTrigger[];

// What a run's subjects are (FR-63): tasks (a pull request trigger runs once
// per linked task), the decision, or the cycle.
export function triggerSubject(trigger: RuleTrigger): "task" | "decision" | "cycle" {
  if ((DECISION_TRIGGERS as readonly string[]).includes(trigger)) return "decision";
  if (trigger === "CYCLE_ENDED") return "cycle";
  return "task";
}

const status = z.enum(TASK_STATUSES);
const priority = z.enum(TASK_PRIORITIES);
// Placeholders {task}, {decision} and {pr} are filled in when the rule runs.
const message = z.string().trim().min(1, "Write a message.").max(RULE_MESSAGE_MAX, `Keep the message under ${RULE_MESSAGE_MAX} characters.`);

// Conditions (FR-64).
export const ruleConditionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("project"), op: z.enum(["is", "isNot", "isEmpty"]), projectId: id.optional() }),
  z.object({ type: z.literal("priority"), op: z.enum(["is", "isNot"]), value: priority }),
  z.object({ type: z.literal("assignee"), op: z.enum(["is", "isEmpty"]), userId: id.optional() }),
  z.object({ type: z.literal("status"), op: z.enum(["is", "isNot"]), value: status }),
  z.object({ type: z.literal("hasDecision"), value: z.boolean() }),
  z.object({ type: z.literal("decisionType"), value: z.enum(DECISION_TYPES) }),
  z.object({ type: z.literal("prCloses") }),
  // owner/name, lower-cased when stored.
  z.object({ type: z.literal("repository"), repo: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}$/, "Use owner/name.") }),
  z.object({ type: z.literal("createdBy"), value: z.enum(["rule", "person"]) }),
  // The optional from and to of "task status changed" (FR-63).
  z.object({ type: z.literal("statusChange"), from: status.nullable().default(null), to: status.nullable().default(null) }),
]).superRefine((condition, ctx) => {
  if (condition.type === "project" && condition.op !== "isEmpty" && !condition.projectId) ctx.addIssue({ code: "custom", path: ["projectId"], message: "Choose a project." });
  if (condition.type === "assignee" && condition.op === "is" && !condition.userId) ctx.addIssue({ code: "custom", path: ["userId"], message: "Choose a member." });
});
export type RuleCondition = z.infer<typeof ruleConditionSchema>;
export type RuleConditionType = RuleCondition["type"];

// Assign to (FR-65).
export const ruleAssigneeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("member"), userId: id }),
  z.object({ kind: z.literal("decisionOwner") }),
  z.object({ kind: z.literal("prAuthor") }),
  z.object({ kind: z.literal("nobody") }),
]);

// Notify (FR-65).
export const ruleRecipientSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("assignee") }),
  z.object({ kind: z.literal("decisionOwner") }),
  z.object({ kind: z.literal("projectLead") }),
  z.object({ kind: z.literal("member"), userId: id }),
]);

// Actions (FR-65).
export const ruleActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setStatus"), value: status }),
  z.object({ type: z.literal("setPriority"), value: priority }),
  z.object({ type: z.literal("assign"), to: ruleAssigneeSchema }),
  z.object({ type: z.literal("moveToProject"), projectId: id.nullable() }),
  z.object({ type: z.literal("addToCycle"), which: z.enum(["current", "next"]) }),
  z.object({ type: z.literal("createFollowUpTasks") }),
  z.object({ type: z.literal("notify"), who: ruleRecipientSchema, message }),
  z.object({ type: z.literal("postInChannel"), conversationId: id, message }),
  z.object({ type: z.literal("comment"), body: z.string().trim().min(1, "Write the comment.").max(TASK_COMMENT_MAX) }),
]);
export type RuleAction = z.infer<typeof ruleActionSchema>;
export type RuleActionType = RuleAction["type"];
export type RuleAssignee = z.infer<typeof ruleAssigneeSchema>;
export type RuleRecipient = z.infer<typeof ruleRecipientSchema>;

const TASK_CONDITIONS: readonly RuleConditionType[] = ["project", "priority", "assignee", "status", "hasDecision", "decisionType", "createdBy"];
const TASK_ACTIONS: readonly RuleActionType[] = ["setStatus", "setPriority", "assign", "moveToProject", "addToCycle", "notify", "postInChannel", "comment"];

// Which conditions apply to which trigger (FR-64: others cannot be chosen).
export const TRIGGER_CONDITIONS: Record<RuleTrigger, readonly RuleConditionType[]> = {
  TASK_CREATED: TASK_CONDITIONS,
  TASK_STATUS_CHANGED: [...TASK_CONDITIONS, "statusChange"],
  TASK_ASSIGNED: TASK_CONDITIONS,
  TASK_OVERDUE: TASK_CONDITIONS,
  PR_OPENED: [...TASK_CONDITIONS, "prCloses", "repository"],
  PR_READY: [...TASK_CONDITIONS, "prCloses", "repository"],
  PR_MERGED: [...TASK_CONDITIONS, "prCloses", "repository"],
  PR_CLOSED: [...TASK_CONDITIONS, "prCloses", "repository"],
  DECISION_FINALIZED: ["decisionType"],
  DECISION_DELIVERED: ["decisionType"],
  DECISION_SUPERSEDED: ["decisionType"],
  CYCLE_ENDED: [],
};

// Which actions apply to which trigger: task actions need a task; follow-ups
// need a decision; notifying and posting work everywhere.
export const TRIGGER_ACTIONS: Record<RuleTrigger, readonly RuleActionType[]> = {
  TASK_CREATED: TASK_ACTIONS,
  TASK_STATUS_CHANGED: TASK_ACTIONS,
  TASK_ASSIGNED: TASK_ACTIONS,
  TASK_OVERDUE: TASK_ACTIONS,
  PR_OPENED: TASK_ACTIONS,
  PR_READY: TASK_ACTIONS,
  PR_MERGED: TASK_ACTIONS,
  PR_CLOSED: TASK_ACTIONS,
  DECISION_FINALIZED: ["createFollowUpTasks", "notify", "postInChannel"],
  DECISION_DELIVERED: ["createFollowUpTasks", "notify", "postInChannel"],
  DECISION_SUPERSEDED: ["notify", "postInChannel"],
  CYCLE_ENDED: ["notify", "postInChannel"],
};

const ruleName = z.string().trim().min(1, "Name the rule.").max(RULE_NAME_MAX, `Keep the name under ${RULE_NAME_MAX} characters.`);

// A whole rule (FR-62): the conditions and actions must fit the trigger.
export const ruleDefinitionSchema = z.object({
  name: ruleName,
  trigger: z.enum(RULE_TRIGGERS),
  conditions: z.array(ruleConditionSchema).max(RULE_CONDITIONS_MAX, `Up to ${RULE_CONDITIONS_MAX} conditions.`).default([]),
  actions: z.array(ruleActionSchema).min(1, "Add an action.").max(RULE_ACTIONS_MAX, `Up to ${RULE_ACTIONS_MAX} actions.`),
}).superRefine((rule, ctx) => {
  const conditions = TRIGGER_CONDITIONS[rule.trigger];
  rule.conditions.forEach((condition, index) => {
    if (!conditions.includes(condition.type)) ctx.addIssue({ code: "custom", path: ["conditions", index, "type"], message: "This condition doesn't apply to the trigger." });
  });
  if (rule.conditions.filter((condition) => condition.type === "statusChange").length > 1) ctx.addIssue({ code: "custom", path: ["conditions"], message: "Choose from and to once." });
  const actions = TRIGGER_ACTIONS[rule.trigger];
  const isPr = (PR_TRIGGERS as readonly string[]).includes(rule.trigger);
  const subject = triggerSubject(rule.trigger);
  rule.actions.forEach((action, index) => {
    if (!actions.includes(action.type)) ctx.addIssue({ code: "custom", path: ["actions", index, "type"], message: "This action doesn't apply to the trigger." });
    if (action.type === "assign" && action.to.kind === "prAuthor" && !isPr) ctx.addIssue({ code: "custom", path: ["actions", index, "to"], message: "Only pull request triggers have an author." });
    if (action.type === "notify" && subject !== "task" && (action.who.kind === "assignee" || action.who.kind === "projectLead")) {
      ctx.addIssue({ code: "custom", path: ["actions", index, "who"], message: "This trigger has no task to take a person from." });
    }
    if (action.type === "notify" && subject === "cycle" && action.who.kind === "decisionOwner") {
      ctx.addIssue({ code: "custom", path: ["actions", index, "who"], message: "A cycle has no decision owner." });
    }
  });
});
export type RuleDefinition = z.infer<typeof ruleDefinitionSchema>;

export const listAutomationsInputSchema = z.object({ workspaceId: id });
export const automationRefInputSchema = z.object({ workspaceId: id, automationId: id });
export const createAutomationInputSchema = z.object({ workspaceId: id, rule: ruleDefinitionSchema, enabled: z.boolean().default(false) });
export const updateAutomationInputSchema = z.object({ workspaceId: id, automationId: id, rule: ruleDefinitionSchema });
export const setAutomationEnabledInputSchema = z.object({ workspaceId: id, automationId: id, enabled: z.boolean() });
export const reorderAutomationInputSchema = z.object({
  workspaceId: id,
  automationId: id,
  beforeId: id.nullable().optional(),
  afterId: id.nullable().optional(),
});
export const automationRunsInputSchema = z.object({ workspaceId: id, automationId: id });
export const automationTemplatesInputSchema = z.object({ workspaceId: id });

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type AutomationView = {
  id: string;
  name: string;
  enabled: boolean;
  trigger: RuleTrigger;
  conditions: RuleCondition[];
  actions: RuleAction[];
  // The plain-language sentence (lib/work/rule-summary.ts).
  summary: string;
  position: string;
  createdBy: string;
  failureStreak: number;
  lastRunAt: Date | null;
  lastError: string | null;
  runs30d: number;
  // References that no longer resolve (a member who left, an archived
  // channel, a deleted project), so the builder can flag them (FR-67).
  problems: string[];
  viewer: { canManage: boolean };
};

export type AutomationRunView = {
  id: string;
  trigger: RuleTrigger;
  subjectLabel: string;
  outcome: "DONE" | "SKIPPED" | "FAILED";
  detail: string | null;
  actionCount: number;
  at: Date;
};

export type AutomationTemplate = {
  key: string;
  name: string;
  description: string;
  rule: RuleDefinition;
  // The two pull request templates offered when GitHub connects (FR-69).
  github: boolean;
};

export type CreateAutomationInput = z.infer<typeof createAutomationInputSchema>;
export type UpdateAutomationInput = z.infer<typeof updateAutomationInputSchema>;
