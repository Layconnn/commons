import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Work: tasks, row 2 (H5 TDD, test plan; FRD FR-1 to FR-13, FR-17, FR-76,
// NFR-4, NFR-7) against a real database: creation with its activity and
// work event, keys and the first prefix, prefix changes and aliases (refused
// when another workspace on the GitHub installation uses it), field edits
// and conflicts, deletion rules, the list's tabs, filters, grouping, sorts
// and cursor, saved views on page TASKS, My tasks with action items and
// private pages, assignment, mention and due notifications once each (fixed
// clock, zones), Needs you, search by key and alias, live notices, the
// decision picker, and the seeded 5,000-task timing.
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
const { processWorkEvents, setWorkSchedulerForTests } = jiti("../work/events.ts");
const { tasksDue } = jiti("../work/sweep-steps/tasks-due.ts");
const { planNotificationDeliveries } = jiti("../services/notification.service.ts");
const { homeService } = jiti("../services/home.service.ts");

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
setWorkSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const events = (kind) => queued.map((entry) => entry.payload).filter((payload) => payload?.kind === kind);
const DAY = 24 * 60 * 60 * 1000;
const today = () => new Date(new Date().toISOString().slice(0, 10));
const isoDay = (offset) => new Date(today().getTime() + offset * DAY).toISOString().slice(0, 10);

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `task-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `tk_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `tk-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return { ws, owner, ada, sam, outsider, discussion };
}

const create = (who, t, input = {}) => api(who.id).task.create({ workspaceId: t.ws.id, title: `Task ${suffix().slice(0, 6)}`, ...input });

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

async function decided(t) {
  const created = await api(t.ada.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question: `Use Postgres for search? ${suffix().slice(0, 6)}`, outcome: "Use PostgreSQL", rationale: "One database to run",
  });
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version });
  return prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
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

test("a member creates a task: next number, the first prefix, defaults, activity and work event in one transaction (FR-1, FR-2, FR-76)", async () => {
  const t = await team();
  const decision = await decided(t);
  const first = await create(t.ada, t, { title: "Add the search index" });
  assert.equal(first.key, "ACM-1");
  assert.equal(first.number, 1);
  const task = await prisma.task.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(task.status, "TODO");
  assert.equal(task.priority, "NONE");
  assert.equal(task.createdById, t.ada.id);
  assert.equal(task.createdByLabel, "Ada Lovelace");
  assert.equal((await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id } })).taskPrefix, "ACM");

  // The context's status, the fields given, and the decision it serves.
  const second = await create(t.sam, t, { title: "Write the migration", status: "BACKLOG", priority: "HIGH", estimate: 3, assigneeId: t.ada.id, dueOn: isoDay(2), decisionId: decision.id });
  assert.equal(second.key, "ACM-2");
  const row = await prisma.task.findUniqueOrThrow({ where: { id: second.id } });
  assert.deepEqual([row.status, row.priority, row.estimate, row.assigneeId, row.dueOn.toISOString().slice(0, 10), row.decisionId], ["BACKLOG", "HIGH", 3, t.ada.id, isoDay(2), decision.id]);

  const activity = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, kind: "TASK_CREATED" }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(activity.map((event) => event.summary.key), ["ACM-1", "ACM-2"]);
  assert.equal(activity[1].summary.decisionId, decision.id);
  assert.equal("description" in activity[1].summary, false);
  const workEvents = await prisma.workEvent.findMany({ where: { workspaceId: t.ws.id, kind: "TASK_CREATED" }, orderBy: { id: "asc" } });
  assert.deepEqual(workEvents.map((event) => event.taskIds[0]), [first.id, second.id]);
  assert.equal(workEvents[1].payload.assigneeId, t.ada.id);
  const history = await prisma.taskEvent.findMany({ where: { taskId: second.id } });
  assert.deepEqual(history.map((event) => event.field), ["created"]);

  // An open task on a decided decision: nothing delivered.
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).deliveredAt, null);

  // Pressing Create twice makes one task.
  const key = randomUUID();
  const once = await create(t.ada, t, { title: "Once", idempotencyKey: key });
  const twice = await create(t.ada, t, { title: "Once", idempotencyKey: key });
  assert.equal(once.id, twice.id);

  // Live: the task's notice for the workspace and the assignee's own list.
  const notices = published();
  assert.ok(notices.some((notice) => notice.k === "task.changed" && notice.i === second.id && notice.x === decision.id));
  assert.ok(notices.some((notice) => notice.k === "tasks.mine" && notice.u === t.ada.id));

  // Outsiders, a title too long, an assignee from elsewhere.
  await expectCode(create(t.outsider, t), "NOT_FOUND");
  await expectCode(create(t.ada, t, { title: "x".repeat(201) }), "BAD_REQUEST");
  await expectCode(create(t.ada, t, { assigneeId: t.outsider.id }), "BAD_REQUEST", /member/);
});

test("edits write one history line per field; stale title edits conflict; numbers are never reused after a delete (FR-3, FR-9)", async () => {
  const t = await team();
  const created = await create(t.ada, t, { title: "Draft" });
  const detail = await api(t.ada.id).task.get({ workspaceId: t.ws.id, key: created.key });
  assert.equal(detail.viewer.canDelete, true);
  assert.equal((await api(t.sam.id).task.get({ workspaceId: t.ws.id, taskId: created.id })).viewer.canDelete, false);
  const updated = await api(t.sam.id).task.update({ workspaceId: t.ws.id, taskId: created.id, title: "Final", expectedUpdatedAt: detail.updatedAt, priority: "URGENT", status: "IN_PROGRESS" });
  assert.equal(updated.title, "Final");
  assert.ok(updated.startedAt);
  const history = await api(t.ada.id).task.history({ workspaceId: t.ws.id, taskId: created.id });
  assert.deepEqual(history.items.map((item) => item.field).sort(), ["created", "priority", "status", "title"]);
  const status = history.items.find((item) => item.field === "status");
  assert.deepEqual([status.actor.label, status.actor.kind, status.from, status.to], ["Sam Okoro", "member", "TODO", "IN_PROGRESS"]);

  // A save from the version before Sam's edit is refused, not overwritten.
  await expectCode(api(t.ada.id).task.update({ workspaceId: t.ws.id, taskId: created.id, title: "Mine", expectedUpdatedAt: detail.updatedAt }), "CONFLICT");
  // Bulk: one field on several tasks.
  const other = await create(t.ada, t);
  const bulk = await api(t.ada.id).task.bulkUpdate({ workspaceId: t.ws.id, taskIds: [created.id, other.id], change: { field: "priority", value: "LOW" } });
  assert.equal(bulk.updated, 2);

  // Only the creator or a manager deletes; the number is never reused.
  await expectCode(api(t.sam.id).task.delete({ workspaceId: t.ws.id, taskId: created.id }), "FORBIDDEN");
  await api(t.ada.id).task.delete({ workspaceId: t.ws.id, taskId: created.id });
  assert.equal(await prisma.taskEvent.count({ where: { taskId: created.id } }), 0);
  const deleted = await prisma.activityEvent.findFirst({ where: { workspaceId: t.ws.id, kind: "TASK_DELETED", subjectId: created.id } });
  assert.equal(deleted.summary.key, created.key);
  await expectCode(api(t.ada.id).task.get({ workspaceId: t.ws.id, key: created.key }), "NOT_FOUND", /not found\. It may have been deleted/);
  const next = await create(t.ada, t);
  assert.equal(next.number, 3);
  await api(t.owner.id).task.delete({ workspaceId: t.ws.id, taskId: other.id });
});

test("managers change the prefix; old keys resolve as aliases; a prefix taken on the same GitHub installation is refused (FR-2, NFR-7)", async () => {
  const t = await team();
  const other = await team("Beta Works");
  const task = await create(t.ada, t);
  assert.equal(task.key, "ACM-1");
  await expectCode(api(t.ada.id).task.setPrefix({ workspaceId: t.ws.id, prefix: "PLAT" }), "FORBIDDEN");
  const info = await api(t.owner.id).task.setPrefix({ workspaceId: t.ws.id, prefix: "plat" });
  assert.deepEqual([info.prefix, info.aliases, info.canChange], ["PLAT", ["ACM"], true]);
  assert.equal((await api(t.ada.id).task.prefix({ workspaceId: t.ws.id })).canChange, false);
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.w === t.ws.id && !notice.i));

  // Old and new keys open the same task; new tasks use the new prefix.
  const byAlias = await api(t.sam.id).task.get({ workspaceId: t.ws.id, key: "acm-1" });
  const byKey = await api(t.sam.id).task.get({ workspaceId: t.ws.id, key: "PLAT-1" });
  assert.equal(byAlias.id, task.id);
  assert.equal(byKey.key, "PLAT-1");
  assert.equal((await create(t.ada, t)).key, "PLAT-2");
  await expectCode(api(t.outsider.id).task.get({ workspaceId: t.ws.id, key: "PLAT-1" }), "NOT_FOUND");

  // Both workspaces on one GitHub installation: the other's prefix is taken.
  const installation = await prisma.gitHubInstallation.create({ data: { installationId: BigInt(Date.now()), accountLogin: "acme", accountType: "Organization" } });
  await prisma.gitHubConnection.createMany({ data: [t.ws, other.ws].map((ws) => ({ workspaceId: ws.id, installationRef: installation.id, connectedByLabel: "Olu" })) });
  await create(other.ada, other);
  await expectCode(api(t.owner.id).task.setPrefix({ workspaceId: t.ws.id, prefix: "BET" }), "CONFLICT", /Another workspace connected to this GitHub account uses BET/);
  await prisma.gitHubInstallation.delete({ where: { id: installation.id } });
});

test("the list: tabs, filters, groups with counts, sorts and cursor pages (FR-5)", async () => {
  const t = await team();
  const decision = await decided(t);
  const a = await create(t.ada, t, { title: "Alpha index", status: "BACKLOG", priority: "LOW" });
  const b = await create(t.ada, t, { title: "Beta search", status: "TODO", priority: "URGENT", assigneeId: t.ada.id, dueOn: isoDay(-1), decisionId: decision.id });
  const c = await create(t.ada, t, { title: "Gamma docs", status: "IN_PROGRESS", priority: "HIGH", assigneeId: t.sam.id, dueOn: isoDay(3) });
  const d = await create(t.ada, t, { title: "Delta release", status: "DONE", priority: "NONE" });
  const list = (input = {}) => api(t.ada.id).task.list({ workspaceId: t.ws.id, ...input });
  const ids = (result) => result.items.map((item) => item.id);

  assert.deepEqual(ids(await list()), [a.id, b.id, c.id, d.id]);
  assert.deepEqual(ids(await list({ tab: "active" })), [b.id, c.id]);
  assert.deepEqual(ids(await list({ tab: "backlog" })), [a.id]);
  assert.deepEqual(ids(await list({ filters: { assignee: "me" } })), [b.id]);
  assert.deepEqual(ids(await list({ filters: { assignee: "none" } })), [a.id, d.id]);
  assert.deepEqual(ids(await list({ filters: { priorities: ["URGENT", "HIGH"] } })), [b.id, c.id]);
  assert.deepEqual(ids(await list({ filters: { decision: decision.id } })), [b.id]);
  assert.deepEqual(ids(await list({ filters: { decision: "none", statuses: ["BACKLOG", "DONE"] } })), [a.id, d.id]);
  assert.deepEqual(ids(await list({ filters: { due: "overdue" } })), [b.id]);
  assert.deepEqual(ids(await list({ filters: { due: "week" } })), [c.id]);
  assert.deepEqual(ids(await list({ filters: { query: "search" } })), [b.id]);

  // Group by priority: Urgent first, No priority last, with counts for the whole filter.
  const byPriority = await list({ group: "priority" });
  assert.deepEqual(ids(byPriority), [b.id, c.id, a.id, d.id]);
  assert.deepEqual(byPriority.groups, [{ value: "URGENT", count: 1 }, { value: "HIGH", count: 1 }, { value: "LOW", count: 1 }, { value: "NONE", count: 1 }]);
  assert.deepEqual((await list()).groups.map((group) => group.value), ["BACKLOG", "TODO", "IN_PROGRESS", "DONE"]);
  // Sort by due date: dated first, then by priority.
  assert.deepEqual(ids(await list({ group: "none", sort: "due" })), [b.id, c.id, a.id, d.id]);
  const item = (await list({ filters: { assignee: "me" } })).items[0];
  assert.deepEqual([item.key, item.assignee.label, item.decision.number, item.decision.id], [b.key, "Ada Lovelace", decision.number, decision.id]);

  // Cursor pages of 2 cover every row once, in order.
  const first = await list({ take: 2 });
  const second = await list({ take: 2, cursor: first.nextCursor });
  assert.equal(second.nextCursor, null);
  assert.deepEqual([...ids(first), ...ids(second)], [a.id, b.id, c.id, d.id]);
  await expectCode(api(t.outsider.id).task.list({ workspaceId: t.ws.id }), "NOT_FOUND");
});

test("saved views keep the Tasks page's address and drop unknown parts (FR-7)", async () => {
  const t = await team();
  const query = "tab=active&status=TODO,IN_PROGRESS&assignee=me&group=priority&sort=due&layout=board&color=red";
  await api(t.ada.id).savedView.create({ workspaceId: t.ws.id, name: "My active work", page: "TASKS", query });
  const { views } = await api(t.ada.id).savedView.list({ workspaceId: t.ws.id });
  const view = views.find((entry) => entry.name === "My active work");
  assert.equal(view.page, "TASKS");
  assert.equal(view.query, "tab=active&status=TODO%2CIN_PROGRESS&assignee=me&group=priority&sort=due&layout=board");
  assert.ok(view.href.startsWith(`/workspace/${t.ws.id}/tasks?`));
});

test("My tasks: open tasks across workspaces and unconverted action items in readable pages, grouped by due date in my zone (FR-8)", async () => {
  const t = await team();
  const other = await team("Beta Works");
  await api(other.owner.id).workspace.addMember({ workspaceId: other.ws.id, userId: t.ada.id, role: "MEMBER" });
  await prisma.userPreference.upsert({ where: { userId: t.ada.id }, create: { userId: t.ada.id, timeZone: "UTC" }, update: { timeZone: "UTC" } });
  const overdue = await create(t.sam, t, { title: "Overdue one", assigneeId: t.ada.id, dueOn: isoDay(-2) });
  const dueToday = await create(other.owner, other, { title: "Today elsewhere", assigneeId: t.ada.id, dueOn: isoDay(0) });
  const undated = await create(t.sam, t, { title: "Someday", assigneeId: t.ada.id });
  const closed = await create(t.sam, t, { title: "Done already", assigneeId: t.ada.id, status: "DONE" });
  await create(t.sam, t, { title: "Sam's", assigneeId: t.sam.id });

  const page = (access, createdById) => prisma.page.create({ data: { workspaceId: t.ws.id, position: `a${suffix().slice(0, 6)}`, title: access === "PRIVATE" ? "Salary notes" : "Launch sync", access, createdById, createdByLabel: "x", ownerId: createdById } });
  const shared = await page("WORKSPACE", t.sam.id);
  const secret = await page("PRIVATE", t.sam.id);
  const item = await prisma.pageTask.create({ data: { workspaceId: t.ws.id, pageId: shared.id, blockId: "t1", text: "Book the venue", assigneeId: t.ada.id, dueOn: new Date(`${isoDay(3)}T00:00:00.000Z`) } });
  await prisma.pageTask.create({ data: { workspaceId: t.ws.id, pageId: secret.id, blockId: "t2", text: "Private thing", assigneeId: t.ada.id } });
  await prisma.pageTask.create({ data: { workspaceId: t.ws.id, pageId: shared.id, blockId: "t3", text: "Already a task", assigneeId: t.ada.id, taskId: undated.id } });

  const mine = await api(t.ada.id).task.mine({});
  const flat = mine.groups.map((group) => [group.group, group.items.map((entry) => (entry.kind === "task" ? entry.task.id : entry.actionItem.id))]);
  assert.deepEqual(flat, [["overdue", [overdue.id]], ["today", [dueToday.id]], ["week", [item.id]], ["none", [undated.id]]]);
  assert.equal(mine.groups.flatMap((group) => group.items).some((entry) => entry.kind === "task" && entry.task.id === closed.id), false);
  assert.equal(mine.groups[1].items[0].workspace.name, "Beta Works");

  // One workspace only, without action items.
  const only = await api(t.ada.id).task.mine({ workspaceId: other.ws.id, includeActionItems: false });
  assert.deepEqual(only.groups.map((group) => group.group), ["today"]);
});

test("assignment notifications once per assignment, never for yourself; mentions in a description (FR-10, FR-12)", async () => {
  const t = await team();
  const task = await create(t.ada, t, { title: "Hand over", assigneeId: t.sam.id, description: `Please check with @${t.owner.username} and @${t.ada.username}` });
  const mentions = events("task_mentions");
  assert.equal(mentions.length, 1);
  assert.deepEqual(mentions[0].userIds, [t.owner.id]);

  await processWorkEvents(t.ws.id);
  const assigned = events("task_assigned");
  assert.equal(assigned.length, 1);
  assert.deepEqual([assigned[0].assigneeId, assigned[0].actorUserId, assigned[0].actorLabel], [t.sam.id, t.ada.id, "Ada Lovelace"]);
  const deliveries = await planNotificationDeliveries(assigned[0]);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].type, "TASK_ASSIGNED");
  assert.equal(deliveries[0].taskId, task.id);
  assert.equal(deliveries[0].metadata.taskKey, task.key);
  assert.match(deliveries[0].message, /Ada Lovelace assigned you ACM-1: Hand over/);
  assert.match(deliveries[0].dedupeKey, new RegExp(`^task-assigned:${task.id}:${t.sam.id}:\\d+$`));

  // Back and forth: each assignment is announced; one reassigned away before planning is not.
  queued.length = 0;
  await api(t.ada.id).task.update({ workspaceId: t.ws.id, taskId: task.id, assigneeId: t.owner.id });
  await api(t.ada.id).task.update({ workspaceId: t.ws.id, taskId: task.id, assigneeId: t.sam.id });
  await processWorkEvents(t.ws.id);
  const again = events("task_assigned");
  assert.deepEqual(again.map((event) => event.assigneeId), [t.owner.id, t.sam.id]);
  assert.deepEqual(await planNotificationDeliveries(again[0]), []);
  // Within the same minute, Sam's second assignment has the first one's dedupe key.
  const keys = (await planNotificationDeliveries(again[1])).map((delivery) => delivery.dedupeKey);
  if (Math.floor(Date.parse(again[1].assignedAt) / 60_000) === Math.floor(Date.parse(assigned[0].assignedAt) / 60_000)) assert.deepEqual(keys, [deliveries[0].dedupeKey]);
  else assert.equal(keys.length, 1);

  // Processing again sends nothing new; assigning yourself tells nobody.
  queued.length = 0;
  await processWorkEvents(t.ws.id);
  await create(t.sam, t, { assigneeId: t.sam.id });
  await processWorkEvents(t.ws.id);
  assert.equal(events("task_assigned").length, 0);
});

test("due notifications: on the due day from 08:00 in the assignee's zone, once; Needs you lists due and overdue tasks (FR-11)", async () => {
  const t = await team();
  await prisma.userPreference.upsert({ where: { userId: t.sam.id }, create: { userId: t.sam.id, timeZone: "Asia/Tokyo" }, update: { timeZone: "Asia/Tokyo" } });
  // 2031-05-06 22:30 UTC is 07:30 on 7 May in Tokyo; 23:30 UTC is 08:30 there.
  const due = await create(t.ada, t, { title: "Ship it", assigneeId: t.sam.id, dueOn: "2031-05-07" });
  const unassigned = await create(t.ada, t, { title: "Nobody's", dueOn: "2031-05-07" });
  const far = Date.now() + 60_000;
  assert.equal((await tasksDue(new Date("2031-05-06T22:30:00Z"), far)).count, 0);
  assert.equal(events("task_due").length, 0);
  const run = await tasksDue(new Date("2031-05-06T23:30:00Z"), far);
  assert.equal(run.count, 1);
  const [event] = events("task_due");
  assert.deepEqual([event.taskId, event.assigneeId, event.day], [due.id, t.sam.id, "2031-05-07"]);
  const [delivery] = await planNotificationDeliveries(event);
  assert.deepEqual([delivery.type, delivery.dedupeKey, delivery.actorUserId], ["TASK_DUE", `task-due:${due.id}:2031-05-07`, null]);
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: due.id } })).dueNotifiedFor.toISOString().slice(0, 10), "2031-05-07");
  // Again: nothing new.
  queued.length = 0;
  assert.equal((await tasksDue(new Date("2031-05-07T01:00:00Z"), far)).count, 0);
  assert.equal(events("task_due").length, 0);
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: unassigned.id } })).dueNotifiedFor, null);
  // Closed since: not planned.
  await api(t.sam.id).task.update({ workspaceId: t.ws.id, taskId: due.id, status: "DONE" });
  assert.deepEqual(await planNotificationDeliveries(event), []);

  // Needs you: Sam's overdue and due-today tasks, not later, done or others' ones.
  await prisma.userPreference.update({ where: { userId: t.sam.id }, data: { timeZone: "UTC" } });
  const late = await create(t.ada, t, { title: "Late one", assigneeId: t.sam.id, dueOn: isoDay(-1) });
  const now = await create(t.ada, t, { title: "Now one", assigneeId: t.sam.id, dueOn: isoDay(0) });
  await create(t.ada, t, { title: "Later one", assigneeId: t.sam.id, dueOn: isoDay(4) });
  await create(t.ada, t, { title: "Ada's late", assigneeId: t.ada.id, dueOn: isoDay(-1) });
  const needs = await homeService.needsYou(t.sam.id, { all: true });
  const tasks = needs.items.filter((item) => item.kind === "TASK");
  assert.deepEqual(tasks.map((item) => item.taskId), [late.id, now.id]);
  assert.equal(tasks[0].taskKey, late.key);
  assert.match(tasks[0].excerpt, /Overdue by 1 day/);
  assert.match(tasks[1].excerpt, /Due today/);
  await api(t.sam.id).task.update({ workspaceId: t.ws.id, taskId: late.id, status: "DONE" });
  assert.equal((await homeService.needsYou(t.sam.id, { all: true })).items.filter((item) => item.kind === "TASK").length, 1);
});

test("search finds tasks by key (and old prefixes), title and description, only in the searcher's workspaces (FR-13)", async () => {
  const t = await team();
  const other = await team("Acme Elsewhere");
  const task = await create(t.ada, t, { title: "Rotate signing keys", description: "Move secrets to the vault" });
  await create(other.ada, other, { title: "Rotate signing keys elsewhere" });
  const search = (query) => api(t.sam.id).search.query({ query, types: ["TASK"] });
  const byKey = await search(task.key.toLowerCase());
  assert.deepEqual(byKey.items.map((item) => item.id), [task.id]);
  assert.deepEqual(byKey.items[0].task, { key: "ACM-1", status: "TODO" });
  const byWords = await search("rotate");
  assert.ok(byWords.items.length >= 1);
  assert.equal(byWords.items.every((item) => item.workspace.id === t.ws.id), true);
  assert.deepEqual((await search("vault")).items.map((item) => item.id), [task.id]);
  await api(t.owner.id).task.setPrefix({ workspaceId: t.ws.id, prefix: "SEC" });
  assert.deepEqual((await search("ACM-1")).items.map((item) => item.id), [task.id]);
  assert.equal((await search("SEC-1")).items[0].task.key, "SEC-1");
});

test("the decision picker finds decisions by number and words (FR-17)", async () => {
  const t = await team();
  const first = await decided(t);
  const options = await api(t.sam.id).task.decisionOptions({ workspaceId: t.ws.id, query: `D${first.number}` });
  assert.equal(options[0].id, first.id);
  assert.equal(options[0].status, "DECIDED");
  const words = await api(t.sam.id).task.decisionOptions({ workspaceId: t.ws.id, query: "postgres" });
  assert.ok(words.some((option) => option.id === first.id));
  await expectCode(api(t.outsider.id).task.decisionOptions({ workspaceId: t.ws.id, query: "" }), "NOT_FOUND");
});

test("the list stays fast with 5,000 tasks: 20 calls with three filters under 300 ms at p95 (NFR-4)", async () => {
  const t = await team();
  const statuses = ["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELED"];
  const priorities = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"];
  const rows = Array.from({ length: 5000 }, (_, index) => ({
    workspaceId: t.ws.id, number: index + 1, title: `Seeded task ${index + 1}`, position: String(100000 + index),
    status: statuses[index % statuses.length], priority: priorities[index % priorities.length],
    assigneeId: index % 3 === 0 ? t.ada.id : index % 3 === 1 ? t.sam.id : null,
    dueOn: index % 4 === 0 ? new Date(`${isoDay((index % 20) - 10)}T00:00:00.000Z`) : null,
    createdById: t.ada.id, createdByLabel: "Ada Lovelace",
  }));
  for (let start = 0; start < rows.length; start += 1000) await prisma.task.createMany({ data: rows.slice(start, start + 1000) });
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { taskCounter: 5000, taskPrefix: "ACM" } });
  await prisma.$executeRawUnsafe(`ANALYZE "Task"`);
  const caller = api(t.ada.id);
  const input = { workspaceId: t.ws.id, tab: "all", filters: { statuses: ["TODO", "IN_PROGRESS", "IN_REVIEW"], assignee: "me", priorities: ["URGENT", "HIGH", "MEDIUM"] }, group: "status", sort: "manual" };
  await caller.task.list(input);
  const times = [];
  for (let run = 0; run < 20; run += 1) {
    const started = performance.now();
    const result = await caller.task.list(input);
    times.push(performance.now() - started);
    assert.ok(result.items.length > 0);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.ceil(times.length * 0.95) - 1];
  assert.ok(p95 < 300, `task.list p95 ${p95.toFixed(1)} ms`);
  // Unfiltered, grouped by assignee: one page of 50 with counts for all 5,000.
  const all = await caller.task.list({ workspaceId: t.ws.id, group: "assignee" });
  assert.equal(all.items.length, 50);
  assert.equal(all.groups.reduce((sum, group) => sum + group.count, 0), 5000);
});
