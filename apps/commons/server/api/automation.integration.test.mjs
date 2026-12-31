import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Work, row 9: automations (H5 TDD, test plan; FRD FR-61 to FR-70, NFR-10,
// NFR-11) against a real database: managers create, edit, reorder, turn on
// and off and delete rules, members read them, with the 25-rule limit and
// references checked; each trigger produces runs, conditions per trigger,
// each action; a rule runs once per event however often it is processed;
// two mutually triggering rules stop at depth 3; the hourly cap skips runs
// and tells managers once; a rule failing 5 runs in a row turns itself off
// (AUTOMATION_DISABLED, managers notified); references to a member who
// left, a deleted project and an archived channel fail with reasons;
// attribution ("Commons automation · <rule>") in history, comments, channel
// lines and notifications, with notices that carry no `by`; templates; and
// the overdue sweep step (once per task per due date, in the assignee's zone).
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
for (const name of ["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "GITHUB_APP_PRIVATE_KEY", "GITHUB_WEBHOOK_SECRET"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { nextTaskNumber } = jiti("../work/numbering.ts");
const { positionBetween } = jiti("../../lib/pages/order.ts");
const { applyTaskChanges, TASK_WRITE_SELECT } = jiti("../work/task-write.ts");
const { processWorkEvents, recordWorkEvent, setWorkSchedulerForTests } = jiti("../work/events.ts");
const { automationHandler, HOURLY_LIMIT_DETAIL } = jiti("../automation/engine.ts");
const { overdueEvents } = jiti("../work/sweep-steps/overdue-events.ts");
const { planAutomationNotify } = jiti("../services/work-notifications/automation.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options.jobId }; };

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
// Processing after the response is collected, not run: tests process explicitly.
setWorkSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const asks = () => queued.filter((payload) => payload.kind === "automation_notify");

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `auto-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `au_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `au-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  await prisma.workspace.update({ where: { id: ws.id }, data: { taskPrefix: "AUT" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return { ws, owner, ada, sam, outsider, discussion };
}

const member = (who) => ({ kind: "member", userId: who.id, label: who.name });

// Tasks stored the way the task service stores them: a number, and a position.
async function makeTask(t, extra = {}) {
  return prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    const last = await tx.task.findFirst({ where: { workspaceId: t.ws.id, status: "TODO" }, orderBy: { position: "desc" }, select: { position: true } });
    return tx.task.create({
      data: { workspaceId: t.ws.id, number, title: `Task ${number}`, position: positionBetween(last?.position ?? null, null), createdById: t.ada.id, createdByLabel: "Ada Lovelace", ...extra },
      select: { ...TASK_WRITE_SELECT, createdById: true },
    });
  });
}

const reload = (id) => prisma.task.findUniqueOrThrow({ where: { id }, select: TASK_WRITE_SELECT });
const change = (id, changes, actor) => prisma.$transaction(async (tx) => applyTaskChanges(tx, await tx.task.findUniqueOrThrow({ where: { id }, select: TASK_WRITE_SELECT }), changes, actor));
const event = (t, kind, data = {}) => prisma.$transaction((tx) => recordWorkEvent(tx, { workspaceId: t.ws.id, kind, ...data }));
// What the tasks row writes when a task is created.
const created = (t, task) => event(t, "TASK_CREATED", { taskIds: [task.id], decisionId: task.decisionId, actor: member(t.ada) });
const runsOf = (automationId) => prisma.automationRun.findMany({ where: { automationId }, orderBy: [{ createdAt: "asc" }, { eventId: "asc" }] });

async function rule(t, definition, enabled = true) {
  return api(t.owner.id).automation.create({ workspaceId: t.ws.id, rule: { conditions: [], ...definition }, enabled });
}

async function decided(t, overrides = {}) {
  const made = await api(t.ada.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question: `Use Postgres for search? ${suffix().slice(0, 6)}`, outcome: "Use PostgreSQL", rationale: "One database to run",
    ...overrides,
  });
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: made.id, expectedVersion: made.version });
  return prisma.decision.findUniqueOrThrow({ where: { id: made.id } });
}

async function channel(t, kind = "PUBLIC_CHANNEL") {
  return prisma.conversation.create({ data: { workspaceId: t.ws.id, kind, name: `eng-${suffix().slice(0, 6)}`, createdByLabel: "Olu Owner" } });
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

// Processes until nothing is left (rules' own changes write further events).
async function settle(t) {
  for (let round = 0; round < 12; round += 1) {
    const report = await processWorkEvents(t.ws.id);
    if (!report.processed && !report.failed) return;
  }
  assert.fail("work events never settled");
}

after(async () => {
  setLiveDriverForTests(undefined);
  setWorkSchedulerForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("managers create, edit, reorder, turn on and off and delete rules; members read; references and the 25-rule limit are checked (FR-61, FR-62, FR-69)", async () => {
  const t = await team();
  const other = await team("Beta");
  const project = await prisma.project.create({ data: { workspaceId: t.ws.id, name: "Search revamp", createdByLabel: "Olu Owner" } });
  const foreignProject = await prisma.project.create({ data: { workspaceId: other.ws.id, name: "Elsewhere", createdByLabel: "Olu Owner" } });
  const definition = { name: "Done on merge", trigger: "PR_MERGED", conditions: [{ type: "prCloses" }], actions: [{ type: "setStatus", value: "DONE" }] };

  await expectCode(api(t.ada.id).automation.create({ workspaceId: t.ws.id, rule: definition }), "FORBIDDEN", /owner or admin/);
  await expectCode(api(t.outsider.id).automation.list({ workspaceId: t.ws.id }), "NOT_FOUND");

  const view = await api(t.owner.id).automation.create({ workspaceId: t.ws.id, rule: definition });
  assert.equal(view.enabled, false, "rules start off unless asked");
  assert.equal(view.summary, "When a pull request is merged, if it closes the task, then set status to Done.");
  assert.equal(view.createdBy, "Olu Owner");
  assert.deepEqual(view.problems, []);
  const activity = await prisma.activityEvent.findMany({ where: { subjectId: view.id } });
  assert.deepEqual(activity.map((row) => [row.kind, row.subjectType, row.summary.name]), [["AUTOMATION_CREATED", "AUTOMATION", "Done on merge"]]);
  assert.ok(published().some((notice) => notice.k === "automation.changed" && notice.w === t.ws.id), "every tab's rule list refreshes");

  // Members read rules and logs, but cannot change them (NFR-7).
  const seen = await api(t.ada.id).automation.list({ workspaceId: t.ws.id });
  assert.deepEqual(seen.map((item) => [item.name, item.viewer.canManage]), [["Done on merge", false]]);
  assert.deepEqual(await api(t.ada.id).automation.runs({ workspaceId: t.ws.id, automationId: view.id }), []);
  await expectCode(api(t.ada.id).automation.setEnabled({ workspaceId: t.ws.id, automationId: view.id, enabled: true }), "FORBIDDEN");
  await expectCode(api(t.ada.id).automation.delete({ workspaceId: t.ws.id, automationId: view.id }), "FORBIDDEN");
  await expectCode(api(other.owner.id).automation.get({ workspaceId: other.ws.id, automationId: view.id }), "NOT_FOUND");

  // References must exist in this workspace (FR-62), and rules fit their trigger (the validators).
  await expectCode(rule(t, { name: "X", trigger: "TASK_CREATED", actions: [{ type: "assign", to: { kind: "member", userId: t.outsider.id } }] }), "BAD_REQUEST", /no longer in the workspace/);
  await expectCode(rule(t, { name: "X", trigger: "TASK_CREATED", actions: [{ type: "moveToProject", projectId: foreignProject.id }] }), "BAD_REQUEST", /project this rule uses was deleted/);
  const secret = await channel(t, "PRIVATE_CHANNEL");
  await expectCode(rule(t, { name: "X", trigger: "TASK_CREATED", actions: [{ type: "postInChannel", conversationId: secret.id, message: "Hi" }] }), "BAD_REQUEST", /only in public channels/);
  await expectCode(rule(t, { name: "X", trigger: "DECISION_DELIVERED", actions: [{ type: "setStatus", value: "DONE" }] }), "BAD_REQUEST");

  // Edit, turn on, reorder, delete.
  sent.length = 0;
  const edited = await api(t.owner.id).automation.update({ workspaceId: t.ws.id, automationId: view.id, rule: { ...definition, name: "Ship it", actions: [{ type: "moveToProject", projectId: project.id }] } });
  assert.equal(edited.summary, "When a pull request is merged, if it closes the task, then move it to Search revamp.");
  assert.ok(published().some((notice) => notice.k === "automation.changed" && notice.by === t.owner.id));
  assert.equal((await api(t.owner.id).automation.setEnabled({ workspaceId: t.ws.id, automationId: view.id, enabled: true })).enabled, true);

  const second = await rule(t, { name: "Second", trigger: "TASK_CREATED", actions: [{ type: "setPriority", value: "HIGH" }] });
  const third = await rule(t, { name: "Third", trigger: "TASK_CREATED", actions: [{ type: "setPriority", value: "LOW" }] });
  await api(t.owner.id).automation.reorder({ workspaceId: t.ws.id, automationId: third.id, beforeId: null, afterId: view.id });
  assert.deepEqual((await api(t.ada.id).automation.list({ workspaceId: t.ws.id })).map((item) => item.name), ["Third", "Ship it", "Second"]);
  await api(t.owner.id).automation.reorder({ workspaceId: t.ws.id, automationId: third.id, beforeId: second.id, afterId: null });
  assert.deepEqual((await api(t.ada.id).automation.list({ workspaceId: t.ws.id })).map((item) => item.name), ["Ship it", "Second", "Third"]);

  await api(t.owner.id).automation.delete({ workspaceId: t.ws.id, automationId: second.id });
  await expectCode(api(t.owner.id).automation.get({ workspaceId: t.ws.id, automationId: second.id }), "NOT_FOUND");

  // At most 25 rules per workspace (NFR-10).
  for (let index = 0; index < 23; index += 1) await rule(t, { name: `Rule ${index}`, trigger: "TASK_CREATED", actions: [{ type: "setPriority", value: "LOW" }] }, false);
  assert.equal(await prisma.automation.count({ where: { workspaceId: t.ws.id } }), 25);
  await expectCode(rule(t, { name: "One too many", trigger: "TASK_CREATED", actions: [{ type: "setPriority", value: "LOW" }] }), "CONFLICT", /up to 25 rules/);

  // Templates (FR-69): six editable rules; the cycle one posts in the general channel.
  const templates = await api(t.ada.id).automation.templates({ workspaceId: t.ws.id });
  assert.equal(templates.length, 6);
  assert.deepEqual(templates.filter((template) => template.github).map((template) => template.rule.trigger), ["PR_OPENED", "PR_MERGED"]);
  const general = await prisma.conversation.findFirst({ where: { workspaceId: t.ws.id, isGeneral: true } });
  const cycle = templates.find((template) => template.key === "cycle-report");
  if (general) assert.deepEqual(cycle.rule.actions[0], { type: "postInChannel", conversationId: general.id, message: "{cycle} ended. Its report is in Commons under Cycles." });
});

test("a status change runs a rule once, as Commons automation: history, comment, notification and notices without by (FR-63, FR-65, FR-66, FR-70)", async () => {
  const t = await team();
  const pickUp = await rule(t, {
    name: "Pick up", trigger: "TASK_STATUS_CHANGED",
    conditions: [{ type: "statusChange", from: null, to: "IN_PROGRESS" }],
    actions: [
      { type: "setPriority", value: "URGENT" },
      { type: "comment", body: "Picked up {task}." },
      { type: "notify", who: { kind: "assignee" }, message: "Heads up on {task}" },
    ],
  });
  // A rule whose "to" does not fit the change does not run at all.
  const review = await rule(t, { name: "Review", trigger: "TASK_STATUS_CHANGED", conditions: [{ type: "statusChange", from: null, to: "IN_REVIEW" }], actions: [{ type: "setPriority", value: "LOW" }] });

  const task = await makeTask(t, { assigneeId: t.sam.id });
  await change(task.id, { status: "IN_PROGRESS" }, member(t.ada));
  sent.length = 0;
  await settle(t);

  assert.equal((await reload(task.id)).priority, "URGENT");
  const history = await prisma.taskEvent.findMany({ where: { taskId: task.id, ruleId: pickUp.id } });
  assert.deepEqual(history.map((row) => [row.field, row.actorLabel, row.actorId]).sort(), [["comment", "Commons automation · Pick up", null], ["priority", "Commons automation · Pick up", null]]);
  const comment = await prisma.taskComment.findFirstOrThrow({ where: { taskId: task.id } });
  assert.deepEqual([comment.body, comment.authorRuleId, comment.authorId, comment.authorLabel], ["Picked up AUT-1 Task 1.", pickUp.id, null, "Commons automation · Pick up"]);

  const runs = await runsOf(pickUp.id);
  assert.equal(runs.length, 1);
  assert.deepEqual([runs[0].outcome, runs[0].actionCount, runs[0].subjectLabel], ["DONE", 3, "AUT-1"]);
  assert.equal(runs[0].detail, "Set priority to Urgent · Added a comment · Notified the assignee");
  assert.equal((await runsOf(review.id)).length, 0, "no run row when from and to don't fit");
  const listed = (await api(t.ada.id).automation.list({ workspaceId: t.ws.id })).find((item) => item.id === pickUp.id);
  assert.equal(listed.runs30d, 1);
  assert.ok(listed.lastRunAt);

  // Notices: the task change and the comment carry no `by` (FR-70); the log refreshes.
  const notices = published();
  assert.ok(notices.some((notice) => notice.k === "task.changed" && notice.i === task.id && !("by" in notice)));
  assert.ok(notices.some((notice) => notice.k === "task.comments" && notice.i === task.id && !("by" in notice)));
  assert.ok(notices.some((notice) => notice.k === "automation.changed" && notice.w === t.ws.id && !("by" in notice)));

  // The notification names the rule and opens the task (FR-77), once.
  assert.equal(asks().length, 1);
  const [ask] = asks();
  assert.deepEqual([ask.recipientUserIds, ask.actorUserId, ask.runId, ask.taskId], [[t.sam.id], null, runs[0].id, task.id]);
  const planned = await planAutomationNotify(ask);
  assert.deepEqual(planned.map((job) => [job.recipientUserId, job.type, job.message, job.dedupeKey, job.taskId, job.metadata.taskKey]), [
    [t.sam.id, "AUTOMATION_NOTIFY", "Commons automation · Pick up: Heads up on AUT-1 Task 1", `auto:${runs[0].id}:${t.sam.id}`, task.id, "AUT-1"],
  ]);
  // Never to someone outside the workspace.
  assert.deepEqual(await planAutomationNotify({ ...ask, recipientUserIds: [t.outsider.id] }), []);

  // Processing the same event again finds the run and does nothing (NFR-11).
  const original = await prisma.workEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, kind: "TASK_STATUS_CHANGED", depth: 0 } });
  queued.length = 0;
  await automationHandler(original);
  await automationHandler(original);
  assert.equal((await runsOf(pickUp.id)).length, 1);
  assert.equal(await prisma.taskComment.count({ where: { taskId: task.id } }), 1);
  assert.equal(asks().length, 0);
});

test("conditions are checked per subject; non-matching runs are Skipped with the reason; an action that changes nothing says Already (FR-64, FR-66)", async () => {
  const t = await team();
  const urgent = await rule(t, { name: "Urgent to Sam", trigger: "TASK_CREATED", conditions: [{ type: "priority", op: "is", value: "URGENT" }, { type: "assignee", op: "isEmpty" }], actions: [{ type: "assign", to: { kind: "member", userId: t.sam.id } }] });
  const todo = await rule(t, { name: "Todo", trigger: "TASK_CREATED", conditions: [{ type: "createdBy", value: "person" }], actions: [{ type: "setStatus", value: "TODO" }] });

  const calm = await makeTask(t, { priority: "LOW" });
  const hot = await makeTask(t, { priority: "URGENT" });
  await created(t, calm);
  await created(t, hot);
  await settle(t);

  assert.deepEqual((await runsOf(urgent.id)).map((run) => [run.subjectLabel, run.outcome, run.detail]), [
    ["AUT-1", "SKIPPED", "Condition not met: priority is Urgent."],
    ["AUT-2", "DONE", "Assigned it to Sam Okoro"],
  ]);
  assert.equal((await reload(hot.id)).assigneeId, t.sam.id);
  assert.equal((await reload(calm.id)).assigneeId, null);
  // Tasks start in Todo: nothing to change, the run says so and counts no action.
  assert.deepEqual((await runsOf(todo.id)).map((run) => [run.outcome, run.actionCount, run.detail]), [["DONE", 0, "Already Todo"], ["DONE", 0, "Already Todo"]]);
  assert.equal((await api(t.ada.id).automation.runs({ workspaceId: t.ws.id, automationId: urgent.id }))[0].subjectLabel, "AUT-2", "newest first");
});

test("each action: assignments, projects, cycles, channel lines, notifying, follow-ups and the decision owner (FR-63, FR-65)", async () => {
  const t = await team();
  const project = await prisma.project.create({ data: { workspaceId: t.ws.id, name: "Search revamp", leadId: t.ada.id, createdByLabel: "Olu Owner" } });
  const eng = await channel(t);
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { cyclesEnabled: true } });
  const now = Date.now();
  const current = await prisma.cycle.create({ data: { workspaceId: t.ws.id, number: 1, startsAt: new Date(now - 86_400_000), endsAt: new Date(now + 6 * 86_400_000), startedAt: new Date(now - 86_400_000) } });
  const githubId = String(randomInt(1_000_000_000, 2_000_000_000));
  await prisma.oAuthAccount.create({ data: { userId: t.ada.id, provider: "GITHUB", providerUserId: githubId, email: `${suffix()}@example.test` } });

  // A pull request opens: assign its author, move to the project and the current cycle, post in a channel, tell the lead.
  const prRule = await rule(t, {
    name: "PR opened", trigger: "PR_OPENED", conditions: [{ type: "repository", repo: "acme/api" }],
    actions: [
      { type: "assign", to: { kind: "prAuthor" } },
      { type: "moveToProject", projectId: project.id },
      { type: "addToCycle", which: "current" },
      { type: "postInChannel", conversationId: eng.id, message: "{pr} opened for {task}" },
      { type: "notify", who: { kind: "projectLead" }, message: "New pull request on {task}" },
    ],
  });
  const task = await makeTask(t);
  const other = await makeTask(t);
  await event(t, "PR_OPENED", { taskIds: [task.id, other.id], actor: { kind: "github" }, payload: { closing: false, repo: "acme/api", prNumber: 118, authorGitHubId: githubId } });
  // Another repository: Skipped.
  await event(t, "PR_OPENED", { taskIds: [task.id], actor: { kind: "github" }, payload: { closing: false, repo: "acme/web", prNumber: 7, authorGitHubId: githubId } });
  await settle(t);

  assert.deepEqual((await runsOf(prRule.id)).map((run) => `${run.subjectLabel} ${run.outcome}`).sort(), ["AUT-1 DONE", "AUT-1 SKIPPED", "AUT-2 DONE"], "a pull request trigger runs once per linked task");
  const moved = await reload(task.id);
  assert.deepEqual([moved.assigneeId, moved.projectId, moved.cycleId], [t.ada.id, project.id, current.id]);
  const lines = await prisma.message.findMany({ where: { conversationId: eng.id, kind: "SYSTEM" }, orderBy: { createdAt: "asc" } });
  assert.equal(lines.length, 2);
  assert.deepEqual([lines[0].authorId, lines[0].authorLabel, lines[0].metadata.action, lines[0].metadata.ruleName], [null, "Commons automation · PR opened", "automation_post", "PR opened"]);
  assert.match(lines[0].metadata.text, /^acme\/api#118 opened for AUT-[12] Task [12]$/);
  assert.equal(asks().length, 2);
  assert.ok(asks().every((ask) => ask.recipientUserIds[0] === t.ada.id), "the project lead hears");

  // Unassign and take out of the project.
  const undo = await rule(t, { name: "Undo", trigger: "TASK_ASSIGNED", actions: [{ type: "assign", to: { kind: "nobody" } }, { type: "moveToProject", projectId: null }] });
  await change(other.id, { assigneeId: t.sam.id }, member(t.owner));
  await settle(t);
  const undone = await reload(other.id);
  assert.deepEqual([undone.assigneeId, undone.projectId], [null, null]);
  assert.equal((await runsOf(undo.id)).at(-1).detail, "Unassigned it · Took it out of its project");
  await api(t.owner.id).automation.setEnabled({ workspaceId: t.ws.id, automationId: undo.id, enabled: false });

  // The decision's owner gets the task, and hears when the decision is delivered.
  const decision = await decided(t);
  await prisma.decision.update({ where: { id: decision.id }, data: { ownerId: t.sam.id } });
  await rule(t, { name: "Owner takes it", trigger: "TASK_CREATED", conditions: [{ type: "hasDecision", value: true }, { type: "assignee", op: "isEmpty" }], actions: [{ type: "assign", to: { kind: "decisionOwner" } }] });
  const deliveredRule = await rule(t, { name: "Review outcome", trigger: "DECISION_DELIVERED", conditions: [{ type: "decisionType", value: "GENERAL" }], actions: [{ type: "notify", who: { kind: "decisionOwner" }, message: "All work for {decision} is done." }] });
  const serving = await makeTask(t, { decisionId: decision.id });
  await created(t, serving);
  await settle(t);
  assert.equal((await reload(serving.id)).assigneeId, t.sam.id);
  queued.length = 0;
  await change(serving.id, { status: "DONE" }, member(t.sam));
  await settle(t);
  assert.deepEqual((await runsOf(deliveredRule.id)).map((run) => [run.subjectLabel, run.outcome]), [[`Decision ${decision.number}`, "DONE"]]);
  const ownerAsk = asks().find((ask) => ask.automationId === deliveredRule.id);
  assert.deepEqual([ownerAsk.recipientUserIds, ownerAsk.decisionId, ownerAsk.taskId], [[t.sam.id], decision.id, null]);
  assert.match(ownerAsk.message, new RegExp(`^All work for Decision ${decision.number}: Use Postgres for search\\? \\w+ is done\\.$`));
  const [job] = await planAutomationNotify(ownerAsk);
  assert.equal(job.metadata.decisionId, decision.id);

  // Follow-ups on decide: every line becomes a task (before the delivery row, a reasoned failure).
  const followUps = await rule(t, { name: "Follow-ups", trigger: "DECISION_FINALIZED", actions: [{ type: "createFollowUpTasks" }] });
  const withLines = await decided(t, { followUp: "- Write the migration\n- Update the docs" });
  await settle(t);
  const [run] = await runsOf(followUps.id);
  assert.equal(run.subjectLabel, `Decision ${withLines.number}`);
  if (run.outcome === "FAILED") {
    assert.match(run.detail, /aren't available yet/);
  } else {
    assert.equal(run.outcome, "DONE");
    assert.equal(await prisma.task.count({ where: { decisionId: withLines.id } }), 2);
  }
});

test("two rules that trigger each other stop at depth 3 (FR-67, NFR-10)", async () => {
  const t = await team();
  const forward = await rule(t, { name: "Forward", trigger: "TASK_STATUS_CHANGED", conditions: [{ type: "statusChange", from: null, to: "IN_PROGRESS" }], actions: [{ type: "setStatus", value: "IN_REVIEW" }] });
  const back = await rule(t, { name: "Back", trigger: "TASK_STATUS_CHANGED", conditions: [{ type: "statusChange", from: null, to: "IN_REVIEW" }], actions: [{ type: "setStatus", value: "IN_PROGRESS" }] });
  const task = await makeTask(t);
  await change(task.id, { status: "IN_PROGRESS" }, member(t.ada));
  await settle(t);

  const events = await prisma.workEvent.findMany({ where: { workspaceId: t.ws.id, kind: "TASK_STATUS_CHANGED" }, orderBy: { id: "asc" } });
  assert.deepEqual(events.map((row) => row.depth), [0, 1, 2, 3], "the change at depth 3 is recorded but triggers nothing");
  assert.ok(events.every((row) => row.processedAt));
  assert.deepEqual(events.slice(1).map((row) => row.ruleId), [forward.id, back.id, forward.id]);
  assert.equal((await runsOf(forward.id)).length, 2);
  assert.equal((await runsOf(back.id)).length, 1);
  assert.equal((await reload(task.id)).status, "IN_REVIEW");
  assert.equal((await processWorkEvents(t.ws.id)).processed, 0);
});

test("over 300 actions in an hour, runs are Skipped and managers hear once (FR-67)", async () => {
  const t = await team();
  const seed = await rule(t, { name: "Seed", trigger: "TASK_CREATED", actions: [{ type: "setPriority", value: "LOW" }] }, false);
  await prisma.automationRun.create({ data: { automationId: seed.id, workspaceId: t.ws.id, eventId: 1n, subjectLabel: "seed", outcome: "DONE", actionCount: 300 } });
  const busy = await rule(t, { name: "Busy", trigger: "TASK_CREATED", actions: [{ type: "setPriority", value: "HIGH" }] });
  const first = await makeTask(t);
  const second = await makeTask(t);
  await created(t, first);
  await created(t, second);
  await settle(t);

  assert.deepEqual((await runsOf(busy.id)).map((run) => [run.outcome, run.detail]), [["SKIPPED", HOURLY_LIMIT_DETAIL], ["SKIPPED", HOURLY_LIMIT_DETAIL]]);
  assert.equal((await reload(first.id)).priority, "NONE");
  const notices = asks();
  assert.equal(notices.length, 1, "one notice for the hour");
  assert.deepEqual([notices[0].recipientUserIds, notices[0].message], [[t.owner.id], "Automations paused for this hour: 300 actions ran. They resume on their own."]);
  const [job] = await planAutomationNotify(notices[0]);
  assert.equal(job.message, "Automations paused for this hour: 300 actions ran. They resume on their own.");
  assert.equal(job.metadata.automationId, busy.id);
});

test("references that went away fail with reasons; 5 failures in a row turn a rule off and tell managers (FR-67)", async () => {
  const t = await team();
  const project = await prisma.project.create({ data: { workspaceId: t.ws.id, name: "Old project", createdByLabel: "Olu Owner" } });
  const archived = await channel(t);
  const toProject = await rule(t, { name: "To project", trigger: "TASK_CREATED", actions: [{ type: "setPriority", value: "HIGH" }, { type: "moveToProject", projectId: project.id }] });
  const toSam = await rule(t, { name: "To Sam", trigger: "TASK_CREATED", actions: [{ type: "assign", to: { kind: "member", userId: t.sam.id } }] });
  const post = await rule(t, { name: "Post", trigger: "TASK_CREATED", actions: [{ type: "postInChannel", conversationId: archived.id, message: "New {task}" }] });

  await prisma.project.delete({ where: { id: project.id } });
  await prisma.conversation.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
  await api(t.sam.id).workspace.leave({ workspaceId: t.ws.id });

  const tasks = [];
  for (let index = 0; index < 5; index += 1) {
    const task = await makeTask(t);
    tasks.push(task);
    await created(t, task);
  }
  await settle(t);

  const reasons = async (automationId) => [...new Set((await runsOf(automationId)).map((run) => `${run.outcome}: ${run.detail}`))];
  assert.deepEqual(await reasons(toProject.id), ["FAILED: The project this rule moves tasks to was deleted."]);
  assert.deepEqual(await reasons(toSam.id), ["FAILED: The member this rule assigns to is no longer in the workspace."]);
  assert.deepEqual(await reasons(post.id), [`FAILED: #${archived.name} is archived.`]);
  assert.equal((await runsOf(toProject.id)).length, 5);
  // A failed run keeps none of its changes: the first action's priority rolled back.
  assert.ok((await Promise.all(tasks.map((task) => reload(task.id)))).every((task) => task.priority === "NONE"));
  assert.equal(await prisma.message.count({ where: { conversationId: archived.id } }), 0);

  const off = await prisma.automation.findUniqueOrThrow({ where: { id: toProject.id } });
  assert.deepEqual([off.enabled, off.failureStreak, off.lastError], [false, 5, "The project this rule moves tasks to was deleted."]);
  const disabled = await prisma.activityEvent.findMany({ where: { subjectId: toProject.id, kind: "AUTOMATION_DISABLED" } });
  assert.deepEqual(disabled.map((row) => [row.actorUserId, row.actorLabel, row.summary.name]), [[null, "Commons", "To project"]]);
  const offNotice = asks().find((ask) => ask.automationId === toProject.id);
  assert.deepEqual(offNotice.recipientUserIds, [t.owner.id]);
  assert.equal(offNotice.message, "Commons automation · To project: This rule was turned off after 5 failed runs. Last error: The project this rule moves tasks to was deleted.");

  // The rule explains what's wrong, and cannot be turned on until edited.
  const view = await api(t.owner.id).automation.get({ workspaceId: t.ws.id, automationId: toProject.id });
  assert.deepEqual(view.problems, ["A project this rule uses was deleted."]);
  await expectCode(api(t.owner.id).automation.setEnabled({ workspaceId: t.ws.id, automationId: toProject.id, enabled: true }), "BAD_REQUEST", /project this rule uses was deleted/);
  assert.deepEqual((await api(t.owner.id).automation.get({ workspaceId: t.ws.id, automationId: toSam.id })).problems, ["Sam Okoro is no longer in the workspace."]);
});

test("the overdue step writes TASK_OVERDUE once per task per due date, in the assignee's zone, and rules react (FR-63, NFR-11)", async () => {
  const t = await team();
  await prisma.userPreference.upsert({ where: { userId: t.sam.id }, create: { userId: t.sam.id, timeZone: "Pacific/Kiritimati" }, update: { timeZone: "Pacific/Kiritimati" } });
  await prisma.userPreference.upsert({ where: { userId: t.ada.id }, create: { userId: t.ada.id, timeZone: "America/Los_Angeles" }, update: { timeZone: "America/Los_Angeles" } });
  const day = (value) => new Date(`${value}T00:00:00.000Z`);
  const late = await makeTask(t, { dueOn: day("2031-01-09") });
  const today = await makeTask(t, { dueOn: day("2031-01-10") });
  const ahead = await makeTask(t, { dueOn: day("2031-01-10"), assigneeId: t.sam.id });
  const behind = await makeTask(t, { dueOn: day("2031-01-09"), assigneeId: t.ada.id });
  await makeTask(t, { dueOn: day("2031-01-01"), status: "DONE" });
  const overdueRule = await rule(t, { name: "Overdue", trigger: "TASK_OVERDUE", actions: [{ type: "setPriority", value: "URGENT" }] });
  const overdueOf = async () => (await prisma.workEvent.findMany({ where: { workspaceId: t.ws.id, kind: "TASK_OVERDUE" } })).map((row) => row.taskIds[0]).sort();
  const deadline = () => Date.now() + 30_000;

  // 05:00 UTC: Los Angeles is still on the 9th; Kiritimati is on the 10th.
  await overdueEvents(new Date("2031-01-10T05:00:00.000Z"), deadline());
  assert.deepEqual(await overdueOf(), [late.id]);
  // 12:00 UTC: Kiritimati is on the 11th, Los Angeles on the 10th.
  await overdueEvents(new Date("2031-01-10T12:00:00.000Z"), deadline());
  assert.deepEqual(await overdueOf(), [late.id, ahead.id, behind.id].sort());
  // Again: nothing new.
  await overdueEvents(new Date("2031-01-10T12:00:00.000Z"), deadline());
  assert.equal((await overdueOf()).length, 3);
  assert.ok(!(await overdueOf()).includes(today.id));
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: late.id } })).overdueEventFor.toISOString(), day("2031-01-09").toISOString());
  const written = await prisma.workEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, kind: "TASK_OVERDUE", taskIds: { has: late.id } } });
  assert.deepEqual([written.depth, written.actorId, written.payload.dueOn], [0, null, "2031-01-09"]);

  await settle(t);
  assert.equal((await reload(late.id)).priority, "URGENT");
  assert.equal((await runsOf(overdueRule.id)).length, 3);

  // A new due date can become overdue again.
  await prisma.task.update({ where: { id: late.id }, data: { dueOn: day("2031-01-08") } });
  await overdueEvents(new Date("2031-01-10T12:00:00.000Z"), deadline());
  assert.equal((await overdueOf()).filter((id) => id === late.id).length, 2);
});
