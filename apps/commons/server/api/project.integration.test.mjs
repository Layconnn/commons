import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Work, row 5: projects and boards (H5 TDD, test plan; FRD FR-29 to FR-37,
// FR-76, NFR-4, NFR-7) against a real database: project create, limits,
// decisions, list progress and overdue counts, status changes and their
// activity, completion with each open-task choice, deletion that keeps the
// tasks (with history), permissions; the board's grouping and filters; moves
// that set the grouped field and a fractional position between neighbours,
// concurrent moves to the same spot, live notices; project search; and the
// 500-card board timing.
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
const { setWorkSchedulerForTests } = jiti("../work/events.ts");
const { positionBetween } = jiti("../../lib/pages/order.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options.jobId });

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
setWorkSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `project-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pj_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `pj-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return { ws, owner, ada, sam, outsider, discussion };
}

// Tasks stored the way the task service stores them: a number, and a
// position after the workspace's last.
async function makeTask(t, extra = {}) {
  return prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    const last = await tx.task.findFirst({ where: { workspaceId: t.ws.id }, orderBy: { position: "desc" }, select: { position: true } });
    return tx.task.create({
      data: { workspaceId: t.ws.id, number, title: `Task ${number}`, position: positionBetween(last?.position ?? null, null), createdById: t.ada.id, createdByLabel: "Ada Lovelace", ...extra },
    });
  });
}

async function decision(t, question = `Use Postgres for search? ${suffix().slice(0, 6)}`) {
  return api(t.ada.id).decision.create({ workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(), question });
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const columnOf = (board, value) => board.columns.find((column) => column.value === value);
const ids = (column) => column.cards.map((card) => card.id);

after(async () => {
  setLiveDriverForTests(undefined);
  setWorkSchedulerForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("members create projects with a lead, status, target date and decisions; one activity event and a live notice (FR-29, FR-76)", async () => {
  const t = await team();
  const other = await team("Beta");
  const first = await decision(t);
  const foreign = await decision(other);

  const { id } = await api(t.sam.id).project.create({
    workspaceId: t.ws.id, name: "  Search revamp  ", icon: "🔎", description: "Make **search** fast.",
    leadId: t.ada.id, status: "ACTIVE", targetDate: "2027-03-31", decisionIds: [first.id],
  });
  const row = await prisma.project.findUniqueOrThrow({ where: { id }, include: { decisions: true } });
  assert.equal(row.name, "Search revamp");
  assert.equal(row.createdById, t.sam.id);
  assert.equal(row.createdByLabel, "Sam Okoro");
  assert.equal(row.targetDate.toISOString(), "2027-03-31T00:00:00.000Z");
  assert.ok(row.startedAt, "starting Active sets startedAt");
  assert.equal(row.completedAt, null);
  assert.deepEqual(row.decisions.map((link) => link.decisionId), [first.id]);
  const events = await prisma.activityEvent.findMany({ where: { subjectId: id } });
  assert.deepEqual(events.map((event) => [event.kind, event.subjectType, event.summary.name]), [["PROJECT_CREATED", "PROJECT", "Search revamp"]]);
  assert.ok(published().some((notice) => notice.k === "project.changed" && notice.j === id && notice.w === t.ws.id));

  // Validation: the lead is a member, decisions are this workspace's, names are 1 to 80.
  await expectCode(api(t.sam.id).project.create({ workspaceId: t.ws.id, name: "X", leadId: t.outsider.id }), "BAD_REQUEST", /lead must be a member/);
  await expectCode(api(t.sam.id).project.create({ workspaceId: t.ws.id, name: "X", decisionIds: [foreign.id] }), "BAD_REQUEST", /decisions of this workspace/);
  await expectCode(api(t.sam.id).project.create({ workspaceId: t.ws.id, name: "x".repeat(81) }), "BAD_REQUEST");
  await expectCode(api(t.outsider.id).project.create({ workspaceId: t.ws.id, name: "Mine" }), "NOT_FOUND");
});

test("a workspace has at most 200 projects, and a project at most 10 decisions (FR-29)", async () => {
  const t = await team();
  await prisma.project.createMany({ data: Array.from({ length: 200 }, (_, index) => ({ workspaceId: t.ws.id, name: `P${index}`, createdByLabel: "Ada" })) });
  await expectCode(api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "One more" }), "CONFLICT", /up to 200 projects/);

  const u = await team("Gamma");
  const decisions = [];
  for (let index = 0; index < 11; index += 1) decisions.push(await decision(u, `Question ${index}?`));
  const { id } = await api(u.ada.id).project.create({ workspaceId: u.ws.id, name: "Ten", decisionIds: decisions.slice(0, 10).map((d) => d.id) });
  await expectCode(api(u.ada.id).project.setDecisions({ workspaceId: u.ws.id, projectId: id, decisionIds: decisions.map((d) => d.id) }), "BAD_REQUEST");
  // Replacing the set: one removed, one added, and a notice for the project.
  sent.length = 0;
  const next = [...decisions.slice(1, 10), decisions[10]].map((d) => d.id);
  assert.deepEqual(await api(u.sam.id).project.setDecisions({ workspaceId: u.ws.id, projectId: id, decisionIds: next }), { ok: true });
  const links = await prisma.projectDecision.findMany({ where: { projectId: id }, select: { decisionId: true } });
  assert.deepEqual(new Set(links.map((link) => link.decisionId)), new Set(next));
  assert.ok(published().some((notice) => notice.k === "project.changed" && notice.j === id));
});

test("the Projects list shows progress, overdue tasks and decisions, filtered and sorted (FR-30)", async () => {
  const t = await team();
  const served = await decision(t, "Ship search?");
  const planned = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Later", status: "PLANNED", targetDate: "2027-01-10" });
  const active = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Search", status: "ACTIVE", leadId: t.sam.id, decisionIds: [served.id] });
  const done = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Old", status: "COMPLETED" });
  const now = new Date();
  const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  await makeTask(t, { projectId: active.id, status: "DONE" });
  await makeTask(t, { projectId: active.id, status: "DONE" });
  await makeTask(t, { projectId: active.id, status: "TODO", dueOn: yesterday });
  await makeTask(t, { projectId: active.id, status: "CANCELED", dueOn: yesterday });
  await makeTask(t, { projectId: active.id, status: "DONE", dueOn: yesterday });

  const list = await api(t.sam.id).project.list({ workspaceId: t.ws.id });
  assert.deepEqual(list.map((project) => project.name), ["Search", "Later", "Old"]);
  const search = list[0];
  assert.deepEqual(search.progress, { done: 3, total: 4 });
  assert.equal(search.overdue, 1);
  assert.equal(search.lead.label, "Sam Okoro");
  assert.equal(search.lead.member, true);
  assert.deepEqual(search.decisions.map((d) => [d.id, d.question]), [[served.id, "Ship search?"]]);
  assert.equal(typeof search.decisions[0].number, "number");

  assert.deepEqual((await api(t.sam.id).project.list({ workspaceId: t.ws.id, statuses: ["PLANNED", "COMPLETED"] })).map((p) => p.id), [planned.id, done.id]);
  assert.deepEqual((await api(t.sam.id).project.list({ workspaceId: t.ws.id, leadId: t.sam.id })).map((p) => p.id), [active.id]);
  assert.deepEqual((await api(t.sam.id).project.list({ workspaceId: t.ws.id, leadId: "none" })).map((p) => p.id), [planned.id, done.id]);
  await expectCode(api(t.outsider.id).project.list({ workspaceId: t.ws.id }), "NOT_FOUND");

  // A deleted decision no longer shows.
  await prisma.decision.update({ where: { id: served.id }, data: { deletedAt: new Date() } });
  assert.deepEqual((await api(t.sam.id).project.get({ workspaceId: t.ws.id, projectId: active.id })).decisions, []);
});

test("a project page has counts by status, decision chips and who may delete (FR-31, FR-33)", async () => {
  const t = await team();
  const served = await decision(t);
  const { id } = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Search", decisionIds: [served.id] });
  await makeTask(t, { projectId: id, decisionId: served.id, status: "IN_PROGRESS" });
  await makeTask(t, { projectId: id, decisionId: served.id, status: "DONE" });
  await makeTask(t, { decisionId: served.id, status: "TODO" });

  const page = await api(t.ada.id).project.get({ workspaceId: t.ws.id, projectId: id });
  assert.equal(page.byStatus.IN_PROGRESS, 1);
  assert.equal(page.byStatus.DONE, 1);
  assert.deepEqual(page.decisionChips, [{ decisionId: served.id, total: 3, done: 1, canceled: 0, delivered: false }]);
  assert.deepEqual(page.viewer, { canEdit: true, canDelete: true });
  assert.deepEqual(page.createdBy, { id: t.ada.id, label: "Ada Lovelace" });
  assert.equal((await api(t.sam.id).project.get({ workspaceId: t.ws.id, projectId: id })).viewer.canDelete, false);
  assert.equal((await api(t.owner.id).project.get({ workspaceId: t.ws.id, projectId: id })).viewer.canDelete, true);
  await expectCode(api(t.outsider.id).project.get({ workspaceId: t.ws.id, projectId: id }), "NOT_FOUND");
  const other = await team("Beta");
  await expectCode(api(other.ada.id).project.get({ workspaceId: other.ws.id, projectId: id }), "NOT_FOUND");
});

test("editing a project: status changes are activity with from and to, dates follow the status, other edits only notify (FR-32, FR-76)", async () => {
  const t = await team();
  const { id } = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Search" });
  sent.length = 0;
  const renamed = await api(t.sam.id).project.update({ workspaceId: t.ws.id, projectId: id, name: "Search v2", targetDate: "2027-02-01", leadId: t.sam.id });
  assert.equal(renamed.name, "Search v2");
  assert.equal(renamed.lead.id, t.sam.id);
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: id, kind: "PROJECT_UPDATED" } }), 0, "field edits write no activity");
  assert.ok(published().some((notice) => notice.k === "project.changed" && notice.j === id && notice.by === t.sam.id));

  const activeNow = await api(t.sam.id).project.update({ workspaceId: t.ws.id, projectId: id, status: "ACTIVE" });
  assert.ok(activeNow.startedAt);
  const firstStart = activeNow.startedAt.getTime();
  await api(t.sam.id).project.update({ workspaceId: t.ws.id, projectId: id, status: "PAUSED" });
  const again = await api(t.sam.id).project.update({ workspaceId: t.ws.id, projectId: id, status: "ACTIVE" });
  assert.equal(again.startedAt.getTime(), firstStart, "startedAt is the first Active");
  const completed = await api(t.sam.id).project.update({ workspaceId: t.ws.id, projectId: id, status: "COMPLETED" });
  assert.ok(completed.completedAt);
  const reopened = await api(t.sam.id).project.update({ workspaceId: t.ws.id, projectId: id, status: "ACTIVE" });
  assert.equal(reopened.completedAt, null, "leaving Completed clears completedAt");

  const events = await prisma.activityEvent.findMany({ where: { subjectId: id, kind: "PROJECT_UPDATED" }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(events.map((event) => [event.summary.from, event.summary.to, event.summary.name]), [
    ["PLANNED", "ACTIVE", "Search v2"], ["ACTIVE", "PAUSED", "Search v2"], ["PAUSED", "ACTIVE", "Search v2"],
    ["ACTIVE", "COMPLETED", "Search v2"], ["COMPLETED", "ACTIVE", "Search v2"],
  ]);
  await expectCode(api(t.sam.id).project.update({ workspaceId: t.ws.id, projectId: id, leadId: t.outsider.id }), "BAD_REQUEST");
  await expectCode(api(t.outsider.id).project.update({ workspaceId: t.ws.id, projectId: id, name: "Mine" }), "NOT_FOUND");
});

test("completing with open tasks applies the choice in the same change: cancel, move or leave (FR-32, F8.3)", async () => {
  const t = await team();
  const served = await decision(t);
  const cancelMe = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Cancel" });
  const a = await makeTask(t, { projectId: cancelMe.id, status: "TODO" });
  const b = await makeTask(t, { projectId: cancelMe.id, status: "DONE", decisionId: served.id });
  const result = await api(t.sam.id).project.complete({ workspaceId: t.ws.id, projectId: cancelMe.id, openTasks: { action: "cancel" } });
  assert.equal(result.status, "COMPLETED");
  assert.ok(result.completedAt);
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: a.id } })).status, "CANCELED");
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: b.id } })).status, "DONE");
  const history = await prisma.taskEvent.findMany({ where: { taskId: a.id, field: "status" } });
  assert.deepEqual(history.map((event) => [event.fromValue, event.toValue, event.actorLabel]), [["TODO", "CANCELED", "Sam Okoro"]]);
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: cancelMe.id, kind: "PROJECT_UPDATED" } }), 1);

  const moveFrom = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "From", status: "ACTIVE" });
  const moveTo = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "To" });
  const c = await makeTask(t, { projectId: moveFrom.id, status: "IN_PROGRESS" });
  await expectCode(api(t.sam.id).project.complete({ workspaceId: t.ws.id, projectId: moveFrom.id, openTasks: { action: "move", projectId: moveFrom.id } }), "BAD_REQUEST");
  await api(t.sam.id).project.complete({ workspaceId: t.ws.id, projectId: moveFrom.id, openTasks: { action: "move", projectId: moveTo.id } });
  const moved = await prisma.task.findUniqueOrThrow({ where: { id: c.id } });
  assert.equal(moved.projectId, moveTo.id);
  assert.equal(moved.status, "IN_PROGRESS");
  assert.equal(await prisma.taskEvent.count({ where: { taskId: c.id, field: "project" } }), 1);

  const leave = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Leave" });
  const d = await makeTask(t, { projectId: leave.id, status: "TODO" });
  await api(t.sam.id).project.complete({ workspaceId: t.ws.id, projectId: leave.id });
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: d.id } })).status, "TODO");
  // Completing again changes nothing and writes no second event.
  await api(t.sam.id).project.complete({ workspaceId: t.ws.id, projectId: leave.id });
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: leave.id, kind: "PROJECT_UPDATED" } }), 1);
});

test("deleting a project: its creator or a manager; tasks stay with no project and say so in their history (FR-33)", async () => {
  const t = await team();
  const { id } = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Search" });
  const one = await makeTask(t, { projectId: id });
  const two = await makeTask(t, { projectId: id, status: "DONE" });
  await expectCode(api(t.sam.id).project.delete({ workspaceId: t.ws.id, projectId: id }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).project.delete({ workspaceId: t.ws.id, projectId: id }), "NOT_FOUND");
  sent.length = 0;
  assert.deepEqual(await api(t.ada.id).project.delete({ workspaceId: t.ws.id, projectId: id }), { ok: true });
  assert.equal(await prisma.project.count({ where: { id } }), 0);
  for (const task of [one, two]) {
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(row.projectId, null);
    const [event] = await prisma.taskEvent.findMany({ where: { taskId: task.id, field: "project" } });
    assert.deepEqual([event.fromValue, event.toValue, event.actorLabel], [{ id, name: "Search" }, null, "Ada Lovelace"]);
  }
  assert.ok(published().some((notice) => notice.k === "project.changed" && notice.j === id));
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.w === t.ws.id));

  // A manager deletes anyone's project.
  const theirs = await api(t.sam.id).project.create({ workspaceId: t.ws.id, name: "Sam's" });
  await api(t.owner.id).project.delete({ workspaceId: t.ws.id, projectId: theirs.id });
  assert.equal(await prisma.project.count({ where: { id: theirs.id } }), 0);
});

test("the board groups tasks by status, assignee or priority in manual order, with the F2 filters (FR-35)", async () => {
  const t = await team();
  const project = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Search" });
  const a = await makeTask(t, { status: "TODO", priority: "HIGH", assigneeId: t.ada.id, projectId: project.id });
  const b = await makeTask(t, { status: "TODO", priority: "LOW" });
  const c = await makeTask(t, { status: "IN_PROGRESS", priority: "HIGH", assigneeId: t.sam.id, projectId: project.id });
  const d = await makeTask(t, { status: "CANCELED" });

  const byStatus = await api(t.sam.id).task.board({ workspaceId: t.ws.id });
  assert.equal(byStatus.group, "status");
  assert.deepEqual(byStatus.columns.map((column) => column.value), ["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"]);
  assert.deepEqual(byStatus.columns.map((column) => column.label), ["Backlog", "Todo", "In progress", "In review", "Done"]);
  assert.deepEqual(ids(columnOf(byStatus, "TODO")), [a.id, b.id]);
  assert.equal(columnOf(byStatus, "TODO").count, 2);
  assert.equal(byStatus.truncated, false);
  const card = columnOf(byStatus, "TODO").cards[0];
  assert.match(card.key, /^[A-Z][A-Z0-9]{1,4}-\d+$/);
  assert.equal(card.assignee.label, "Ada Lovelace");
  assert.equal(card.project.name, "Search");

  const withCanceled = await api(t.sam.id).task.board({ workspaceId: t.ws.id, showCanceled: true });
  assert.deepEqual(ids(columnOf(withCanceled, "CANCELED")), [d.id]);

  const byAssignee = await api(t.sam.id).task.board({ workspaceId: t.ws.id, group: "assignee" });
  assert.deepEqual(byAssignee.columns.map((column) => column.label), ["Ada Lovelace", "Olu Owner", "Sam Okoro", "No one"]);
  assert.deepEqual(ids(columnOf(byAssignee, null)), [b.id]);

  const byPriority = await api(t.sam.id).task.board({ workspaceId: t.ws.id, group: "priority" });
  assert.deepEqual(byPriority.columns.map((column) => column.value), ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"]);
  assert.deepEqual(ids(columnOf(byPriority, "HIGH")), [a.id, c.id]);

  const inProject = await api(t.sam.id).task.board({ workspaceId: t.ws.id, filters: { project: project.id } });
  assert.deepEqual(inProject.columns.flatMap(ids), [a.id, c.id]);
  const mine = await api(t.sam.id).task.board({ workspaceId: t.ws.id, filters: { assignee: "me" } });
  assert.deepEqual(mine.columns.flatMap(ids), [c.id]);
  const byKey = await api(t.sam.id).task.board({ workspaceId: t.ws.id, filters: { query: card.key } });
  assert.deepEqual(byKey.columns.flatMap(ids), [a.id]);
  await expectCode(api(t.outsider.id).task.board({ workspaceId: t.ws.id }), "NOT_FOUND");
});

test("a move sets the grouped field with history and a position between the new neighbours; a reorder changes only the moved task (FR-35, FR-37)", async () => {
  const t = await team();
  const a = await makeTask(t, { status: "TODO" });
  const b = await makeTask(t, { status: "TODO" });
  const c = await makeTask(t, { status: "IN_PROGRESS" });
  const before = await prisma.task.findMany({ where: { workspaceId: t.ws.id }, select: { id: true, position: true } });

  sent.length = 0;
  // a goes to In progress, after c.
  await api(t.sam.id).task.move({ workspaceId: t.ws.id, taskId: a.id, status: "IN_PROGRESS", beforeId: c.id, afterId: null });
  let board = await api(t.sam.id).task.board({ workspaceId: t.ws.id });
  assert.deepEqual(ids(columnOf(board, "IN_PROGRESS")), [c.id, a.id]);
  const moved = await prisma.task.findUniqueOrThrow({ where: { id: a.id } });
  assert.equal(moved.status, "IN_PROGRESS");
  assert.ok(moved.startedAt, "status timestamps come from applyTaskChanges");
  const history = await prisma.taskEvent.findMany({ where: { taskId: a.id } });
  assert.deepEqual(history.map((event) => [event.field, event.fromValue, event.toValue, event.actorLabel]), [["status", "TODO", "IN_PROGRESS", "Sam Okoro"]]);
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.i === a.id && notice.by === t.sam.id));

  // Reorder only: a goes before c. No history, but a notice, and nobody else moves.
  sent.length = 0;
  await api(t.ada.id).task.move({ workspaceId: t.ws.id, taskId: a.id, beforeId: null, afterId: c.id });
  board = await api(t.sam.id).task.board({ workspaceId: t.ws.id });
  assert.deepEqual(ids(columnOf(board, "IN_PROGRESS")), [a.id, c.id]);
  assert.equal(await prisma.taskEvent.count({ where: { taskId: a.id } }), 1);
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.i === a.id));
  const after = await prisma.task.findMany({ where: { workspaceId: t.ws.id, id: { not: a.id } }, select: { id: true, position: true } });
  for (const row of after) assert.equal(row.position, before.find((candidate) => candidate.id === row.id).position, "other tasks keep their position");

  // Assignee and priority boards move their own field; neighbours from another workspace are ignored.
  await api(t.sam.id).task.move({ workspaceId: t.ws.id, taskId: b.id, assigneeId: t.sam.id });
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: b.id } })).assigneeId, t.sam.id);
  await api(t.sam.id).task.move({ workspaceId: t.ws.id, taskId: b.id, priority: "URGENT" });
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: b.id } })).priority, "URGENT");
  await expectCode(api(t.sam.id).task.move({ workspaceId: t.ws.id, taskId: b.id, assigneeId: t.outsider.id }), "BAD_REQUEST");
  await expectCode(api(t.sam.id).task.move({ workspaceId: t.ws.id, taskId: b.id, status: "DONE", priority: "LOW" }), "BAD_REQUEST");
  const other = await team("Beta");
  const foreign = await makeTask(other);
  await api(t.sam.id).task.move({ workspaceId: t.ws.id, taskId: b.id, beforeId: foreign.id, afterId: null });
  await expectCode(api(t.outsider.id).task.move({ workspaceId: t.ws.id, taskId: b.id, status: "DONE" }), "NOT_FOUND");
  await expectCode(api(other.ada.id).task.move({ workspaceId: other.ws.id, taskId: b.id, status: "DONE" }), "NOT_FOUND");
});

test("two members dropping cards at the same spot at once both land, in the same order for both (FR-37)", async () => {
  const t = await team();
  const top = await makeTask(t, { status: "TODO" });
  const bottom = await makeTask(t, { status: "TODO" });
  const x = await makeTask(t, { status: "BACKLOG" });
  const y = await makeTask(t, { status: "BACKLOG" });
  await Promise.all([
    api(t.ada.id).task.move({ workspaceId: t.ws.id, taskId: x.id, status: "TODO", beforeId: top.id, afterId: bottom.id }),
    api(t.sam.id).task.move({ workspaceId: t.ws.id, taskId: y.id, status: "TODO", beforeId: top.id, afterId: bottom.id }),
  ]);
  const [forAda, forSam] = await Promise.all([api(t.ada.id).task.board({ workspaceId: t.ws.id }), api(t.sam.id).task.board({ workspaceId: t.ws.id })]);
  const order = ids(columnOf(forAda, "TODO"));
  assert.deepEqual(order, ids(columnOf(forSam, "TODO")));
  assert.equal(order.length, 4);
  assert.equal(order[0], top.id);
  assert.equal(order[3], bottom.id);
  assert.deepEqual(new Set(order.slice(1, 3)), new Set([x.id, y.id]));
  const positions = await prisma.task.findMany({ where: { workspaceId: t.ws.id }, select: { position: true } });
  assert.equal(new Set(positions.map((row) => row.position)).size, positions.length, "no two tasks share a position");
});

test("projects are searchable by name and description, only in the searcher's workspaces (FR-30, Security)", async () => {
  const t = await team();
  const word = `zebra${suffix().slice(0, 6)}`;
  const { id } = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: `Search ${word}`, description: "Faster ranking" });
  const found = await api(t.sam.id).search.query({ query: word, types: ["PROJECT"] });
  assert.deepEqual(found.items.map((item) => [item.type, item.id, item.title]), [["PROJECT", id, `Search ${word}`]]);
  assert.equal((await api(t.outsider.id).search.query({ query: word })).items.length, 0);
});

test("task.board with 500 cards stays under 300 ms p95 (NFR-4)", async () => {
  const t = await team();
  const project = await api(t.ada.id).project.create({ workspaceId: t.ws.id, name: "Big" });
  const served = await decision(t);
  const statuses = ["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"];
  const people = [t.ada.id, t.sam.id, null];
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { taskPrefix: "BIG", taskCounter: 520 } });
  await prisma.task.createMany({ data: Array.from({ length: 520 }, (_, index) => ({
    workspaceId: t.ws.id, number: index + 1, title: `Card ${index}`, position: `5${String(index).padStart(4, "0")}`,
    status: statuses[index % 5], priority: index % 2 ? "HIGH" : "NONE", assigneeId: people[index % 3],
    projectId: index % 4 ? project.id : null, decisionId: index % 3 ? served.id : null, createdByLabel: "Ada",
  })) });
  const caller = api(t.sam.id);
  const first = await caller.task.board({ workspaceId: t.ws.id });
  assert.equal(first.truncated, true);
  assert.equal(first.columns.reduce((sum, column) => sum + column.cards.length, 0), 500);
  assert.equal(first.columns.reduce((sum, column) => sum + column.count, 0), 520, "counts cover the whole filter");
  assert.ok(first.columns.some((column) => column.more));
  const timings = [];
  for (let run = 0; run < 20; run += 1) {
    const started = performance.now();
    await caller.task.board({ workspaceId: t.ws.id, group: run % 2 ? "assignee" : "status" });
    timings.push(performance.now() - started);
  }
  timings.sort((a, b) => a - b);
  const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
  assert.ok(p95 < 300, `task.board p95 was ${p95.toFixed(1)} ms`);
});
