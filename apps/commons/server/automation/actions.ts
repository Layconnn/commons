import { FOLLOW_UPS_MAX, type TaskPriorityValue, type TaskStatusValue } from "@repo/validators/task";
import type { RuleAction, RuleRecipient } from "@repo/validators/automation";
import type { DecisionType } from "@repo/validators/decision-templates";
import type { Prisma } from "../../app/generated/prisma/client";

import { followUpLines } from "../../lib/work/followups";
import { PRIORITY_LABELS, STATUS_LABELS } from "../../lib/work/labels";
import { decisionLabel, fillRuleMessage, type RuleMessageValues } from "../../lib/work/rule-message";
import { deliveryService } from "../services/delivery.service";
import { messageService } from "../services/message.service";
import { taskCommentService } from "../services/task-comment.service";
import type { WorkActor } from "../work/actor";
import type { WorkEventRecord } from "../work/events";
import { applyTaskChanges, type TaskChanges, type WritableTask } from "../work/task-write";
import { fullMemberWhere } from "../enterprise/membership";

type Tx = Prisma.TransactionClient;
export type RuleActor = Extract<WorkActor, { kind: "rule" }>;

// A rule's actions (work FRD, FR-65 to FR-67; TDD, Automations). Each calls
// the same function members' changes go through, with the rule as the actor
// ("Commons automation · <rule>", depth + 1), in the run's transaction:
// task fields through applyTaskChanges (history, work events, delivery and
// notices), comments through taskCommentService.createAsRule, channel posts
// as H3 system lines. An action that would change nothing is skipped and
// says why ("Already Done"); one that refers to something gone (a member who
// left, an archived channel, a deleted project) fails the run with a reason.

export class RuleActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuleActionError";
  }
}

export type RuleDecision = {
  id: string;
  number: number | null;
  question: string;
  type: DecisionType;
  ownerId: string | null;
  followUp: string | null;
  rationale: string | null;
  alternatives: string | null;
  templateFields: Prisma.JsonValue;
};

export type RuleTask = WritableTask & { createdByRuleId: string | null; key: string };

export type RuleSubject =
  | { kind: "task"; task: RuleTask; decision: RuleDecision | null }
  | { kind: "decision"; decision: RuleDecision }
  | { kind: "cycle"; cycle: { id: string; number: number } };

// A notification the run asks for once it commits (AUTOMATION_NOTIFY).
export type PendingNotify = { recipientUserIds: string[]; message: string; taskId: string | null; decisionId: string | null };

export type RuleRunContext = {
  tx: Tx;
  rule: { id: string; name: string; workspaceId: string };
  actor: RuleActor;
  event: WorkEventRecord;
  subject: RuleSubject;
  notifications: PendingNotify[];
  now: Date;
};

export type ActionResult = { changed: boolean; note: string };

const skip = (note: string): ActionResult => ({ changed: false, note });
const done = (note: string): ActionResult => ({ changed: true, note });

function taskOf(context: RuleRunContext): RuleTask {
  if (context.subject.kind !== "task") throw new RuleActionError("This trigger has no task to change.");
  return context.subject.task;
}

function decisionOf(context: RuleRunContext): RuleDecision | null {
  return context.subject.kind === "cycle" ? null : context.subject.decision;
}

// The values of {task}, {decision}, {pr} and {cycle} for this run.
export function messageValues(subject: RuleSubject, event: Pick<WorkEventRecord, "payload">): RuleMessageValues {
  const repo = typeof event.payload.repo === "string" ? event.payload.repo : null;
  const prNumber = typeof event.payload.prNumber === "number" || typeof event.payload.prNumber === "string" ? event.payload.prNumber : null;
  const decision = subject.kind === "cycle" ? null : subject.decision;
  return {
    task: subject.kind === "task" ? `${subject.task.key} ${subject.task.title}` : null,
    decision: decision ? decisionLabel(decision) : null,
    pr: repo && prNumber !== null ? `${repo}#${prNumber}` : null,
    cycle: subject.kind === "cycle" ? `Cycle ${subject.cycle.number}` : null,
  };
}

async function changeTask(context: RuleRunContext, changes: TaskChanges, doneNote: string, sameNote: string): Promise<ActionResult> {
  const task = taskOf(context);
  const result = await applyTaskChanges(context.tx, task, changes, context.actor, { now: context.now });
  if (!result.changed.length) return skip(sameNote);
  // Later actions of the run see the change.
  if (context.subject.kind === "task") context.subject.task = { ...task, ...result.task };
  return done(doneNote);
}

async function isMember(tx: Tx, workspaceId: string, userId: string): Promise<boolean> {
  const member = await tx.workspaceMember.findFirst({ where: fullMemberWhere(workspaceId, userId), select: { id: true } });
  return Boolean(member);
}

async function memberName(tx: Tx, userId: string): Promise<string> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  return user ? user.name?.trim() || user.username : "a member";
}

// The member a pull request's author is (FR-54): their GitHub sign-in,
// matched by GitHub user id, and still in the workspace.
async function prAuthor(context: RuleRunContext): Promise<string | null> {
  const id = context.event.payload.authorGitHubId;
  if (id === null || id === undefined || id === "") return null;
  const account = await context.tx.oAuthAccount.findUnique({
    where: { provider_providerUserId: { provider: "GITHUB", providerUserId: String(id) } },
    select: { userId: true },
  });
  if (!account) return null;
  return await isMember(context.tx, context.rule.workspaceId, account.userId) ? account.userId : null;
}

async function assign(context: RuleRunContext, action: Extract<RuleAction, { type: "assign" }>): Promise<ActionResult> {
  const task = taskOf(context);
  const { tx, rule } = context;
  switch (action.to.kind) {
    case "nobody":
      return changeTask(context, { assigneeId: null }, "Unassigned it", "Already unassigned");
    case "member": {
      if (!await isMember(tx, rule.workspaceId, action.to.userId)) throw new RuleActionError("The member this rule assigns to is no longer in the workspace.");
      const name = await memberName(tx, action.to.userId);
      return changeTask(context, { assigneeId: action.to.userId }, `Assigned it to ${name}`, `Already assigned to ${name}`);
    }
    case "decisionOwner": {
      const decision = context.subject.kind === "task" ? context.subject.decision : null;
      if (!task.decisionId || !decision) return skip("The task serves no decision");
      if (!decision.ownerId) return skip("The decision has no owner");
      if (!await isMember(tx, rule.workspaceId, decision.ownerId)) throw new RuleActionError("The decision's owner is no longer in the workspace.");
      const name = await memberName(tx, decision.ownerId);
      return changeTask(context, { assigneeId: decision.ownerId }, `Assigned it to ${name}`, `Already assigned to ${name}`);
    }
    case "prAuthor": {
      const userId = await prAuthor(context);
      if (!userId) return skip("The pull request's author isn't matched to a member");
      const name = await memberName(tx, userId);
      return changeTask(context, { assigneeId: userId }, `Assigned it to ${name}`, `Already assigned to ${name}`);
    }
  }
}

async function moveToProject(context: RuleRunContext, projectId: string | null): Promise<ActionResult> {
  taskOf(context);
  if (!projectId) return changeTask(context, { projectId: null }, "Took it out of its project", "Already in no project");
  const project = await context.tx.project.findFirst({ where: { id: projectId, workspaceId: context.rule.workspaceId }, select: { name: true } });
  if (!project) throw new RuleActionError("The project this rule moves tasks to was deleted.");
  return changeTask(context, { projectId }, `Moved it to ${project.name}`, `Already in ${project.name}`);
}

async function addToCycle(context: RuleRunContext, which: "current" | "next"): Promise<ActionResult> {
  taskOf(context);
  const { tx, rule, now } = context;
  const workspace = await tx.workspace.findUnique({ where: { id: rule.workspaceId }, select: { cyclesEnabled: true } });
  if (!workspace?.cyclesEnabled) throw new RuleActionError("Cycles are off in this workspace.");
  const cycle = which === "current"
    ? await tx.cycle.findFirst({ where: { workspaceId: rule.workspaceId, completedAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, orderBy: { startsAt: "desc" }, select: { id: true, number: true } })
    : await tx.cycle.findFirst({ where: { workspaceId: rule.workspaceId, completedAt: null, startsAt: { gt: now } }, orderBy: { startsAt: "asc" }, select: { id: true, number: true } });
  if (!cycle) throw new RuleActionError(which === "current" ? "There is no current cycle." : "There is no upcoming cycle.");
  return changeTask(context, { cycleId: cycle.id }, `Added it to cycle ${cycle.number}`, `Already in cycle ${cycle.number}`);
}

// Every follow-up line of the decision, unassigned (FR-65); repeated runs
// create nothing new (the service's per-line idempotency keys).
async function createFollowUpTasks(context: RuleRunContext): Promise<ActionResult> {
  if (context.subject.kind !== "decision") throw new RuleActionError("This trigger has no decision to take follow-ups from.");
  const decision = context.subject.decision;
  const lines = followUpLines(decision).slice(0, FOLLOW_UPS_MAX);
  if (!lines.length) return skip("The decision has no follow-ups");
  const created = await deliveryService.createFromFollowUps(context.actor, {
    workspaceId: context.rule.workspaceId,
    decisionId: decision.id,
    drafts: lines.map((line) => ({ line, title: line, assigneeId: null, dueOn: null })),
    projectId: null,
    cycleId: null,
    idempotencyKey: `auto:${context.rule.id}:${context.event.id}`,
  });
  if (!created.length) return skip("Its follow-ups already have tasks");
  return done(`Created ${created.length} ${created.length === 1 ? "task" : "tasks"} from follow-ups`);
}

async function recipients(context: RuleRunContext, who: RuleRecipient): Promise<{ userIds: string[]; label: string } | ActionResult> {
  const { tx, rule } = context;
  switch (who.kind) {
    case "assignee": {
      const task = taskOf(context);
      return task.assigneeId ? { userIds: [task.assigneeId], label: "the assignee" } : skip("The task has no assignee");
    }
    case "decisionOwner": {
      const decision = decisionOf(context);
      if (!decision) return skip(context.subject.kind === "task" ? "The task serves no decision" : "There is no decision");
      return decision.ownerId ? { userIds: [decision.ownerId], label: "the decision's owner" } : skip("The decision has no owner");
    }
    case "projectLead": {
      const task = taskOf(context);
      if (!task.projectId) return skip("The task has no project");
      const project = await tx.project.findUnique({ where: { id: task.projectId }, select: { leadId: true } });
      return project?.leadId ? { userIds: [project.leadId], label: "the project lead" } : skip("The task's project has no lead");
    }
    case "member":
      if (!await isMember(tx, rule.workspaceId, who.userId)) throw new RuleActionError("The member this rule notifies is no longer in the workspace.");
      return { userIds: [who.userId], label: await memberName(tx, who.userId) };
  }
}

async function notify(context: RuleRunContext, action: Extract<RuleAction, { type: "notify" }>): Promise<ActionResult> {
  const found = await recipients(context, action.who);
  if ("changed" in found) return found;
  const decision = decisionOf(context);
  context.notifications.push({
    recipientUserIds: found.userIds,
    message: fillRuleMessage(action.message, messageValues(context.subject, context.event)),
    taskId: context.subject.kind === "task" ? context.subject.task.id : null,
    decisionId: decision?.id ?? null,
  });
  return done(`Notified ${found.label}`);
}

// A line in a public, non-archived channel, as "Commons automation" (H3
// system lines; FR-65).
async function postInChannel(context: RuleRunContext, action: Extract<RuleAction, { type: "postInChannel" }>): Promise<ActionResult> {
  const { tx, rule } = context;
  const conversation = await tx.conversation.findFirst({
    where: { id: action.conversationId, workspaceId: rule.workspaceId },
    select: { id: true, workspaceId: true, kind: true, name: true, archivedAt: true },
  });
  if (!conversation) throw new RuleActionError("The channel this rule posts in was deleted.");
  if (conversation.kind !== "PUBLIC_CHANNEL") throw new RuleActionError("Rules post only in public channels.");
  if (conversation.archivedAt) throw new RuleActionError(`#${conversation.name ?? "channel"} is archived.`);
  const text = fillRuleMessage(action.message, messageValues(context.subject, context.event));
  await messageService.postSystem(tx, conversation, { userId: null, label: context.actor.label }, { action: "automation_post", ruleName: rule.name, text });
  return done(`Posted in #${conversation.name ?? "channel"}`);
}

async function comment(context: RuleRunContext, body: string): Promise<ActionResult> {
  const task = taskOf(context);
  const text = fillRuleMessage(body, messageValues(context.subject, context.event));
  if (!text) return skip("The comment is empty once filled in");
  await taskCommentService.createAsRule(context.tx, { taskId: task.id, body: text, rule: { id: context.rule.id, name: context.rule.name } });
  return done("Added a comment");
}

export async function runAction(context: RuleRunContext, action: RuleAction): Promise<ActionResult> {
  switch (action.type) {
    case "setStatus": {
      const label = STATUS_LABELS[action.value as TaskStatusValue];
      return changeTask(context, { status: action.value }, `Set status to ${label}`, `Already ${label}`);
    }
    case "setPriority": {
      const label = PRIORITY_LABELS[action.value as TaskPriorityValue];
      return changeTask(context, { priority: action.value }, `Set priority to ${label}`, `Already ${label}`);
    }
    case "assign": return assign(context, action);
    case "moveToProject": return moveToProject(context, action.projectId);
    case "addToCycle": return addToCycle(context, action.which);
    case "createFollowUpTasks": return createFollowUpTasks(context);
    case "notify": return notify(context, action);
    case "postInChannel": return postInChannel(context, action);
    case "comment": return comment(context, action.body);
  }
}
