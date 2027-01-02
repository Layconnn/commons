import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Work, row 3 (H5 TDD, test plan; FRD FR-12, FR-14 to FR-16, FR-77, NFR-7)
// against a real database: the comment lifecycle and its permissions (own
// edit and delete, managers delete any, outsiders see nothing), live notices,
// TASK_COMMENT to the assignee, the creator and earlier commenters once per
// task until read, TASK_MENTION once per new mention (never the author,
// never a non-member), a rule's comment with its history line, and history
// lines for member, rule, GitHub and Commons actors, newest first with a
// cursor.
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
const { withLiveChanges } = jiti("../live/publish.ts");
const { nextTaskNumber } = jiti("../work/numbering.ts");
const { applyTaskChanges, TASK_WRITE_SELECT } = jiti("../work/task-write.ts");
const { GITHUB_ACTOR, SYSTEM_ACTOR } = jiti("../work/actor.ts");
const { setWorkSchedulerForTests } = jiti("../work/events.ts");
const { taskCommentService } = jiti("../services/task-comment.service.ts");
const { notifyDescriptionMentions } = jiti("../services/task-mentions.ts");
const { planNotificationDeliveries } = jiti("../services/notification.service.ts");
const { deliverNotification } = jiti("../queue/notification.processor.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (name, payload, options) => { queued.push(payload); return { id: options.jobId }; };

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
setWorkSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `tc-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `tc_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, kim, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Kim Lee", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `tc-${suffix().slice(0, 20)}` });
  for (const who of [ada, sam, kim]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: who.id, role: "MEMBER" });
  return { ws, owner, ada, sam, kim, outsider };
}

// A task the way row 2's service writes one: created by Ada, assigned to Sam.
async function makeTask(t, extra = {}) {
  return prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    return tx.task.create({
      data: { workspaceId: t.ws.id, number, title: `Task ${number}`, position: String(1000 + number), createdById: t.ada.id, createdByLabel: "Ada Lovelace", assigneeId: t.sam.id, ...extra },
      select: { ...TASK_WRITE_SELECT, createdById: true },
    });
  });
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

// What the queue consumer would write for the work events queued so far.
async function deliverQueued() {
  const events = queued.splice(0).filter((payload) => payload.kind === "task_comment" || payload.kind === "task_mentions");
  const planned = [];
  for (const event of events) planned.push(...await planNotificationDeliveries(event));
  for (const delivery of planned) await deliverNotification(delivery);
  return planned;
}

const notes = (userId, taskId, type) => prisma.notification.findMany({ where: { recipientUserId: userId, taskId, ...(type ? { type } : {}) }, orderBy: { createdAt: "asc" } });

after(async () => {
  setLiveDriverForTests(undefined);
  setWorkSchedulerForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("comments: created, listed, edited by their author, deleted by the author or a manager, with live notices (FR-15, NFR-7)", async () => {
  const t = await team();
  const task = await makeTask(t);
  const input = { workspaceId: t.ws.id, taskId: task.id };

  const first = await api(t.kim.id).taskComment.create({ ...input, body: "  Looks **good**  " });
  assert.equal(first.body, "Looks **good**");
  assert.deepEqual(first.author, { id: t.kim.id, label: "Kim Lee", avatarKey: null, ruleId: null });
  assert.deepEqual(first.viewer, { canEdit: true, canDelete: true });
  await settle();
  assert.ok(published().some((notice) => notice.k === "task.comments" && notice.i === task.id && notice.w === t.ws.id && notice.by === t.kim.id && notice.channel === `ws:${t.ws.id}`));
  assert.ok(published().filter((notice) => notice.k === "task.comments").every((notice) => !("body" in notice)), "notices carry ids only");

  const second = await api(t.sam.id).taskComment.create({ ...input, body: "On it" });
  const asSam = await api(t.sam.id).taskComment.list(input);
  assert.deepEqual(asSam.map((comment) => comment.id), [first.id, second.id], "oldest first");
  assert.deepEqual(asSam.map((comment) => comment.viewer), [{ canEdit: false, canDelete: false }, { canEdit: true, canDelete: true }]);
  const asOwner = await api(t.owner.id).taskComment.list(input);
  assert.deepEqual(asOwner.map((comment) => comment.viewer), [{ canEdit: false, canDelete: true }, { canEdit: false, canDelete: true }], "managers delete any, edit none");

  // Edit: own only; "(edited)" from editedAt; the same text is a no-op.
  await expectCode(api(t.sam.id).taskComment.edit({ workspaceId: t.ws.id, commentId: first.id, body: "Hijacked" }), "FORBIDDEN");
  await expectCode(api(t.owner.id).taskComment.edit({ workspaceId: t.ws.id, commentId: first.id, body: "Hijacked" }), "FORBIDDEN");
  const edited = await api(t.kim.id).taskComment.edit({ workspaceId: t.ws.id, commentId: first.id, body: "Looks great" });
  assert.equal(edited.body, "Looks great");
  assert.ok(edited.editedAt);
  await settle();
  sent.length = 0;
  await api(t.kim.id).taskComment.edit({ workspaceId: t.ws.id, commentId: first.id, body: "Looks great" });
  await settle();
  assert.equal(published().filter((notice) => notice.k === "task.comments").length, 0, "an unchanged edit announces nothing");

  // Delete: a member cannot delete another's; a manager can; twice is a no-op.
  await expectCode(api(t.kim.id).taskComment.delete({ workspaceId: t.ws.id, commentId: second.id }), "FORBIDDEN");
  assert.deepEqual(await api(t.owner.id).taskComment.delete({ workspaceId: t.ws.id, commentId: second.id }), { ok: true });
  assert.deepEqual(await api(t.sam.id).taskComment.delete({ workspaceId: t.ws.id, commentId: second.id }), { ok: true });
  const afterDelete = await api(t.kim.id).taskComment.list(input);
  const gone = afterDelete.find((comment) => comment.id === second.id);
  assert.equal(gone.deleted, true);
  assert.equal(gone.body, "");
  assert.deepEqual(gone.viewer, { canEdit: false, canDelete: false });
  assert.equal((await prisma.taskComment.findUnique({ where: { id: second.id } })).body, "", "the text is gone from the database");
  await expectCode(api(t.sam.id).taskComment.edit({ workspaceId: t.ws.id, commentId: second.id, body: "Back" }), "NOT_FOUND", /deleted/);

  // Validation: 1 to 4,000 characters.
  await expectCode(api(t.kim.id).taskComment.create({ ...input, body: "   " }), "BAD_REQUEST");
  await expectCode(api(t.kim.id).taskComment.create({ ...input, body: "x".repeat(4_001) }), "BAD_REQUEST");
  assert.equal((await api(t.kim.id).taskComment.create({ ...input, body: "x".repeat(4_000) })).body.length, 4_000);
});

test("outsiders and other workspaces see nothing; a deleted task takes its comments (NFR-7, FR-9)", async () => {
  const t = await team();
  const other = await team();
  const task = await makeTask(t);
  const input = { workspaceId: t.ws.id, taskId: task.id };
  const comment = await api(t.kim.id).taskComment.create({ ...input, body: "Only for Acme" });

  await expectCode(api(t.outsider.id).taskComment.list(input), "NOT_FOUND");
  await expectCode(api(t.outsider.id).taskComment.create({ ...input, body: "Hi" }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).taskComment.delete({ workspaceId: t.ws.id, commentId: comment.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).task.history(input), "NOT_FOUND");
  // A member of another workspace naming their own workspace finds nothing.
  await expectCode(api(other.owner.id).taskComment.list({ workspaceId: other.ws.id, taskId: task.id }), "NOT_FOUND");
  await expectCode(api(other.owner.id).taskComment.delete({ workspaceId: other.ws.id, commentId: comment.id }), "NOT_FOUND");
  await expectCode(api(other.owner.id).taskComment.edit({ workspaceId: other.ws.id, commentId: comment.id, body: "Mine now" }), "NOT_FOUND");
  await expectCode(api(other.owner.id).task.history({ workspaceId: other.ws.id, taskId: task.id }), "NOT_FOUND");

  await prisma.task.delete({ where: { id: task.id } });
  assert.equal(await prisma.taskComment.count({ where: { taskId: task.id } }), 0);
  await expectCode(api(t.kim.id).taskComment.create({ ...input, body: "Too late" }), "NOT_FOUND");
});

test("TASK_COMMENT goes to the assignee, the creator and earlier commenters, once per task until read (FR-15, FR-77)", async () => {
  const t = await team();
  const task = await makeTask(t);
  const input = { workspaceId: t.ws.id, taskId: task.id };

  // Kim comments: Ada (creator) and Sam (assignee) hear; Kim does not.
  await api(t.kim.id).taskComment.create({ ...input, body: "First thoughts" });
  const first = await deliverQueued();
  assert.deepEqual(first.map((item) => `${item.type}:${item.recipientUserId}`).sort(), [`TASK_COMMENT:${t.ada.id}`, `TASK_COMMENT:${t.sam.id}`].sort());
  const [adaNote] = await notes(t.ada.id, task.id, "TASK_COMMENT");
  assert.match(adaNote.message, /^Kim Lee commented on [A-Z0-9]+-\d+ Task \d+\.$/);
  assert.match(adaNote.dedupeKey, new RegExp(`task-comment:${task.id}:${t.ada.id}:0$`));
  assert.equal(typeof adaNote.metadata.taskKey, "string");
  assert.equal(typeof adaNote.metadata.commentId, "string");

  // The owner comments while Ada's is unread: nothing new for Ada or Sam;
  // Kim, an earlier commenter, hears now.
  await api(t.owner.id).taskComment.create({ ...input, body: "Second" });
  const second = await deliverQueued();
  assert.deepEqual(second.map((item) => item.recipientUserId), [t.kim.id]);
  assert.equal((await notes(t.ada.id, task.id, "TASK_COMMENT")).length, 1);

  // Ada reads hers; the next comment starts a new one for her (n = 2 seen).
  await prisma.notification.update({ where: { id: adaNote.id }, data: { readAt: new Date() } });
  await pause(50);
  await api(t.kim.id).taskComment.create({ ...input, body: "Third" });
  const third = await deliverQueued();
  assert.deepEqual(third.map((item) => item.recipientUserId).sort(), [t.ada.id, t.owner.id].sort());
  const adaNotes = await notes(t.ada.id, task.id, "TASK_COMMENT");
  assert.equal(adaNotes.length, 2);
  assert.match(adaNotes[1].dedupeKey, new RegExp(`task-comment:${task.id}:${t.ada.id}:2$`));
  // Planning the same comment again adds nothing.
  assert.equal((await planNotificationDeliveries({ kind: "task_comment", requestId: "again", actorUserId: t.kim.id, actorLabel: "Kim Lee", workspaceId: t.ws.id, occurredAt: new Date().toISOString(), taskId: task.id, commentId: third[0].metadata.commentId })).length, 0);

  // Commenting marks the commenter's own task notifications read.
  assert.equal((await notes(t.kim.id, task.id, "TASK_COMMENT")).every((note) => note.readAt), true);

  // A member who left hears nothing (and leaving unassigned them, FR-79).
  await api(t.owner.id).workspace.removeMember({ workspaceId: t.ws.id, userId: t.sam.id });
  await prisma.taskComment.create({ data: { workspaceId: t.ws.id, taskId: task.id, authorId: t.sam.id, authorLabel: "Sam Okoro", body: "Before I left" } });
  await prisma.notification.updateMany({ where: { taskId: task.id }, data: { readAt: new Date() } });
  await pause(50);
  await api(t.ada.id).taskComment.create({ ...input, body: "Fourth" });
  const fourth = await deliverQueued();
  assert.equal(fourth.some((item) => item.recipientUserId === t.sam.id), false);
  assert.ok(fourth.some((item) => item.recipientUserId === t.kim.id));
});

test("TASK_MENTION once per new mention in a comment or description, never the author or a non-member (FR-12)", async () => {
  const t = await team();
  const task = await makeTask(t, { assigneeId: null });
  const input = { workspaceId: t.ws.id, taskId: task.id };

  const comment = await api(t.kim.id).taskComment.create({ ...input, body: `Can @${t.owner.username} and @${t.kim.username} and @${t.outsider.username} look?` });
  const planned = await deliverQueued();
  const mentions = planned.filter((item) => item.type === "TASK_MENTION");
  assert.deepEqual(mentions.map((item) => item.recipientUserId), [t.owner.id], "the author and a non-member hear nothing");
  assert.match(mentions[0].dedupeKey, new RegExp(`task-mention:${task.id}:${comment.id}:${t.owner.id}$`));
  assert.match(mentions[0].message, /^Kim Lee mentioned you in a comment on [A-Z0-9]+-\d+ Task \d+\.$/);
  // The mentioned owner gets the mention instead of the comment notification;
  // Ada (the creator) gets TASK_COMMENT.
  assert.deepEqual(planned.filter((item) => item.type === "TASK_COMMENT").map((item) => item.recipientUserId), [t.ada.id]);

  // An edit notifies only members it newly mentions.
  await api(t.kim.id).taskComment.edit({ workspaceId: t.ws.id, commentId: comment.id, body: `Can @${t.owner.username} and @${t.sam.username} look?` });
  const edited = await deliverQueued();
  assert.deepEqual(edited.map((item) => `${item.type}:${item.recipientUserId}`), [`TASK_MENTION:${t.sam.id}`]);
  // Removing a mention and writing it again does not notify twice.
  await api(t.kim.id).taskComment.edit({ workspaceId: t.ws.id, commentId: comment.id, body: "Never mind" });
  await api(t.kim.id).taskComment.edit({ workspaceId: t.ws.id, commentId: comment.id, body: `Again @${t.sam.username}` });
  await deliverQueued();
  assert.equal((await notes(t.sam.id, task.id, "TASK_MENTION")).length, 1);

  // Deleting the comment settles its unread notifications.
  await api(t.kim.id).taskComment.delete({ workspaceId: t.ws.id, commentId: comment.id });
  assert.equal((await notes(t.sam.id, task.id, "TASK_MENTION")).every((note) => note.readAt), true);

  // Descriptions: new mentions only, once.
  const actor = { userId: t.ada.id, label: "Ada Lovelace" };
  await notifyDescriptionMentions({ requestId: "r1", workspaceId: t.ws.id, taskId: task.id, actor, before: "", after: `Owner: @${t.kim.username}, cc @${t.ada.username}` });
  await notifyDescriptionMentions({ requestId: "r2", workspaceId: t.ws.id, taskId: task.id, actor, before: `Owner: @${t.kim.username}`, after: `Owner: @${t.kim.username} and @${t.owner.username}` });
  await notifyDescriptionMentions({ requestId: "r3", workspaceId: t.ws.id, taskId: task.id, actor, before: "same", after: "same" });
  const described = await deliverQueued();
  assert.deepEqual(described.map((item) => item.recipientUserId), [t.kim.id, t.owner.id]);
  assert.match(described[0].dedupeKey, new RegExp(`task-mention:${task.id}:${task.id}:${t.kim.id}$`));
  assert.match(described[0].message, /^Ada Lovelace mentioned you in [A-Z0-9]+-\d+ Task \d+\.$/);
});

test("a rule's comment is authored by the rule, has a history line, and announces without by (FR-16, FR-65, FR-70)", async () => {
  const t = await team();
  const task = await makeTask(t);
  const automation = await prisma.automation.create({
    data: { workspaceId: t.ws.id, name: "Triage", trigger: "TASK_CREATED", conditions: [], actions: [], createdById: t.owner.id, createdByLabel: "Olu Owner", position: "a0" },
  });
  const rule = { id: automation.id, name: "Triage" };

  const created = await withLiveChanges(() => prisma.$transaction((tx) => taskCommentService.createAsRule(tx, { taskId: task.id, body: "Please add a decision.", rule })));
  await settle();
  const [comment] = await api(t.sam.id).taskComment.list({ workspaceId: t.ws.id, taskId: task.id });
  assert.equal(comment.id, created.id);
  assert.deepEqual(comment.author, { id: null, label: "Commons automation · Triage", avatarKey: null, ruleId: rule.id });
  assert.deepEqual(comment.viewer, { canEdit: false, canDelete: false });
  assert.deepEqual((await api(t.owner.id).taskComment.list({ workspaceId: t.ws.id, taskId: task.id }))[0].viewer, { canEdit: false, canDelete: true });
  const notices = published().filter((notice) => notice.k === "task.comments" && notice.i === task.id);
  assert.ok(notices.length && notices.every((notice) => !notice.by));
  assert.equal(queued.length, 0, "a rule's comment plans no notifications");

  const history = await api(t.sam.id).task.history({ workspaceId: t.ws.id, taskId: task.id });
  assert.deepEqual(history.items.map((item) => [item.field, item.actor.kind, item.actor.label, item.actor.ruleId]), [["comment", "rule", "Commons automation · Triage", rule.id]]);

  await assert.rejects(prisma.$transaction((tx) => taskCommentService.createAsRule(tx, { taskId: task.id, body: "   ", rule })), /empty/);
});

test("history: every change with its actor, newest first, 100 at a time (FR-16)", async () => {
  const t = await team();
  let task = await makeTask(t, { assigneeId: null });
  const member = { kind: "member", userId: t.ada.id, label: "Ada Lovelace" };
  const rule = { kind: "rule", ruleId: "rule-1", label: "Commons automation · Move on PR", depth: 1 };
  const change = async (changes, actor) => {
    const result = await prisma.$transaction((tx) => applyTaskChanges(tx, task, changes, actor));
    task = { ...result.task, createdById: task.createdById };
    await pause(5);
  };
  await change({ status: "IN_PROGRESS" }, member);
  await change({ assigneeId: t.sam.id, priority: "HIGH" }, rule);
  await change({ status: "IN_REVIEW" }, GITHUB_ACTOR);
  await change({ dueOn: new Date("2027-02-01T00:00:00Z") }, SYSTEM_ACTOR);

  const { items, nextCursor } = await api(t.kim.id).task.history({ workspaceId: t.ws.id, taskId: task.id });
  assert.equal(nextCursor, null);
  assert.deepEqual(items.map((item) => `${item.field}:${item.actor.kind}:${item.actor.label}`), [
    "due:system:Commons",
    "status:github:GitHub",
    ...items.slice(2, 4).map((item) => `${item.field}:rule:Commons automation · Move on PR`),
    "status:member:Ada Lovelace",
  ]);
  assert.deepEqual(items.slice(2, 4).map((item) => item.field).sort(), ["assignee", "priority"]);
  const assigned = items.find((item) => item.field === "assignee");
  assert.deepEqual(assigned.to, { id: t.sam.id, label: "Sam Okoro" });
  assert.equal(assigned.actor.ruleId, "rule-1");
  assert.equal(items.at(-1).from, "TODO");
  assert.equal(items.at(-1).to, "IN_PROGRESS");
  assert.equal(items[0].to, "2027-02-01");

  // A cursor pages through longer histories without repeats.
  await prisma.taskEvent.createMany({
    data: Array.from({ length: 120 }, (_, index) => ({
      workspaceId: t.ws.id, taskId: task.id, actorId: t.ada.id, actorLabel: "Ada Lovelace", field: "priority",
      fromValue: "LOW", toValue: "MEDIUM", createdAt: new Date(Date.now() - (index + 1) * 60_000 - 86_400_000),
    })),
  });
  const page1 = await api(t.kim.id).task.history({ workspaceId: t.ws.id, taskId: task.id });
  assert.equal(page1.items.length, 100);
  assert.ok(page1.nextCursor);
  const page2 = await api(t.kim.id).task.history({ workspaceId: t.ws.id, taskId: task.id, cursor: page1.nextCursor });
  assert.equal(page2.items.length, 125 - 100);
  assert.equal(page2.nextCursor, null);
  const all = [...page1.items, ...page2.items];
  assert.equal(new Set(all.map((item) => item.id)).size, 125);
  const times = all.map((item) => new Date(item.at).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => b - a), "newest first");
});
