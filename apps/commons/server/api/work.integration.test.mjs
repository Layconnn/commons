import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Work, row 1 (H5 TDD, test plan; FRD FR-2, FR-4, FR-23, FR-71, FR-76,
// FR-79, NFR-1, NFR-7, NFR-11) against a real database: decision numbers
// (service, trigger and constraints), task numbering under concurrency and
// the first prefix, applyTaskChanges (validation, status timestamps, history,
// work events, no-ops), delivery set and cleared once, the work-event outbox
// (written with its change, processed once by two processors, retried),
// leaving a workspace, the migration's CHECKs, the decided-no-plan filter,
// github.status without the App, the stub routers and the work sweep.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
// CI has no GitHub App: every GitHub App variable stays unset (NFR-12).
for (const name of ["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "GITHUB_APP_PRIVATE_KEY", "GITHUB_WEBHOOK_SECRET"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { nextTaskNumber, nextDecisionNumber } = jiti("../work/numbering.ts");
const { applyTaskChanges, TASK_WRITE_SELECT } = jiti("../work/task-write.ts");
const { deliveryCounts, recomputeDelivery } = jiti("../work/delivery.ts");
const { WORK_EVENT_HANDLERS, processWorkEvents, recordWorkEvent, setWorkSchedulerForTests } = jiti("../work/events.ts");
const { requireTask, canDeleteTask } = jiti("../work/work.access.ts");
const { runWorkSweep } = jiti("../work/sweep.ts");
const { getGitHubClient, setGitHubClientForTests } = jiti("../github/client.ts");
const { FakeGitHubClient } = jiti("../github/fake-client.ts");
const { githubConfigured } = jiti("../github/config.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (name, payload, options) => { queued.push({ name, payload }); return { id: options.jobId }; };

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
// Processing after the response is collected, not run: tests process explicitly.
const scheduled = [];
setWorkSchedulerForTests((workspaceId) => { scheduled.push(workspaceId); });
beforeEach(() => { sent.length = 0; queued.length = 0; scheduled.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `work-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `wk_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `wk-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return { ws, owner, ada, sam, outsider, discussion };
}

const member = (who) => ({ kind: "member", userId: who.id, label: who.name });

// Tasks written the way row 2's service will: a number and the first prefix
// in the same transaction as the insert.
async function makeTask(t, extra = {}) {
  return prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    return tx.task.create({
      data: { workspaceId: t.ws.id, number, title: `Task ${number}`, position: String(1000 + number), createdById: t.ada.id, createdByLabel: "Ada Lovelace", ...extra },
      select: { ...TASK_WRITE_SELECT, createdById: true },
    });
  });
}

const change = (task, changes, actor, options) => prisma.$transaction((tx) => applyTaskChanges(tx, task, changes, actor, options));
const reload = (id) => prisma.task.findUniqueOrThrow({ where: { id }, select: TASK_WRITE_SELECT });

// A decided decision (finalized by the owner, a manager).
async function decided(t, overrides = {}) {
  const created = await api(t.ada.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question: `Use Postgres for search? ${suffix().slice(0, 6)}`, outcome: "Use PostgreSQL", rationale: "One database to run",
    ...overrides,
  });
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version });
  return prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

after(async () => {
  setLiveDriverForTests(undefined);
  setWorkSchedulerForTests(null);
  setGitHubClientForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("decisions are numbered per workspace by the service and by the database, and every row keeps one (FR-71, NFR-1)", async () => {
  const t = await team();
  const other = await team("Beta");
  const first = await api(t.ada.id).decision.create({ workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(), question: "First?" });
  const second = await api(t.ada.id).decision.create({ workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(), question: "Second?" });
  const elsewhere = await api(other.ada.id).decision.create({ workspaceId: other.ws.id, sourceDiscussionId: other.discussion.id, idempotencyKey: randomUUID(), question: "Elsewhere?" });
  const numberOf = async (id) => (await prisma.decision.findUniqueOrThrow({ where: { id }, select: { number: true } })).number;
  assert.equal(await numberOf(first.id), 1);
  assert.equal(await numberOf(second.id), 2);
  assert.equal(await numberOf(elsewhere.id), 1, "numbers are per workspace");

  // A row written without a number (older code, scripts, other suites) takes the next one.
  const direct = await prisma.decision.create({ data: { workspaceId: t.ws.id, createdById: t.ada.id, createdByLabel: "Ada", question: "Direct?", sourceDiscussionTitle: "Search", idempotencyKey: suffix() } });
  assert.equal(direct.number, 3);
  const many = await prisma.decision.createManyAndReturn({
    data: [1, 2, 3].map((n) => ({ workspaceId: t.ws.id, createdById: t.ada.id, createdByLabel: "Ada", question: `Bulk ${n}?`, sourceDiscussionTitle: "Search", idempotencyKey: suffix() })),
    select: { number: true },
  });
  assert.deepEqual(many.map((row) => row.number).sort(), [4, 5, 6]);
  assert.equal((await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id }, select: { decisionCounter: true } })).decisionCounter, 6);
  assert.equal(await prisma.$transaction((tx) => nextDecisionNumber(tx, t.ws.id)), 7);

  // Every row has a number, unique in its workspace (migration CHECK and unique index).
  await assert.rejects(prisma.decision.update({ where: { id: first.id }, data: { number: null } }));
  await assert.rejects(prisma.decision.update({ where: { id: second.id }, data: { number: 1 } }), (error) => error.code === "P2002");
  assert.equal(await prisma.decision.count({ where: { number: null } }), 0, "no decision anywhere lacks a number");
});

test("task numbers never repeat or skip under 20 parallel creates, and the first sets the prefix (FR-2)", async () => {
  const t = await team("Acme Platform");
  assert.equal((await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id }, select: { taskPrefix: true } })).taskPrefix, null, "no prefix before the first task");
  const tasks = await Promise.all(Array.from({ length: 20 }, () => makeTask(t)));
  assert.deepEqual(tasks.map((task) => task.number).sort((a, b) => a - b), Array.from({ length: 20 }, (_, index) => index + 1));
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id }, select: { taskPrefix: true, taskCounter: true } });
  assert.deepEqual(workspace, { taskPrefix: "ACM", taskCounter: 20 });

  // A rolled-back create gives its number back.
  await assert.rejects(prisma.$transaction(async (tx) => {
    await nextTaskNumber(tx, t.ws.id);
    throw new Error("rolled back");
  }));
  assert.equal((await makeTask(t)).number, 21);

  // A deleted task's number is not reused.
  await prisma.task.delete({ where: { id: tasks[0].id } });
  assert.equal((await makeTask(t)).number, 22);
});

test("tasks resolve by id or key with aliases, only for members (FR-2, NFR-7)", async () => {
  const t = await team("Commons");
  const task = await makeTask(t);
  assert.equal((await requireTask(prisma, t.sam.id, { taskId: task.id })).task.id, task.id);
  assert.equal((await requireTask(prisma, t.sam.id, { workspaceId: t.ws.id, key: "com-1" })).task.id, task.id);
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { taskPrefix: "CMS", taskPrefixAliases: ["COM"] } });
  assert.equal((await requireTask(prisma, t.sam.id, { key: "COM-1" })).task.id, task.id, "an old prefix still resolves");
  assert.equal((await requireTask(prisma, t.sam.id, { key: "CMS-1" })).prefix, "CMS");
  await expectCode(requireTask(prisma, t.sam.id, { workspaceId: t.ws.id, key: "CMS-99" }), "NOT_FOUND", /Task CMS-99 not found/);
  await expectCode(requireTask(prisma, t.outsider.id, { taskId: task.id }), "NOT_FOUND");
  await expectCode(requireTask(prisma, t.outsider.id, { key: "CMS-1" }), "NOT_FOUND");
  const role = (await requireTask(prisma, t.sam.id, { taskId: task.id })).role;
  assert.equal(canDeleteTask(role, task, t.sam.id), false);
  assert.equal(canDeleteTask(role, task, t.ada.id), true, "the creator may delete");
  assert.equal(canDeleteTask("ADMIN", task, t.sam.id), true, "a manager may delete");
});

test("applyTaskChanges checks values, sets status timestamps, writes history and work events, and skips no-ops (FR-3, FR-4, FR-16)", async () => {
  const t = await team();
  const other = await team("Elsewhere");
  const foreignProject = await prisma.project.create({ data: { workspaceId: other.ws.id, name: "Theirs", createdByLabel: "Ada" } });
  let task = await makeTask(t);

  await expectCode(change(task, { assigneeId: t.outsider.id }, member(t.ada)), "BAD_REQUEST", /member of this workspace/);
  await expectCode(change(task, { projectId: foreignProject.id }, member(t.ada)), "BAD_REQUEST");
  await expectCode(change(task, { estimate: 4 }, member(t.ada)), "BAD_REQUEST");
  const done = await prisma.cycle.create({ data: { workspaceId: t.ws.id, number: 1, startsAt: new Date("2026-01-01"), endsAt: new Date("2026-01-15"), completedAt: new Date("2026-01-15") } });
  await expectCode(change(task, { cycleId: done.id }, member(t.ada)), "BAD_REQUEST", /current or an upcoming cycle/);

  // Started on first In progress; In review keeps it; Done sets completedAt.
  const started = await withLiveChanges(() => change(task, { status: "IN_PROGRESS", assigneeId: t.sam.id, priority: "HIGH", dueOn: new Date("2027-02-01T00:00:00Z") }, member(t.ada)));
  assert.deepEqual(started.changed.sort(), ["assigneeId", "dueOn", "priority", "status"]);
  task = await reload(task.id);
  assert.ok(task.startedAt);
  const startedAt = task.startedAt;
  task = (await change(task, { status: "IN_REVIEW" }, member(t.ada))).task;
  assert.equal(task.startedAt.getTime(), startedAt.getTime());
  task = (await change(task, { status: "DONE" }, member(t.sam))).task;
  assert.ok(task.completedAt);
  assert.equal(task.canceledAt, null);
  // Leaving Done clears completedAt; Canceled sets canceledAt; back to Todo clears it.
  task = (await change(task, { status: "CANCELED" }, member(t.sam))).task;
  assert.equal(task.completedAt, null);
  assert.ok(task.canceledAt);
  task = (await change(task, { status: "TODO" }, member(t.sam))).task;
  assert.equal(task.canceledAt, null);
  assert.equal(task.startedAt.getTime(), startedAt.getTime(), "startedAt is the first time only");

  // A change to the current value writes nothing.
  const before = await prisma.taskEvent.count({ where: { taskId: task.id } });
  const noop = await change(task, { status: "TODO", priority: "HIGH", dueOn: new Date("2027-02-01T00:00:00Z") }, member(t.sam));
  assert.deepEqual(noop.changed, []);
  assert.equal(await prisma.taskEvent.count({ where: { taskId: task.id } }), before);

  const history = await prisma.taskEvent.findMany({ where: { taskId: task.id }, orderBy: [{ createdAt: "asc" }, { field: "asc" }] });
  const assigned = history.find((event) => event.field === "assignee");
  assert.deepEqual(assigned.toValue, { id: t.sam.id, label: "Sam Okoro" });
  assert.equal(assigned.actorLabel, "Ada Lovelace");
  assert.deepEqual(history.find((event) => event.field === "due").toValue, "2027-02-01");
  assert.deepEqual(history.filter((event) => event.field === "status").map((event) => [event.fromValue, event.toValue]), [
    ["TODO", "IN_PROGRESS"], ["IN_PROGRESS", "IN_REVIEW"], ["IN_REVIEW", "DONE"], ["DONE", "CANCELED"], ["CANCELED", "TODO"],
  ]);

  // Work events: one TASK_STATUS_CHANGED per status change with from and to, TASK_ASSIGNED on assignment.
  const events = await prisma.workEvent.findMany({ where: { workspaceId: t.ws.id }, orderBy: { id: "asc" } });
  assert.deepEqual(events.filter((event) => event.kind === "TASK_STATUS_CHANGED").map((event) => [event.payload.from, event.payload.to]), [
    ["TODO", "IN_PROGRESS"], ["IN_PROGRESS", "IN_REVIEW"], ["IN_REVIEW", "DONE"], ["DONE", "CANCELED"], ["CANCELED", "TODO"],
  ]);
  const assignedEvent = events.find((event) => event.kind === "TASK_ASSIGNED");
  assert.deepEqual([assignedEvent.taskIds, assignedEvent.payload.to, assignedEvent.actorId, assignedEvent.depth], [[task.id], t.sam.id, t.ada.id, 0]);
  assert.ok(scheduled.includes(t.ws.id), "processing is asked for after the response");

  // TASK_COMPLETED on entering Done only (FR-4, FR-76).
  assert.deepEqual((await prisma.activityEvent.findMany({ where: { subjectId: task.id } })).map((event) => event.kind), ["TASK_COMPLETED"]);
  // Notices: task.changed for the workspace, tasks.mine for the assignee.
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.i === task.id && notice.by === t.ada.id && notice.channel === `ws:${t.ws.id}`));
  assert.ok(published().some((notice) => notice.k === "tasks.mine" && notice.channel === `user:${t.sam.id}`));
});

test("rule changes carry depth and no by; a rolled-back change leaves no work event (FR-67, FR-70, NFR-11)", async () => {
  const t = await team();
  const task = await makeTask(t);
  const rule = { kind: "rule", ruleId: "c000000000000000000000rule", label: "Commons automation · Start", depth: 2 };
  await withLiveChanges(() => change(task, { status: "IN_PROGRESS" }, rule));
  const event = await prisma.workEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, kind: "TASK_STATUS_CHANGED" } });
  assert.deepEqual([event.depth, event.ruleId, event.actorId], [2, rule.ruleId, null]);
  const line = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, field: "status" } });
  assert.deepEqual([line.actorLabel, line.ruleId, line.actorId], ["Commons automation · Start", rule.ruleId, null]);
  assert.ok(published().filter((notice) => notice.k === "task.changed").every((notice) => !notice.by));

  const count = await prisma.workEvent.count({ where: { workspaceId: t.ws.id } });
  await assert.rejects(prisma.$transaction(async (tx) => {
    await applyTaskChanges(tx, await tx.task.findUniqueOrThrow({ where: { id: task.id }, select: TASK_WRITE_SELECT }), { status: "DONE" }, rule);
    throw new Error("rolled back");
  }));
  assert.equal(await prisma.workEvent.count({ where: { workspaceId: t.ws.id } }), count, "the event went with its change");
  assert.equal((await reload(task.id)).status, "IN_PROGRESS");
});

test("a decision is delivered once when its last task is done, and cleared without a notice when one reopens (FR-23)", async () => {
  const t = await team();
  const decision = await decided(t, { ownerId: t.sam.id });
  const [a, b, c] = await Promise.all([makeTask(t), makeTask(t), makeTask(t)]);
  for (const task of [a, b, c]) await change(task, { decisionId: decision.id }, member(t.ada));
  assert.equal((await deliveryCounts(prisma, [decision.id])).get(decision.id).total, 3);

  await change(await reload(a.id), { status: "DONE" }, member(t.ada));
  await change(await reload(b.id), { status: "CANCELED" }, member(t.ada));
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).deliveredAt, null, "one task is still open");

  const lastTask = await reload(c.id);
  const last = await withLiveChanges(() => change(lastTask, { status: "DONE" }, member(t.ada)));
  assert.deepEqual(last.delivery, [{ decisionId: decision.id, change: "delivered" }]);
  const delivered = await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } });
  assert.ok(delivered.deliveredAt);
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: decision.id, kind: "DECISION_DELIVERED" } }), 1);
  assert.ok(published().some((notice) => notice.k === "decision.edited" && notice.x === decision.id), "the decision's views refresh");
  const deliveredEvent = await prisma.workEvent.findFirstOrThrow({ where: { decisionId: decision.id, kind: "DECISION_DELIVERED" } });
  assert.equal(deliveredEvent.payload.deliveredAt, delivered.deliveredAt.toISOString());

  // Processing the event asks for the owner's notification, once.
  queued.length = 0;
  await processWorkEvents(t.ws.id);
  const asks = queued.filter((job) => job.payload.kind === "decision_delivered");
  assert.equal(asks.length, 1);
  assert.deepEqual([asks[0].payload.decisionId, asks[0].payload.actorUserId], [decision.id, t.ada.id]);
  queued.length = 0;
  await processWorkEvents(t.ws.id);
  assert.equal(queued.filter((job) => job.payload.kind === "decision_delivered").length, 0, "processed once");

  // Recomputing again changes nothing; reopening clears it without a new activity or notification.
  assert.equal(await prisma.$transaction((tx) => recomputeDelivery(tx, decision.id, member(t.ada))), null);
  const reopened = await change(await reload(a.id), { status: "IN_PROGRESS" }, member(t.ada));
  assert.deepEqual(reopened.delivery, [{ decisionId: decision.id, change: "cleared" }]);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).deliveredAt, null);
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: decision.id, kind: "DECISION_DELIVERED" } }), 1);
  assert.equal(await prisma.workEvent.count({ where: { decisionId: decision.id, kind: "DECISION_DELIVERED" } }), 1);

  // A new open task also clears it; moving a task between decisions recomputes both.
  await change(await reload(a.id), { status: "DONE" }, member(t.ada));
  assert.ok((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).deliveredAt);
  const other = await decided(t);
  const moved = await change(await reload(a.id), { decisionId: other.id }, member(t.ada));
  // The first decision still has a Done and a Canceled task: still delivered.
  assert.deepEqual(moved.delivery, [{ decisionId: other.id, change: "delivered" }]);
  assert.ok((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).deliveredAt);
});

test("proposals are never delivered, finalizing delivers done work, and a replaced decision keeps its state (FR-23)", async () => {
  const t = await team();
  const proposal = await api(t.ada.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(), question: "Ship it?", outcome: "Yes", rationale: "Ready",
  });
  const task = await makeTask(t, { decisionId: proposal.id });
  await change(task, { status: "DONE" }, member(t.ada));
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: proposal.id } })).deliveredAt, null);
  const fresh = await prisma.decision.findUniqueOrThrow({ where: { id: proposal.id } });
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: proposal.id, expectedVersion: fresh.version });
  assert.ok((await prisma.decision.findUniqueOrThrow({ where: { id: proposal.id } })).deliveredAt, "finalizing delivers work already done");
  const kinds = (await prisma.workEvent.findMany({ where: { decisionId: proposal.id }, orderBy: { id: "asc" } })).map((event) => event.kind);
  assert.ok(kinds.includes("DECISION_FINALIZED") && kinds.includes("DECISION_DELIVERED"));

  const replacement = await decided(t);
  const old = await prisma.decision.findUniqueOrThrow({ where: { id: proposal.id } });
  const next = await prisma.decision.findUniqueOrThrow({ where: { id: replacement.id } });
  await api(t.owner.id).decision.supersede({
    workspaceId: t.ws.id, oldDecisionId: old.id, replacementDecisionId: next.id,
    expectedOldVersion: old.version, expectedReplacementVersion: next.version, reason: "A better plan came along",
  });
  const superseded = await prisma.workEvent.findFirstOrThrow({ where: { decisionId: old.id, kind: "DECISION_SUPERSEDED" } });
  assert.equal(superseded.payload.replacementDecisionId, next.id);
  await change(await reload(task.id), { status: "TODO" }, member(t.ada));
  assert.ok((await prisma.decision.findUniqueOrThrow({ where: { id: old.id } })).deliveredAt, "a replaced decision keeps what it had");
});

test("two processors take each work event once; a failing handler is retried and given up after 5 tries (NFR-11)", async () => {
  const t = await team();
  const seen = [];
  let failing = false;
  const handler = { name: "test", handle: async (event) => {
    if (event.workspaceId !== t.ws.id) return;
    if (failing) throw new Error("handler failed");
    await new Promise((resolve) => setTimeout(resolve, 5));
    seen.push(String(event.id));
  } };
  WORK_EVENT_HANDLERS.push(handler);
  try {
    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < 30; i += 1) await recordWorkEvent(tx, { workspaceId: t.ws.id, kind: "TASK_CREATED", taskIds: [`t${i}`] });
    });
    const [one, two] = await Promise.all([processWorkEvents(t.ws.id), processWorkEvents(t.ws.id)]);
    assert.equal(one.processed + two.processed, 30);
    assert.equal(seen.length, 30);
    assert.equal(new Set(seen).size, 30, "no event twice");
    assert.equal(await prisma.workEvent.count({ where: { workspaceId: t.ws.id, processedAt: null } }), 0);

    failing = true;
    const id = await prisma.$transaction((tx) => recordWorkEvent(tx, { workspaceId: t.ws.id, kind: "CYCLE_ENDED" }));
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const report = await processWorkEvents(t.ws.id);
      assert.equal(report.failed, 1, `attempt ${attempt}`);
      const row = await prisma.workEvent.findUniqueOrThrow({ where: { id } });
      assert.equal(row.attempts, attempt);
      assert.equal(Boolean(row.processedAt), attempt === 5, "given up after the fifth");
    }
    assert.deepEqual(await processWorkEvents(t.ws.id), { done: true, processed: 0, failed: 0 });
  } finally {
    WORK_EVENT_HANDLERS.splice(WORK_EVENT_HANDLERS.indexOf(handler), 1);
  }
});

test("leaving or being removed unassigns open tasks and clears project leads; closed tasks keep them (FR-79)", async () => {
  const t = await team();
  const open = await makeTask(t, { assigneeId: t.sam.id });
  const closed = await makeTask(t, { assigneeId: t.sam.id, status: "DONE" });
  const project = await prisma.project.create({ data: { workspaceId: t.ws.id, name: "Search", leadId: t.sam.id, createdByLabel: "Ada" } });
  await withLiveChanges(() => api(t.sam.id).workspace.leave({ workspaceId: t.ws.id }));
  assert.equal((await reload(open.id)).assigneeId, null);
  assert.equal((await reload(closed.id)).assigneeId, t.sam.id);
  assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).leadId, null);
  const line = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: open.id } });
  assert.deepEqual([line.field, line.actorLabel, line.fromValue.id], ["unassigned_left", "Commons", t.sam.id]);
  assert.ok(published().some((notice) => notice.k === "project.changed" && notice.j === project.id));
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.i === open.id && !notice.by));

  const other = await makeTask(t, { assigneeId: t.ada.id });
  await api(t.owner.id).workspace.removeMember({ workspaceId: t.ws.id, userId: t.ada.id });
  assert.equal((await reload(other.id)).assigneeId, null);
});

test("the migration's CHECKs hold work data to the FRD's limits (NFR-1)", async () => {
  const t = await team();
  const task = await makeTask(t);
  const raw = (sql) => prisma.$executeRawUnsafe(sql);
  await assert.rejects(prisma.task.update({ where: { id: task.id }, data: { title: "" } }));
  await assert.rejects(prisma.task.update({ where: { id: task.id }, data: { estimate: 4 } }));
  await assert.rejects(prisma.task.update({ where: { id: task.id }, data: { sourceKind: "ACTION_ITEM" } }));
  await prisma.task.update({ where: { id: task.id }, data: { sourceKind: "ACTION_ITEM", sourcePageId: "page1", sourcePageBlockId: "b1" } });
  await assert.rejects(makeTask(t, { sourceKind: "ACTION_ITEM", sourcePageId: "page1", sourcePageBlockId: "b1" }), (error) => error.code === "P2002", "one task per action item");
  await assert.rejects(raw(`UPDATE "Workspace" SET "taskPrefix" = 'c' WHERE "id" = '${t.ws.id}'`));
  await assert.rejects(raw(`UPDATE "Workspace" SET "cycleWeeks" = 5 WHERE "id" = '${t.ws.id}'`));
  await assert.rejects(prisma.project.create({ data: { workspaceId: t.ws.id, name: " ", createdByLabel: "Ada" } }));
  await assert.rejects(prisma.gitHubLink.create({ data: { workspaceId: t.ws.id, kind: "PULL_REQUEST", origin: "MANUAL", repoFullName: "acme/web", number: 1, url: "u" } }));
  await assert.rejects(prisma.gitHubLink.create({ data: { workspaceId: t.ws.id, taskId: task.id, kind: "COMMIT", origin: "MANUAL", repoFullName: "acme/web", number: 1, url: "u" } }));
  await prisma.gitHubLink.create({ data: { workspaceId: t.ws.id, taskId: task.id, kind: "PULL_REQUEST", origin: "MANUAL", repoFullName: "acme/web", number: 7, url: "u" } });
  await assert.rejects(prisma.gitHubLink.create({ data: { workspaceId: t.ws.id, taskId: task.id, kind: "PULL_REQUEST", origin: "WEBHOOK", repoFullName: "acme/web", number: 7, url: "u" } }), (error) => error.code === "P2002", "no duplicate link");
  await assert.rejects(prisma.automation.create({ data: { workspaceId: t.ws.id, name: "", trigger: "TASK_CREATED", actions: [], position: "1", createdByLabel: "Ada" } }));
  // Search finds tasks by title and description (generated vector).
  await prisma.task.update({ where: { id: task.id }, data: { title: "Add search index", description: "Use tsvector" } });
  const found = await prisma.$queryRaw`SELECT "id" FROM "Task" WHERE "searchVector" @@ to_tsquery('simple', 'tsvector') AND "id" = ${task.id}`;
  assert.equal(found.length, 1);
});

test("Decided, no plan lists decided decisions over a week old with no task, not Policies (FR-24)", async () => {
  const t = await team();
  const old = await decided(t);
  const policy = await decided(t, { type: "POLICY", outcome: "No deploys on Friday", templateFields: { scope: "Everyone", rule: "No deploys on Friday" }, rationale: undefined });
  const planned = await decided(t);
  const fresh = await decided(t);
  const weekAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await prisma.decision.updateMany({ where: { id: { in: [old.id, policy.id, planned.id] } }, data: { decidedAt: weekAgo } });
  await makeTask(t, { decisionId: planned.id });
  const listed = await api(t.sam.id).decision.listByWorkspace({ workspaceId: t.ws.id, health: "decided-no-plan" });
  const ids = (listed.items ?? listed).map((item) => item.id);
  assert.ok(ids.includes(old.id));
  assert.ok(!ids.includes(policy.id) && !ids.includes(planned.id) && !ids.includes(fresh.id));
});

test("without the GitHub App, status says not configured and there is no client; stub routers say not yet (FR-47, NFR-12)", async () => {
  const t = await team();
  assert.equal(githubConfigured(), false);
  assert.equal(getGitHubClient(), null);
  const status = await api(t.sam.id).github.status({ workspaceId: t.ws.id });
  assert.deepEqual(status, { configured: false, connections: [], canManage: false });
  assert.equal((await api(t.owner.id).github.status({ workspaceId: t.ws.id })).canManage, true);
  await expectCode(api(t.outsider.id).github.status({ workspaceId: t.ws.id }), "NOT_FOUND");

  // A connection shows in status; the fake client stands in for GitHub in tests.
  const installation = await prisma.gitHubInstallation.create({ data: { installationId: BigInt(Date.now()), accountLogin: "acme", accountType: "Organization" } });
  await prisma.gitHubRepository.create({ data: { installationRef: installation.id, repoId: BigInt(Date.now()), fullName: "acme/web", isPrivate: true } });
  await prisma.gitHubConnection.create({ data: { workspaceId: t.ws.id, installationRef: installation.id, connectedByLabel: "Olu" } });
  const connected = await api(t.sam.id).github.status({ workspaceId: t.ws.id });
  assert.deepEqual(connected.connections.map((connection) => [connection.accountLogin, connection.repositoryCount, connection.suspended]), [["acme", 1, false]]);
  const fake = new FakeGitHubClient();
  setGitHubClientForTests(fake);
  assert.equal(getGitHubClient(), fake);
  setGitHubClientForTests(null);

  for (const call of [
    () => api(t.sam.id).task.get({ workspaceId: t.ws.id, key: "ACM-1" }),
    () => api(t.sam.id).task.list({ workspaceId: t.ws.id }),
    () => api(t.sam.id).taskComment.list({ workspaceId: t.ws.id, taskId: t.ws.id }),
    () => api(t.sam.id).delivery.chips({ workspaceId: t.ws.id, decisionIds: [] }),
    () => api(t.sam.id).project.list({ workspaceId: t.ws.id }),
    () => api(t.sam.id).cycle.list({ workspaceId: t.ws.id }),
    () => api(t.sam.id).github.connection({ workspaceId: t.ws.id }),
    () => api(t.sam.id).why.lookup({ text: "https://github.com/acme/web/pull/1" }),
    () => api(t.sam.id).automation.list({ workspaceId: t.ws.id }),
    () => api(t.sam.id).adr.publishStatus({ workspaceId: t.ws.id }),
  ]) await expectCode(call(), "SERVICE_UNAVAILABLE");
});

test("the work sweep processes leftover events, prunes old rows and runs its steps (NFR-11)", async () => {
  const t = await team();
  const seen = [];
  const handler = { name: "sweep-test", handle: async (event) => { if (event.workspaceId === t.ws.id) seen.push(event.kind); } };
  WORK_EVENT_HANDLERS.push(handler);
  try {
    const stale = await prisma.$transaction((tx) => recordWorkEvent(tx, { workspaceId: t.ws.id, kind: "TASK_OVERDUE" }));
    await prisma.workEvent.update({ where: { id: stale }, data: { createdAt: new Date(Date.now() - 60_000) } });
    const fresh = await prisma.$transaction((tx) => recordWorkEvent(tx, { workspaceId: t.ws.id, kind: "TASK_CREATED" }));
    const old = await prisma.workEvent.create({ data: { workspaceId: t.ws.id, kind: "TASK_ASSIGNED", processedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) } });
    const delivery = await prisma.gitHubDelivery.create({ data: { id: `d-${suffix()}`, event: "push", receivedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } });

    const report = await runWorkSweep(new Date(), Date.now() + 30_000);
    assert.equal(report.done, true);
    assert.deepEqual(Object.keys(report.steps), ["tasksDue", "runCycles", "overdueEvents"]);
    assert.ok(seen.includes("TASK_OVERDUE"), "a leftover event is processed");
    assert.ok(!seen.includes("TASK_CREATED"), "a fresh one is left to its request");
    assert.ok((await prisma.workEvent.findUniqueOrThrow({ where: { id: stale } })).processedAt);
    assert.equal((await prisma.workEvent.findUniqueOrThrow({ where: { id: fresh } })).processedAt, null);
    assert.equal(await prisma.workEvent.count({ where: { id: old.id } }), 0);
    assert.equal(await prisma.gitHubDelivery.count({ where: { id: delivery.id } }), 0);
    // Safe to repeat.
    assert.equal((await runWorkSweep(new Date(), Date.now() + 30_000)).done, true);
  } finally {
    WORK_EVENT_HANDLERS.splice(WORK_EVENT_HANDLERS.indexOf(handler), 1);
  }
});
