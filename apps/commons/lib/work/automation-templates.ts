import type { AutomationTemplate, RuleAction } from "@repo/validators/automation";

// The template gallery (work FRD, F15.4, FR-69): six starting points that
// open in the builder as editable rules, off until saved and turned on.
// Connecting GitHub offers the two pull request templates in one step.
//
// The cycle template posts in a channel: the workspace's general channel
// (or first public channel) when it has one, otherwise it notifies the
// person using the template, who can change it before saving.

export type TemplateContext = {
  // A public, non-archived channel of the workspace, or null.
  channelId: string | null;
  // The member asking for the templates.
  userId: string;
};

export const GITHUB_TEMPLATE_KEYS = ["pr-opened-in-progress", "pr-merged-done"] as const;

export function automationTemplates(context: TemplateContext): AutomationTemplate[] {
  const cycleAction: RuleAction = context.channelId
    ? { type: "postInChannel", conversationId: context.channelId, message: "{cycle} ended. Its report is in Commons under Cycles." }
    : { type: "notify", who: { kind: "member", userId: context.userId }, message: "{cycle} ended. Its report is in Commons under Cycles." };
  return [
    {
      key: "pr-opened-in-progress",
      name: "Move tasks to In progress when a pull request opens",
      description: "A task named in a pull request moves to In progress, unless it is already in review, done or canceled.",
      github: true,
      rule: {
        name: "Pull request opened: In progress",
        trigger: "PR_OPENED",
        conditions: [
          { type: "status", op: "isNot", value: "IN_REVIEW" },
          { type: "status", op: "isNot", value: "DONE" },
          { type: "status", op: "isNot", value: "CANCELED" },
        ],
        actions: [{ type: "setStatus", value: "IN_PROGRESS" }],
      },
    },
    {
      key: "pr-merged-done",
      name: "Mark tasks Done when a closing pull request merges",
      description: "A pull request that says \"Closes COM-42\" marks COM-42 Done when it merges.",
      github: true,
      rule: {
        name: "Closing pull request merged: Done",
        trigger: "PR_MERGED",
        conditions: [{ type: "prCloses" }],
        actions: [{ type: "setStatus", value: "DONE" }],
      },
    },
    {
      key: "decided-follow-ups",
      name: "When a decision is decided, create tasks from its follow-ups",
      description: "Every follow-up line of the decision becomes an unassigned task that serves it. Running twice creates nothing new.",
      github: false,
      rule: {
        name: "Decided: tasks from follow-ups",
        trigger: "DECISION_FINALIZED",
        conditions: [],
        actions: [{ type: "createFollowUpTasks" }],
      },
    },
    {
      key: "delivered-review",
      name: "When a decision is delivered, ask its owner to review the outcome",
      description: "The decision's owner is notified when the last task serving it is done.",
      github: false,
      rule: {
        name: "Delivered: review the outcome",
        trigger: "DECISION_DELIVERED",
        conditions: [],
        actions: [{ type: "notify", who: { kind: "decisionOwner" }, message: "All work for {decision} is done. Record how it turned out when it's time." }],
      },
    },
    {
      key: "assign-decision-owner",
      name: "Assign unassigned tasks to the decision's owner",
      description: "A new task that serves a decision and has no assignee goes to the decision's owner.",
      github: false,
      rule: {
        name: "Unassigned: decision owner",
        trigger: "TASK_CREATED",
        conditions: [{ type: "assignee", op: "isEmpty" }, { type: "hasDecision", value: true }],
        actions: [{ type: "assign", to: { kind: "decisionOwner" } }],
      },
    },
    {
      key: "cycle-report",
      name: "When a cycle ends, post its report in a channel",
      description: context.channelId ? "A line in the channel says the cycle ended, with how much got done." : "Create a public channel to post in, or keep the notification to you.",
      github: false,
      rule: {
        name: "Cycle ended: post the report",
        trigger: "CYCLE_ENDED",
        conditions: [],
        actions: [cycleAction],
      },
    },
  ];
}
