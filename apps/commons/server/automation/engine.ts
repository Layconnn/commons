import {
  RULE_TRIGGERS,
  ruleDefinitionSchema,
  triggerSubject,
  type RuleDefinition,
  type RuleTrigger,
} from "@repo/validators/automation";
import { Prisma } from "../../app/generated/prisma/client";

import { formatKey } from "../../lib/work/keys";
import { ACTOR_SYSTEM, ERROR_COPY, ruleActorLabel } from "../../lib/work/labels";
import { FAILURE_STREAK_OFF, HOURLY_ACTIONS, MAX_DEPTH } from "../../lib/work/limits";
import { prisma } from "../db/prisma";
import { runWithVia } from "../enterprise/actor-context";
import { AppError } from "../errors/app-error";
import { emitLive, withLiveChanges } from "../live/publish";
import { captureError } from "../observability/sentry";
import { recordActivity } from "../services/activity.service";
import { notificationService } from "../services/notification.service";
import { canManageDecisions } from "../services/workspace.permissions";
import type { WorkEventRecord } from "../work/events";
import { TASK_WRITE_SELECT } from "../work/task-write";
import { RuleActionError, runAction, type PendingNotify, type RuleActor, type RuleDecision, type RuleSubject } from "./actions";
import { firstUnmet, statusChangeMatches, unmetReason, type ConditionState } from "./conditions";
import { fullMemberWhere } from "../enterprise/membership";

type Tx = Prisma.TransactionClient;

// The rule engine (work FRD, FR-63 to FR-70, NFR-10, NFR-11; TDD,
// Automations), a work-event handler (server/work/events.ts). For each
// enabled rule with the event's trigger, in rule order, and each subject
// (the tasks of a task or pull request trigger, the decision, the cycle):
//
// - one run in its own transaction, which first inserts its AutomationRun
//   (unique per rule, event and subject), so a repeated processing finds the
//   run and skips; the run's changes and its row commit together;
// - runs of one workspace take turns (an advisory lock), so the hourly
//   budget (HOURLY_ACTIONS actions in the last hour, counted from the runs)
//   cannot be raced; over it, runs are Skipped and managers hear once;
// - conditions are checked against the state loaded in the run, then the
//   actions run in order as "Commons automation · <rule>" with depth + 1;
//   changes at MAX_DEPTH are recorded but trigger nothing;
// - a failing run rolls back, is recorded as Failed with its reason, and a
//   rule failing FAILURE_STREAK_OFF runs in a row is turned off
//   (AUTOMATION_DISABLED) and managers are notified.
//
// Live: the actions' own notices (task.changed, task.comments,
// message.created) carry no `by` (FR-70); each run emits automation.changed
// (w) so open rule lists and logs refresh. A rolled-back run announces
// nothing.

const HOUR_MS = 60 * 60 * 1000;
const DETAIL_MAX = 300;
export const HOURLY_LIMIT_DETAIL = "Hourly limit reached";
export const INVALID_RULE = "This rule no longer fits its trigger. Edit it.";
const UNEXPECTED = "Something went wrong while running this rule.";

const DECISION_SELECT = {
  id: true, number: true, question: true, type: true, ownerId: true, followUp: true, rationale: true, alternatives: true, templateFields: true,
} as const satisfies Prisma.DecisionSelect;

type SubjectKind = "task" | "decision" | "cycle";
export type RuleRow = { id: string; workspaceId: string; name: string; trigger: string; conditions: Prisma.JsonValue; actions: Prisma.JsonValue; enabled: boolean };

export type RunResult =
  | { kind: "gone" }
  | { kind: "already" }
  | { kind: "done" | "skipped"; runId: string; notifications: PendingNotify[]; hourlyNotice: boolean }
  | { kind: "failed"; reason: string };

class AlreadyRan extends Error {}

const isRuleTrigger = (kind: string): kind is RuleTrigger => (RULE_TRIGGERS as readonly string[]).includes(kind);
const clip = (text: string) => (text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1).trimEnd()}…` : text);
const lockWorkspace = (tx: Tx, workspaceId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`automation:${workspaceId}`}))`;

export function ruleActor(rule: { id: string; name: string }, event: Pick<WorkEventRecord, "depth">): RuleActor {
  return { kind: "rule", ruleId: rule.id, label: ruleActorLabel(rule.name), depth: event.depth + 1 };
}

// The subjects of an event (FR-63): a pull request trigger runs once per linked task.
function subjectIds(trigger: RuleTrigger, event: WorkEventRecord): string[] {
  const subject = triggerSubject(trigger);
  if (subject === "decision") return event.decisionId ? [event.decisionId] : [];
  if (subject === "cycle") return event.cycleId ? [event.cycleId] : [];
  return [...new Set(event.taskIds)];
}

function definition(rule: RuleRow): RuleDefinition | null {
  const parsed = ruleDefinitionSchema.safeParse({ name: rule.name, trigger: rule.trigger, conditions: rule.conditions, actions: rule.actions });
  return parsed.success ? parsed.data : null;
}

// What the payload says about the change: from and to, closing, repository.
function eventState(event: WorkEventRecord): NonNullable<ConditionState["event"]> {
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return { from: text(event.payload.from), to: text(event.payload.to), closing: event.payload.closing === true, repo: text(event.payload.repo) };
}

// The subject, loaded (and a task locked) inside the run; null when it is gone.
async function loadSubject(tx: Tx, workspaceId: string, kind: SubjectKind, id: string): Promise<RuleSubject | null> {
  if (kind === "task") {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Task" WHERE "id" = ${id} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
    if (!locked.length) return null;
    const row = await tx.task.findUnique({
      where: { id },
      select: { ...TASK_WRITE_SELECT, createdByRuleId: true, workspace: { select: { taskPrefix: true } }, decision: { select: { ...DECISION_SELECT, deletedAt: true } } },
    });
    if (!row) return null;
    const { workspace, decision, ...task } = row;
    const live: RuleDecision | null = decision && !decision.deletedAt
      ? { id: decision.id, number: decision.number, question: decision.question, type: decision.type, ownerId: decision.ownerId, followUp: decision.followUp, rationale: decision.rationale, alternatives: decision.alternatives, templateFields: decision.templateFields }
      : null;
    return { kind: "task", task: { ...task, key: formatKey(workspace.taskPrefix ?? "TASK", task.number) }, decision: live };
  }
  if (kind === "decision") {
    const decision = await tx.decision.findFirst({ where: { id, workspaceId, deletedAt: null }, select: DECISION_SELECT });
    return decision ? { kind: "decision", decision } : null;
  }
  const cycle = await tx.cycle.findFirst({ where: { id, workspaceId }, select: { id: true, number: true } });
  return cycle ? { kind: "cycle", cycle } : null;
}

// "COM-42", "Decision 7", "Cycle 6": the run log's subject, part of the run's key.
async function subjectLabel(workspaceId: string, kind: SubjectKind, id: string): Promise<string | null> {
  if (kind === "task") {
    const task = await prisma.task.findFirst({ where: { id, workspaceId }, select: { number: true, workspace: { select: { taskPrefix: true } } } });
    return task ? formatKey(task.workspace.taskPrefix ?? "TASK", task.number) : null;
  }
  if (kind === "decision") {
    const decision = await prisma.decision.findFirst({ where: { id, workspaceId, deletedAt: null }, select: { number: true } });
    return decision ? `Decision ${decision.number ?? "?"}` : null;
  }
  const cycle = await prisma.cycle.findFirst({ where: { id, workspaceId }, select: { number: true } });
  return cycle ? `Cycle ${cycle.number}` : null;
}

function conditionState(subject: RuleSubject, event: WorkEventRecord): ConditionState {
  const state: ConditionState = { event: eventState(event) };
  if (subject.kind === "task") {
    state.task = subject.task;
    state.decision = subject.decision;
  } else if (subject.kind === "decision") {
    state.decision = subject.decision;
  }
  return state;
}

// A run's row, inserted first: none inserted means this rule already ran
// for this event and subject.
async function claimRun(tx: Tx, rule: RuleRow, event: WorkEventRecord, label: string, data: { outcome: "SKIPPED" | "FAILED"; detail?: string | null }): Promise<string | null> {
  const inserted = await tx.automationRun.createMany({
    data: [{ automationId: rule.id, workspaceId: rule.workspaceId, eventId: event.id, subjectLabel: label, outcome: data.outcome, detail: data.detail ?? null }],
    skipDuplicates: true,
  });
  if (!inserted.count) return null;
  const run = await tx.automationRun.findUniqueOrThrow({
    where: { automationId_eventId_subjectLabel: { automationId: rule.id, eventId: event.id, subjectLabel: label } },
    select: { id: true },
  });
  return run.id;
}

async function actionsInLastHour(tx: Tx, workspaceId: string, now: Date): Promise<number> {
  const used = await tx.automationRun.aggregate({
    where: { workspaceId, outcome: "DONE", createdAt: { gt: new Date(now.getTime() - HOUR_MS) } },
    _sum: { actionCount: true },
  });
  return used._sum.actionCount ?? 0;
}

const RULE_SELECT = { id: true, workspaceId: true, name: true, trigger: true, conditions: true, actions: true, enabled: true } as const satisfies Prisma.AutomationSelect;

async function runInTransaction(tx: Tx, loaded: RuleRow, event: WorkEventRecord, kind: SubjectKind, subjectId: string, label: string): Promise<RunResult> {
  const now = new Date();
  await lockWorkspace(tx, loaded.workspaceId);
  // The rule as it is now: turned off or deleted since the event, it does not run.
  const rule = await tx.automation.findUnique({ where: { id: loaded.id }, select: RULE_SELECT });
  if (!rule?.enabled || rule.trigger !== loaded.trigger) return { kind: "gone" };
  const parsed = definition(rule);
  const subject = await loadSubject(tx, rule.workspaceId, kind, subjectId);
  if (!subject) return { kind: "gone" };
  const runId = await claimRun(tx, rule, event, label, { outcome: "SKIPPED" });
  if (!runId) throw new AlreadyRan();

  const finish = async (outcome: "DONE" | "SKIPPED", detail: string, actionCount = 0) => {
    await tx.automationRun.update({ where: { id: runId }, data: { outcome, detail: clip(detail), actionCount } });
    await tx.automation.update({ where: { id: rule.id }, data: { lastRunAt: now, ...(outcome === "DONE" ? { failureStreak: 0, lastError: null } : {}) } });
    emitLive({ k: "automation.changed", w: rule.workspaceId });
  };

  // The hourly budget (FR-67). Managers hear about the first skip of the hour.
  if (await actionsInLastHour(tx, rule.workspaceId, now) >= HOURLY_ACTIONS) {
    const earlier = await tx.automationRun.count({
      where: { workspaceId: rule.workspaceId, detail: HOURLY_LIMIT_DETAIL, createdAt: { gt: new Date(now.getTime() - HOUR_MS) }, id: { not: runId } },
    });
    await finish("SKIPPED", HOURLY_LIMIT_DETAIL);
    return { kind: "skipped", runId, notifications: [], hourlyNotice: earlier === 0 };
  }

  if (!parsed) throw new RuleActionError(INVALID_RULE);
  const unmet = firstUnmet(parsed.conditions, conditionState(subject, event));
  if (unmet) {
    await finish("SKIPPED", unmetReason(unmet));
    return { kind: "skipped", runId, notifications: [], hourlyNotice: false };
  }

  const context = { tx, rule: { id: rule.id, name: rule.name, workspaceId: rule.workspaceId }, actor: ruleActor(rule, event), event, subject, notifications: [] as PendingNotify[], now };
  const notes: string[] = [];
  let changed = 0;
  for (const action of parsed.actions) {
    const result = await runAction(context, action);
    notes.push(result.note);
    if (result.changed) changed += 1;
  }
  await finish("DONE", notes.join(" · "), changed);
  return { kind: "done", runId, notifications: context.notifications, hourlyNotice: false };
}

async function managerIds(workspaceId: string): Promise<string[]> {
  const members = await prisma.workspaceMember.findMany({ where: fullMemberWhere(workspaceId), select: { userId: true, role: true } });
  return members.filter((member) => canManageDecisions(member.role)).map((member) => member.userId);
}

async function notifyManagers(rule: RuleRow, runId: string, message: string) {
  const recipientUserIds = await managerIds(rule.workspaceId);
  if (!recipientUserIds.length) return;
  await notificationService.enqueueWorkEvent({
    kind: "automation_notify", actorUserId: null, actorLabel: ACTOR_SYSTEM, workspaceId: rule.workspaceId,
    runId, automationId: rule.id, recipientUserIds, message, taskId: null, decisionId: null,
  });
}

// A failed run: its row, the rule's streak and last error, and at
// FAILURE_STREAK_OFF the rule turned off with AUTOMATION_DISABLED (FR-67).
async function recordFailure(rule: RuleRow, event: WorkEventRecord, label: string, reason: string): Promise<{ runId: string; turnedOff: boolean } | null> {
  return withLiveChanges(() => prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, rule.workspaceId);
    const runId = await claimRun(tx, rule, event, label, { outcome: "FAILED", detail: clip(reason) });
    if (!runId) return null;
    const updated = await tx.automation.update({
      where: { id: rule.id },
      data: { failureStreak: { increment: 1 }, lastError: clip(reason), lastRunAt: new Date() },
      select: { failureStreak: true, enabled: true },
    });
    let turnedOff = false;
    if (updated.enabled && updated.failureStreak >= FAILURE_STREAK_OFF) {
      await tx.automation.update({ where: { id: rule.id }, data: { enabled: false } });
      await recordActivity(tx, {
        workspaceId: rule.workspaceId, actorUserId: null, actorLabel: ACTOR_SYSTEM,
        kind: "AUTOMATION_DISABLED", subjectType: "AUTOMATION", subjectId: rule.id, summary: { name: rule.name, reason: clip(reason) },
      });
      turnedOff = true;
    }
    emitLive({ k: "automation.changed", w: rule.workspaceId });
    return { runId, turnedOff };
  }));
}

function failureReason(error: unknown): string | null {
  if (error instanceof RuleActionError || error instanceof AppError) return error.message;
  if (error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientValidationError) {
    captureError(error, { area: "automations" });
    return UNEXPECTED;
  }
  // Anything else (the database unreachable): the event is retried.
  return null;
}

// One rule for one subject.
export async function runRule(rule: RuleRow, event: WorkEventRecord, subjectId: string): Promise<RunResult> {
  const kind = triggerSubject(rule.trigger as RuleTrigger);
  const label = await subjectLabel(rule.workspaceId, kind, subjectId);
  if (!label) return { kind: "gone" };

  let result: RunResult;
  try {
    result = await withLiveChanges(
      // H7 FR-3: the rule's actions are recorded "via Automation" with the rule.
      () => runWithVia({ via: "AUTOMATION", viaRef: rule.id, viaLabel: rule.name }, () => prisma.$transaction((tx) => runInTransaction(tx, rule, event, kind, subjectId, label), { maxWait: 10_000, timeout: 30_000 })),
      (outcome) => outcome.kind === "done" || outcome.kind === "skipped",
    );
  } catch (error) {
    if (error instanceof AlreadyRan) return { kind: "already" };
    const reason = failureReason(error);
    if (reason === null) throw error;
    result = { kind: "failed", reason };
  }

  if (result.kind === "failed") {
    const failure = await recordFailure(rule, event, label, result.reason);
    if (failure?.turnedOff) await notifyManagers(rule, failure.runId, `${ruleActorLabel(rule.name)}: ${ERROR_COPY.ruleOff(result.reason.replace(/\.$/, ""))}`);
    return result;
  }
  if (result.kind === "skipped" && result.hourlyNotice) await notifyManagers(rule, result.runId, ERROR_COPY.hourlyLimit);
  if (result.kind === "done") {
    for (const [index, pending] of result.notifications.entries()) {
      await notificationService.enqueueWorkEvent({
        kind: "automation_notify", actorUserId: null, actorLabel: ruleActorLabel(rule.name), workspaceId: rule.workspaceId,
        // One notification per notify action and person: auto:<runId>:<userId>, then auto:<runId>:<n>:<userId>.
        runId: index ? `${result.runId}:${index}` : result.runId,
        automationId: rule.id, recipientUserIds: pending.recipientUserIds, message: pending.message,
        taskId: pending.taskId, decisionId: pending.decisionId,
      });
    }
  }
  return result;
}

export async function automationHandler(event: WorkEventRecord): Promise<void> {
  if (!isRuleTrigger(event.kind)) return;
  // Changes made at the depth limit are recorded but trigger nothing (FR-67).
  if (event.depth >= MAX_DEPTH) return;
  const rules: RuleRow[] = await prisma.automation.findMany({
    where: { workspaceId: event.workspaceId, trigger: event.kind, enabled: true },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: RULE_SELECT,
  });
  if (!rules.length) return;
  const subjects = subjectIds(event.kind, event);
  for (const rule of rules) {
    // "Task status changed" from and to are part of the trigger: a rule
    // whose from or to does not fit the change does not run (no run row).
    const change = definition(rule)?.conditions.find((condition) => condition.type === "statusChange");
    if (change?.type === "statusChange" && !statusChangeMatches(change, eventState(event))) continue;
    for (const subjectId of subjects) await runRule(rule, event, subjectId);
  }
}
