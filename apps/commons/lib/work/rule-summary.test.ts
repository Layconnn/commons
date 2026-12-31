import { describe, expect, it } from "vitest";

import { ruleDefinitionSchema, type RuleDefinition } from "@repo/validators/automation";

import { summarizeRule } from "./rule-summary";

// Rule summaries and rule validation (work TDD, test plan; FRD FR-62 to FR-65).

const id = (n: number) => `c${String(n).padStart(24, "0")}`;

describe("rule summaries", () => {
  it("reads as one sentence", () => {
    const rule: RuleDefinition = { name: "Done on merge", trigger: "PR_MERGED", conditions: [{ type: "prCloses" }], actions: [{ type: "setStatus", value: "DONE" }] };
    expect(summarizeRule(rule)).toBe("When a pull request is merged, if it closes the task, then set status to Done.");
  });

  it("names members, projects and channels it knows, and joins lists in words", () => {
    const rule: RuleDefinition = {
      name: "Triage",
      trigger: "TASK_CREATED",
      conditions: [{ type: "project", op: "is", projectId: id(1) }, { type: "assignee", op: "isEmpty" }, { type: "priority", op: "isNot", value: "LOW" }],
      actions: [
        { type: "assign", to: { kind: "member", userId: id(2) } },
        { type: "notify", who: { kind: "decisionOwner" }, message: "New task {task}" },
        { type: "postInChannel", conversationId: id(3), message: "{task} created" },
      ],
    };
    const names = { projects: new Map([[id(1), "Search"]]), members: new Map([[id(2), "Ada"]]), channels: new Map([[id(3), "eng"]]) };
    expect(summarizeRule(rule, names)).toBe(
      "When a task is created, if the project is Search, it's unassigned and priority isn't Low, then assign it to Ada, notify the decision's owner and post in #eng.",
    );
    expect(summarizeRule(rule)).toContain("the project is a project");
  });

  it("folds from and to into the status trigger", () => {
    const rule: RuleDefinition = { name: "Review", trigger: "TASK_STATUS_CHANGED", conditions: [{ type: "statusChange", from: "TODO", to: "IN_REVIEW" }], actions: [{ type: "notify", who: { kind: "assignee" }, message: "Review {task}" }] };
    expect(summarizeRule(rule)).toBe("When a task's status changes from Todo to In review, then notify the assignee.");
  });
});

describe("rule validation", () => {
  it("accepts a rule that fits its trigger", () => {
    const parsed = ruleDefinitionSchema.safeParse({ name: "Follow-ups", trigger: "DECISION_FINALIZED", actions: [{ type: "createFollowUpTasks" }] });
    expect(parsed.success).toBe(true);
  });

  it("refuses conditions and actions the trigger has no subject for", () => {
    const wrongCondition = ruleDefinitionSchema.safeParse({ name: "x", trigger: "CYCLE_ENDED", conditions: [{ type: "prCloses" }], actions: [{ type: "notify", who: { kind: "member", userId: id(1) }, message: "Done" }] });
    expect(wrongCondition.success).toBe(false);
    const prAuthor = ruleDefinitionSchema.safeParse({ name: "x", trigger: "TASK_CREATED", actions: [{ type: "assign", to: { kind: "prAuthor" } }] });
    expect(prAuthor.success).toBe(false);
    const taskAction = ruleDefinitionSchema.safeParse({ name: "x", trigger: "DECISION_DELIVERED", actions: [{ type: "setStatus", value: "DONE" }] });
    expect(taskAction.success).toBe(false);
    const assigneeOfDecision = ruleDefinitionSchema.safeParse({ name: "x", trigger: "DECISION_DELIVERED", actions: [{ type: "notify", who: { kind: "assignee" }, message: "Hi" }] });
    expect(assigneeOfDecision.success).toBe(false);
  });

  it("holds the limits: a name, 1 to 5 actions, at most 5 conditions", () => {
    const action = { type: "setPriority", value: "HIGH" };
    expect(ruleDefinitionSchema.safeParse({ name: " ", trigger: "TASK_CREATED", actions: [action] }).success).toBe(false);
    expect(ruleDefinitionSchema.safeParse({ name: "x", trigger: "TASK_CREATED", actions: [] }).success).toBe(false);
    expect(ruleDefinitionSchema.safeParse({ name: "x", trigger: "TASK_CREATED", actions: Array(6).fill(action) }).success).toBe(false);
    expect(ruleDefinitionSchema.safeParse({ name: "x", trigger: "TASK_CREATED", conditions: Array(6).fill({ type: "hasDecision", value: true }), actions: [action] }).success).toBe(false);
    expect(ruleDefinitionSchema.safeParse({ name: "x", trigger: "TASK_CREATED", conditions: [{ type: "project", op: "is" }], actions: [action] }).success).toBe(false);
  });
});
