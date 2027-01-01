import { describe, expect, it } from "vitest";

import { RULE_TRIGGERS, ruleDefinitionSchema, type RuleCondition } from "@repo/validators/automation";

import { automationTemplates, GITHUB_TEMPLATE_KEYS } from "../../lib/work/automation-templates";
import { isOverdue, zonedDay } from "../../lib/work/overdue";
import { decisionLabel, fillRuleMessage, placeholdersFor } from "../../lib/work/rule-message";
import { conditionMatches, firstUnmet, matches, statusChangeMatches, unmetReason, type ConditionState } from "./conditions";

// Condition matching, placeholders, templates and the overdue day (work TDD,
// test plan; FRD FR-63 to FR-65, FR-69).

const id = (n: number) => `c${String(n).padStart(24, "0")}`;

const task = (overrides: Partial<NonNullable<ConditionState["task"]>> = {}): NonNullable<ConditionState["task"]> => ({
  projectId: id(1), priority: "HIGH", assigneeId: id(2), status: "TODO", decisionId: id(3), createdByRuleId: null, ...overrides,
});

describe("conditions (FR-64)", () => {
  it("compares the task's project, priority, assignee and status", () => {
    const state: ConditionState = { task: task() };
    expect(conditionMatches({ type: "project", op: "is", projectId: id(1) }, state)).toBe(true);
    expect(conditionMatches({ type: "project", op: "isNot", projectId: id(1) }, state)).toBe(false);
    expect(conditionMatches({ type: "project", op: "isEmpty" }, state)).toBe(false);
    expect(conditionMatches({ type: "project", op: "isEmpty" }, { task: task({ projectId: null }) })).toBe(true);
    expect(conditionMatches({ type: "priority", op: "is", value: "HIGH" }, state)).toBe(true);
    expect(conditionMatches({ type: "priority", op: "isNot", value: "HIGH" }, state)).toBe(false);
    expect(conditionMatches({ type: "assignee", op: "is", userId: id(2) }, state)).toBe(true);
    expect(conditionMatches({ type: "assignee", op: "isEmpty" }, state)).toBe(false);
    expect(conditionMatches({ type: "assignee", op: "isEmpty" }, { task: task({ assigneeId: null }) })).toBe(true);
    expect(conditionMatches({ type: "status", op: "isNot", value: "DONE" }, state)).toBe(true);
    expect(conditionMatches({ type: "status", op: "is", value: "DONE" }, state)).toBe(false);
  });

  it("knows whether a task serves a decision, of which type, and who created it", () => {
    expect(conditionMatches({ type: "hasDecision", value: true }, { task: task() })).toBe(true);
    expect(conditionMatches({ type: "hasDecision", value: false }, { task: task({ decisionId: null }) })).toBe(true);
    expect(conditionMatches({ type: "decisionType", value: "ADR" }, { task: task(), decision: { type: "ADR" } })).toBe(true);
    expect(conditionMatches({ type: "decisionType", value: "ADR" }, { task: task({ decisionId: null }), decision: null })).toBe(false);
    expect(conditionMatches({ type: "createdBy", value: "person" }, { task: task() })).toBe(true);
    expect(conditionMatches({ type: "createdBy", value: "rule" }, { task: task({ createdByRuleId: id(9) }) })).toBe(true);
  });

  it("reads pull request facts from the event: closing and the repository, in any case", () => {
    const state: ConditionState = { task: task(), event: { closing: true, repo: "Acme/API" } };
    expect(conditionMatches({ type: "prCloses" }, state)).toBe(true);
    expect(conditionMatches({ type: "prCloses" }, { task: task(), event: { closing: false } })).toBe(false);
    expect(conditionMatches({ type: "repository", repo: "acme/api" }, state)).toBe(true);
    expect(conditionMatches({ type: "repository", repo: "acme/web" }, state)).toBe(false);
    expect(conditionMatches({ type: "repository", repo: "acme/api" }, { task: task(), event: {} })).toBe(false);
  });

  it("never matches a task condition without a task (decision and cycle triggers)", () => {
    for (const condition of [
      { type: "project", op: "isEmpty" }, { type: "priority", op: "is", value: "NONE" }, { type: "assignee", op: "isEmpty" },
      { type: "status", op: "isNot", value: "DONE" }, { type: "hasDecision", value: false }, { type: "createdBy", value: "person" },
    ] as RuleCondition[]) {
      expect(conditionMatches(condition, { decision: { type: "GENERAL" } })).toBe(false);
    }
    expect(conditionMatches({ type: "decisionType", value: "GENERAL" }, { decision: { type: "GENERAL" } })).toBe(true);
  });

  it("treats a missing from or to as any status", () => {
    expect(statusChangeMatches({ type: "statusChange", from: null, to: "DONE" }, { from: "TODO", to: "DONE" })).toBe(true);
    expect(statusChangeMatches({ type: "statusChange", from: "IN_REVIEW", to: "DONE" }, { from: "TODO", to: "DONE" })).toBe(false);
    expect(statusChangeMatches({ type: "statusChange", from: null, to: null }, { from: "TODO", to: "DONE" })).toBe(true);
  });

  it("requires every condition and names the first one that failed", () => {
    const conditions: RuleCondition[] = [{ type: "status", op: "is", value: "TODO" }, { type: "priority", op: "is", value: "URGENT" }];
    expect(matches(conditions, { task: task() })).toBe(false);
    expect(firstUnmet(conditions, { task: task() })).toEqual(conditions[1]);
    expect(unmetReason(conditions[1]!)).toBe("Condition not met: priority is Urgent.");
    expect(matches([], { task: task() })).toBe(true);
  });
});

describe("message placeholders (FR-65)", () => {
  it("fills {task}, {decision}, {pr} and {cycle}, leaving nothing for missing values", () => {
    const values = { task: "COM-42 Add search index", decision: decisionLabel({ number: 7, question: "Use Postgres for search?" }), pr: "acme/api#118" };
    expect(fillRuleMessage("Review {task} for {decision} ({pr})", values)).toBe("Review COM-42 Add search index for Decision 7: Use Postgres for search? (acme/api#118)");
    expect(fillRuleMessage("{cycle} ended.", { cycle: "Cycle 6" })).toBe("Cycle 6 ended.");
    expect(fillRuleMessage("Done: {task} {unknown} {pr}.", { task: "COM-1 X" })).toBe("Done: COM-1 X {unknown}.");
    expect(fillRuleMessage("{task}".repeat(5), { task: "x".repeat(200) }).length).toBeLessThanOrEqual(400);
  });

  it("offers the placeholders each trigger has values for", () => {
    expect(placeholdersFor("PR_MERGED")).toEqual(["task", "decision", "pr"]);
    expect(placeholdersFor("TASK_CREATED")).toEqual(["task", "decision"]);
    expect(placeholdersFor("DECISION_DELIVERED")).toEqual(["decision"]);
    expect(placeholdersFor("CYCLE_ENDED")).toEqual(["cycle"]);
  });
});

describe("templates (FR-69, F15.4)", () => {
  it("gives six valid rules, two of them for GitHub", () => {
    for (const channelId of [id(5), null]) {
      const templates = automationTemplates({ channelId, userId: id(6) });
      expect(templates).toHaveLength(6);
      for (const template of templates) expect(ruleDefinitionSchema.safeParse(template.rule).success, template.key).toBe(true);
      expect(templates.filter((template) => template.github).map((template) => template.key)).toEqual([...GITHUB_TEMPLATE_KEYS]);
      for (const template of templates) expect(RULE_TRIGGERS).toContain(template.rule.trigger);
    }
    const noChannel = automationTemplates({ channelId: null, userId: id(6) }).find((template) => template.key === "cycle-report")!;
    expect(noChannel.rule.actions[0]).toMatchObject({ type: "notify", who: { kind: "member", userId: id(6) } });
  });
});

describe("overdue (FR-63)", () => {
  const due = new Date("2027-01-04T00:00:00.000Z");
  it("is overdue from the day after the due day, in the assignee's zone", () => {
    // 23:30 UTC on the 4th is already the 5th in Lagos (UTC+1), still the 4th in New York.
    const now = new Date("2027-01-04T23:30:00.000Z");
    expect(zonedDay(now, "Africa/Lagos")).toBe("2027-01-05");
    expect(isOverdue(due, now, "Africa/Lagos")).toBe(true);
    expect(isOverdue(due, now, "America/New_York")).toBe(false);
    expect(isOverdue(due, now, null)).toBe(false);
    expect(isOverdue(due, new Date("2027-01-05T00:00:01.000Z"), null)).toBe(true);
  });

  it("falls back to UTC for an unknown zone", () => {
    expect(zonedDay(new Date("2027-01-05T10:00:00.000Z"), "Not/AZone")).toBe("2027-01-05");
  });
});
