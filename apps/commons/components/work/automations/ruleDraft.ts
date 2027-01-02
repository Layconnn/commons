import {
  PR_TRIGGERS,
  TRIGGER_ACTIONS,
  TRIGGER_CONDITIONS,
  ruleDefinitionSchema,
  triggerSubject,
  type RuleAction,
  type RuleActionType,
  type RuleCondition,
  type RuleConditionType,
  type RuleDefinition,
  type RuleTrigger,
} from "@repo/validators/automation";

// The rule builder's draft (work FRD, F15.2, FR-62): a rule being edited,
// whose choices may still be empty (no member picked yet). Pure helpers:
// defaults for each condition and action, keeping a draft fitting its
// trigger, and turning validation into inline messages keyed by row.

export type RuleDraft = {
  name: string;
  trigger: RuleTrigger;
  conditions: RuleCondition[];
  actions: RuleAction[];
};

export const TRIGGER_GROUPS: { label: string; triggers: RuleTrigger[] }[] = [
  { label: "Tasks", triggers: ["TASK_CREATED", "TASK_STATUS_CHANGED", "TASK_ASSIGNED", "TASK_OVERDUE"] },
  { label: "Pull requests", triggers: [...PR_TRIGGERS] },
  { label: "Decisions", triggers: ["DECISION_FINALIZED", "DECISION_DELIVERED", "DECISION_SUPERSEDED"] },
  { label: "Cycles", triggers: ["CYCLE_ENDED"] },
];

// Every trigger is in exactly one group (tested).
export const GROUPED_TRIGGERS = TRIGGER_GROUPS.flatMap((group) => group.triggers);

export const CONDITION_LABELS: Record<Exclude<RuleConditionType, "statusChange">, string> = {
  project: "Project",
  priority: "Priority",
  assignee: "Assignee",
  status: "Status",
  hasDecision: "Decision",
  decisionType: "Decision type",
  prCloses: "Pull request closes the task",
  repository: "Repository",
  createdBy: "Created by",
};

export const ACTION_LABELS: Record<RuleActionType, string> = {
  setStatus: "Set status",
  setPriority: "Set priority",
  assign: "Assign to",
  moveToProject: "Move to project",
  addToCycle: "Add to cycle",
  createFollowUpTasks: "Create tasks from follow-ups",
  notify: "Notify",
  postInChannel: "Post in a channel",
  comment: "Add a comment",
};

export type BuilderOptions = {
  members: { id: string; label: string }[];
  projects: { id: string; label: string }[];
  channels: { id: string; label: string }[];
};

// The conditions a trigger offers as rows ("from and to" sit with the trigger).
export function conditionTypesFor(trigger: RuleTrigger): Exclude<RuleConditionType, "statusChange">[] {
  return TRIGGER_CONDITIONS[trigger].filter((type): type is Exclude<RuleConditionType, "statusChange"> => type !== "statusChange");
}

export function actionTypesFor(trigger: RuleTrigger): RuleActionType[] {
  return [...TRIGGER_ACTIONS[trigger]];
}

export function defaultCondition(type: Exclude<RuleConditionType, "statusChange">, options: BuilderOptions): RuleCondition {
  switch (type) {
    case "project": return options.projects[0] ? { type, op: "is", projectId: options.projects[0].id } : { type, op: "isEmpty" };
    case "priority": return { type, op: "is", value: "HIGH" };
    case "assignee": return { type, op: "isEmpty" };
    case "status": return { type, op: "is", value: "TODO" };
    case "hasDecision": return { type, value: true };
    case "decisionType": return { type, value: "GENERAL" };
    case "prCloses": return { type };
    case "repository": return { type, repo: "" };
    case "createdBy": return { type, value: "person" };
  }
}

export function defaultAction(type: RuleActionType, trigger: RuleTrigger, options: BuilderOptions): RuleAction {
  const subject = triggerSubject(trigger);
  switch (type) {
    case "setStatus": return { type, value: "DONE" };
    case "setPriority": return { type, value: "HIGH" };
    case "assign": return { type, to: (PR_TRIGGERS as readonly string[]).includes(trigger) ? { kind: "prAuthor" } : { kind: "decisionOwner" } };
    case "moveToProject": return { type, projectId: options.projects[0]?.id ?? null };
    case "addToCycle": return { type, which: "current" };
    case "createFollowUpTasks": return { type };
    case "notify": {
      const who = subject === "task" ? { kind: "assignee" as const } : subject === "decision" ? { kind: "decisionOwner" as const } : { kind: "member" as const, userId: options.members[0]?.id ?? "" };
      return { type, who, message: "" };
    }
    case "postInChannel": return { type, conversationId: options.channels[0]?.id ?? "", message: "" };
    case "comment": return { type, body: "" };
  }
}

export function emptyDraft(options: BuilderOptions): RuleDraft {
  return { name: "", trigger: "TASK_CREATED", conditions: [], actions: [defaultAction("setPriority", "TASK_CREATED", options)] };
}

// A new trigger keeps what still fits: other conditions and actions are
// dropped (and a rule always keeps one action).
export function withTrigger(draft: RuleDraft, trigger: RuleTrigger, options: BuilderOptions): { draft: RuleDraft; dropped: number } {
  const conditions = draft.conditions.filter((condition) => TRIGGER_CONDITIONS[trigger].includes(condition.type));
  const isPr = (PR_TRIGGERS as readonly string[]).includes(trigger);
  const subject = triggerSubject(trigger);
  const actions = draft.actions.filter((action) => {
    if (!TRIGGER_ACTIONS[trigger].includes(action.type)) return false;
    if (action.type === "assign" && action.to.kind === "prAuthor" && !isPr) return false;
    if (action.type === "notify" && subject !== "task" && (action.who.kind === "assignee" || action.who.kind === "projectLead")) return false;
    if (action.type === "notify" && subject === "cycle" && action.who.kind === "decisionOwner") return false;
    return true;
  });
  const dropped = draft.conditions.length - conditions.length + draft.actions.length - actions.length;
  if (!actions.length) actions.push(defaultAction(TRIGGER_ACTIONS[trigger][0]!, trigger, options));
  return { draft: { ...draft, trigger, conditions, actions }, dropped };
}

export type DraftErrors = Partial<Record<string, string>>;

// Empty choices get plain messages before the schema's own checks.
function emptyChoices(draft: RuleDraft): DraftErrors {
  const errors: DraftErrors = {};
  draft.conditions.forEach((condition, index) => {
    if (condition.type === "repository" && !condition.repo.trim()) errors[`conditions.${index}`] = "Name the repository as owner/name.";
    if (condition.type === "project" && condition.op !== "isEmpty" && !condition.projectId) errors[`conditions.${index}`] = "Choose a project.";
    if (condition.type === "assignee" && condition.op === "is" && !condition.userId) errors[`conditions.${index}`] = "Choose a member.";
  });
  draft.actions.forEach((action, index) => {
    const key = `actions.${index}`;
    if (action.type === "assign" && action.to.kind === "member" && !action.to.userId) errors[key] = "Choose a member.";
    if (action.type === "notify" && action.who.kind === "member" && !action.who.userId) errors[key] = "Choose a member.";
    if (action.type === "notify" && !action.message.trim()) errors[key] = "Write a message.";
    if (action.type === "postInChannel" && !action.conversationId) errors[key] = "Choose a channel.";
    if (action.type === "postInChannel" && action.conversationId && !action.message.trim()) errors[key] = "Write a message.";
    if (action.type === "comment" && !action.body.trim()) errors[key] = "Write the comment.";
  });
  return errors;
}

// The rule to save, or the messages to show: "name", "trigger",
// "conditions.<n>", "actions.<n>", "actions" or "conditions".
export function validateDraft(draft: RuleDraft): { ok: true; rule: RuleDefinition } | { ok: false; errors: DraftErrors } {
  const errors = emptyChoices(draft);
  if (!draft.name.trim()) errors.name = "Name the rule.";
  const parsed = ruleDefinitionSchema.safeParse(draft);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const [first, index] = issue.path;
      const key = (first === "conditions" || first === "actions") && typeof index === "number" ? `${first}.${index}` : String(first ?? "rule");
      errors[key] ??= issue.message;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, rule: parsed.data! };
}

// The draft of an existing rule or a template.
export function draftOf(rule: Pick<RuleDefinition, "name" | "trigger" | "conditions" | "actions">): RuleDraft {
  return { name: rule.name, trigger: rule.trigger, conditions: [...rule.conditions], actions: [...rule.actions] };
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length || from === to) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}
