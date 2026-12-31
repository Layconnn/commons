import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Decision delivery, row 4 (H5 TDD, test plan; FRD FR-17 to FR-28, NFR-7,
// NFR-11, NFR-14) against a real database: follow-up candidates and
// idempotent creation; the suggestion banner's rules; the Delivery section's
// counts, tasks, projects and links; chips for a page of decisions in one
// grouped count; Delivered and its notification once, cleared on reopen; the
// decided-no-plan health measure; moving a replaced decision's tasks;
// converting action items (idempotent, private pages, the task id written
// through the document store); ticks both ways without loops; and task
// sources from messages and comments, private ones included.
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
const { processWorkEvents, setWorkSchedulerForTests } = jiti("../work/events.ts");
const { setMirrorSchedulerForTests } = jiti("../work/hooks/action-items.ts");
const { deliveryService } = jiti("../services/delivery.service.ts");
const { planDecisionDelivered } = jiti("../services/work-notifications/delivered.ts");
const { loadDoc, createDocFromJson, editPageDoc } = jiti("../pages/doc-store.ts");
const { setBlockAttrs } = jiti("../pages/doc-edit.ts");
const { derivePage, setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { docToJson } = jiti("../../lib/pages/schema/index.ts");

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
// Work events, derives after pushes and action item mirrors are collected,
// not run: tests run them when they choose.
setWorkSchedulerForTests(() => undefined);
setDeriveSchedulerForTests(() => undefined);
const mirrors = [];
setMirrorSchedulerForTests((run) => { mirrors.push(run); });
beforeEach(() => { sent.length = 0; queued.length = 0; mirrors.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const DAY = 24 * 60 * 60 * 1000;
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `dl-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `dl_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Delivery Co") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `dl-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return { ws, owner, ada, sam, outsider, discussion };
}

const member = (who) => ({ kind: "member", userId: who.id, label: who.name });
const change = (task, changes, actor) => prisma.$transaction((tx) => applyTaskChanges(tx, task, changes, actor));
const reload = (id) => prisma.task.findUniqueOrThrow({ where: { id }, select: TASK_WRITE_SELECT });

async function makeTask(t, extra = {}) {
  return prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    return tx.task.create({
      data: { workspaceId: t.ws.id, number, title: `Task ${number}`, position: String(1000 + number), createdById: t.ada.id, createdByLabel: "Ada Lovelace", ...extra },
      select: TASK_WRITE_SELECT,
    });
  });
}

// A decision proposed by Ada with follow-up lines and Ada as its owner,
// finalized by the workspace owner (a manager).
async function decided(t, overrides = {}) {
  const created = await api(t.ada.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question: `Use Postgres for search? ${suffix().slice(0, 6)}`, outcome: "Use PostgreSQL", rationale: "One database to run",
    followUp: "- Add the search index\n- [ ] Write the migration\n\n1. Tell support",
    ...overrides,
  });
  await prisma.decision.update({ where: { id: created.id }, data: { ownerId: t.ada.id } });
  const fresh = await prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: fresh.version });
  return prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
}

const drafts = (lines, extra = {}) => lines.map((line) => ({ line, title: line, assigneeId: null, dueOn: null, ...extra }));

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
  setDeriveSchedulerForTests(null);
  setMirrorSchedulerForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("follow-up candidates drop markers and lines already turned into tasks; creating is idempotent and checks values (FR-18, FR-19, NFR-11)", async () => {
  const t = await team();
  const decision = await decided(t);
  const candidates = await api(t.sam.id).delivery.followUpCandidates({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.deepEqual(candidates.map((candidate) => candidate.line), ["Add the search index", "Write the migration", "Tell support"]);
  await expectCode(api(t.outsider.id).delivery.followUpCandidates({ workspaceId: t.ws.id, decisionId: decision.id }), "NOT_FOUND");

  const input = {
    workspaceId: t.ws.id, decisionId: decision.id, idempotencyKey: `key-${suffix()}`,
    drafts: [{ line: "Add the search index", title: "Add the GIN index", assigneeId: t.sam.id, dueOn: "2027-02-01" }, ...drafts(["Write the migration"])],
  };
  const first = await withLiveChanges(() => api(t.ada.id).delivery.createFromFollowUps(input));
  assert.equal(first.length, 2);
  assert.match(first[0].key, /^[A-Z][A-Z0-9]{1,4}-\d+$/);
  const rows = await prisma.task.findMany({ where: { decisionId: decision.id }, orderBy: { number: "asc" } });
  assert.deepEqual(rows.map((row) => [row.title, row.sourceKind, row.sourceQuote, row.status]), [
    ["Add the GIN index", "FOLLOW_UP", "Add the search index", "TODO"],
    ["Write the migration", "FOLLOW_UP", "Write the migration", "TODO"],
  ]);
  assert.equal(rows[0].assigneeId, t.sam.id);
  assert.equal(rows[0].dueOn.toISOString().slice(0, 10), "2027-02-01");
  assert.equal(rows[0].createdById, t.ada.id);
  // History, activity and work events like any created task.
  assert.equal(await prisma.taskEvent.count({ where: { taskId: rows[0].id, field: "created" } }), 1);
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: rows[0].id, kind: "TASK_CREATED" } }), 1);
  assert.equal(await prisma.workEvent.count({ where: { kind: "TASK_CREATED", taskIds: { has: rows[0].id } } }), 1);
  // Live: the decision's Delivery and chips refresh, and Sam's own list.
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.x === decision.id && notice.by === t.ada.id && notice.channel === `ws:${t.ws.id}`));
  assert.ok(published().some((notice) => notice.k === "tasks.mine" && notice.channel === `user:${t.sam.id}`));
  // Sam hears about the assignment once (row 2's planner decides the rest).
  assert.equal(queued.filter((job) => job.payload.kind === "task_assigned" && job.payload.assigneeId === t.sam.id).length, 1);

  // Pressing twice, even at once, creates each line once.
  const again = await Promise.all([api(t.ada.id).delivery.createFromFollowUps(input), api(t.sam.id).delivery.createFromFollowUps({ ...input, idempotencyKey: `key-${suffix()}` })]);
  assert.deepEqual(again[0].map((task) => task.id), first.map((task) => task.id));
  assert.deepEqual(again[1].map((task) => task.id), first.map((task) => task.id));
  assert.equal(await prisma.task.count({ where: { decisionId: decision.id } }), 2);

  // Only the remaining line is a candidate now.
  assert.deepEqual((await api(t.sam.id).delivery.followUpCandidates({ workspaceId: t.ws.id, decisionId: decision.id })).map((candidate) => candidate.line), ["Tell support"]);

  // A line that is not a follow-up, an outsider as assignee, an outsider caller.
  await expectCode(api(t.ada.id).delivery.createFromFollowUps({ ...input, drafts: drafts(["Something else"]) }), "BAD_REQUEST", /isn't in the decision's follow-ups/);
  await expectCode(api(t.ada.id).delivery.createFromFollowUps({ ...input, drafts: drafts(["Tell support"], { assigneeId: t.outsider.id }) }), "BAD_REQUEST", /member/);
  await expectCode(api(t.outsider.id).delivery.createFromFollowUps({ ...input, drafts: drafts(["Tell support"]) }), "NOT_FOUND");
  assert.equal(await prisma.task.count({ where: { decisionId: decision.id } }), 2);

  // A rule's action creates the remaining candidates as its automation (FR-65).
  const automated = await deliveryService.createFromFollowUps(
    { kind: "rule", ruleId: "rule-1", label: "Commons automation · Follow-ups", depth: 1 },
    { ...input, drafts: drafts(["Tell support"]), projectId: null, cycleId: null },
  );
  const rule = await prisma.task.findUniqueOrThrow({ where: { id: automated[0].id } });
  assert.deepEqual([rule.createdById, rule.createdByLabel, rule.createdByRuleId], [null, "Commons automation · Follow-ups", "rule-1"]);
});

test("the suggestion shows to the finalizer and the owner until Not now or a task, and never to others (FR-20)", async () => {
  const t = await team();
  const decision = await decided(t);
  const view = (who) => api(who.id).delivery.forDecision({ workspaceId: t.ws.id, decisionId: decision.id });
  // The workspace owner finalized it and Ada owns it; Sam neither.
  assert.equal((await view(t.owner)).viewer.showFollowUpBanner, true);
  assert.equal((await view(t.ada)).viewer.showFollowUpBanner, true);
  assert.equal((await view(t.sam)).viewer.showFollowUpBanner, false);

  sent.length = 0;
  await withLiveChanges(() => api(t.ada.id).delivery.dismissSuggestion({ workspaceId: t.ws.id, decisionId: decision.id }));
  assert.equal((await view(t.ada)).viewer.showFollowUpBanner, false);
  assert.equal((await view(t.owner)).viewer.showFollowUpBanner, true, "per person");
  const preference = await prisma.userPreference.findUniqueOrThrow({ where: { userId: t.ada.id } });
  assert.deepEqual(preference.dismissedKeys, [`followups:${decision.id}`]);
  // Ada's other tabs hear it privately; nothing reaches the workspace channel.
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.x === decision.id && notice.channel === `user:${t.ada.id}`));
  assert.ok(!published().some((notice) => notice.channel === `ws:${t.ws.id}`));
  // Dismissing twice keeps one key.
  await api(t.ada.id).delivery.dismissSuggestion({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.equal((await prisma.userPreference.findUniqueOrThrow({ where: { userId: t.ada.id } })).dismissedKeys.length, 1);
  await expectCode(api(t.outsider.id).delivery.dismissSuggestion({ workspaceId: t.ws.id, decisionId: decision.id }), "NOT_FOUND");

  // Any task takes it away for everyone.
  await makeTask(t, { decisionId: decision.id });
  assert.equal((await view(t.owner)).viewer.showFollowUpBanner, false);

  // A decision without follow-up lines never suggests.
  const plain = await decided(t, { followUp: undefined });
  assert.equal((await api(t.owner.id).delivery.forDecision({ workspaceId: t.ws.id, decisionId: plain.id })).viewer.showFollowUpBanner, false);
});

test("Delivery shows progress, counts, tasks open first, projects and links; chips count a page of decisions (FR-21, FR-22, FR-60)", async () => {
  const t = await team();
  const decision = await decided(t);
  const other = await decided(t);
  const done = await makeTask(t, { decisionId: decision.id, status: "DONE", assigneeId: t.sam.id });
  const open = await makeTask(t, { decisionId: decision.id, status: "IN_PROGRESS" });
  const canceled = await makeTask(t, { decisionId: decision.id, status: "CANCELED" });
  const backlog = await makeTask(t, { decisionId: decision.id, status: "BACKLOG" });
  const project = await prisma.project.create({ data: { workspaceId: t.ws.id, name: "Search", createdByLabel: "Ada" } });
  await prisma.projectDecision.create({ data: { projectId: project.id, decisionId: decision.id, workspaceId: t.ws.id } });
  await prisma.task.update({ where: { id: open.id }, data: { projectId: project.id } });
  await prisma.gitHubLink.create({ data: { workspaceId: t.ws.id, taskId: open.id, kind: "PULL_REQUEST", origin: "MANUAL", repoFullName: "acme/web", number: 7, url: "https://github.com/acme/web/pull/7", state: "OPEN", title: "Add index" } });
  await prisma.gitHubLink.create({ data: { workspaceId: t.ws.id, decisionId: decision.id, kind: "PULL_REQUEST", origin: "MANUAL", repoFullName: "acme/web", number: 9, url: "https://github.com/acme/web/pull/9", state: "MERGED" } });

  const view = await api(t.sam.id).delivery.forDecision({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.deepEqual([view.summary.total, view.summary.done, view.summary.canceled, view.summary.delivered], [4, 1, 1, false]);
  assert.deepEqual([view.summary.byStatus.BACKLOG, view.summary.byStatus.IN_PROGRESS, view.summary.byStatus.TODO], [1, 1, 0]);
  assert.deepEqual(view.tasks.map((task) => task.id), [backlog.id, open.id, done.id, canceled.id], "open first, in status order");
  assert.equal(view.tasks[2].assignee.label, "Sam Okoro");
  assert.equal(view.tasks[1].pullRequest.state, "OPEN");
  assert.deepEqual(view.projects.map((item) => [item.name, item.total, item.done]), [["Search", 1, 0]]);
  assert.deepEqual(view.links.map((link) => [link.number, link.taskKey !== null]).sort(), [[7, true], [9, false]]);
  assert.equal(view.decision.number, decision.number);
  assert.equal(view.openOnReplaced, 0);
  await expectCode(api(t.outsider.id).delivery.forDecision({ workspaceId: t.ws.id, decisionId: decision.id }), "NOT_FOUND");

  // Chips: every decision of the workspace asked for; others are left out.
  const elsewhere = await team("Elsewhere");
  const foreign = await decided(elsewhere);
  const chips = await api(t.sam.id).delivery.chips({ workspaceId: t.ws.id, decisionIds: [decision.id, other.id, foreign.id] });
  const byId = new Map(chips.map((chip) => [chip.decisionId, chip]));
  assert.deepEqual(byId.get(decision.id), { decisionId: decision.id, total: 4, done: 1, canceled: 1, delivered: false });
  assert.deepEqual(byId.get(other.id), { decisionId: other.id, total: 0, done: 0, canceled: 0, delivered: false });
  assert.equal(byId.has(foreign.id), false);
  assert.deepEqual(await api(t.sam.id).delivery.chips({ workspaceId: t.ws.id, decisionIds: [] }), []);
  await expectCode(api(t.outsider.id).delivery.chips({ workspaceId: t.ws.id, decisionIds: [decision.id] }), "NOT_FOUND");
});

test("finishing the last task delivers once and notifies the owner once; reopening clears it quietly (FR-23, FR-76)", async () => {
  const t = await team();
  const decision = await decided(t);
  const a = await makeTask(t, { decisionId: decision.id, status: "DONE" });
  const b = await makeTask(t, { decisionId: decision.id, status: "IN_REVIEW" });
  const result = await withLiveChanges(() => change(b, { status: "DONE" }, member(t.sam)));
  assert.deepEqual(result.delivery, [{ decisionId: decision.id, change: "delivered" }]);
  const delivered = await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } });
  assert.ok(delivered.deliveredAt);
  // Every view of the decision refreshes: DECISION_DELIVERED is decision.edited, and the task notice names the decision.
  assert.ok(published().some((notice) => notice.k === "decision.edited" && notice.x === decision.id));
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.x === decision.id));
  const view = await api(t.ada.id).delivery.forDecision({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.equal(view.summary.delivered, true);
  assert.equal(new Date(view.summary.deliveredAt).toISOString(), delivered.deliveredAt.toISOString());
  assert.equal((await api(t.ada.id).delivery.chips({ workspaceId: t.ws.id, decisionIds: [decision.id] }))[0].delivered, true);

  // The work event asks for the notification; the planner sends it to Ada, the owner.
  await processWorkEvents(t.ws.id);
  const asks = queued.filter((job) => job.payload.kind === "decision_delivered" && job.payload.decisionId === decision.id);
  assert.equal(asks.length, 1);
  const planned = await planDecisionDelivered(asks[0].payload);
  assert.equal(planned.length, 1);
  assert.deepEqual([planned[0].recipientUserId, planned[0].type, planned[0].dedupeKey], [t.ada.id, "DECISION_DELIVERED", `delivered:${decision.id}:${delivered.deliveredAt.toISOString()}`]);
  assert.equal(planned[0].message, `All work for “${decision.question}” is done. Record the outcome when it's time.`);
  assert.equal(planned[0].metadata.decisionId, decision.id);
  // Planned again (a retry), the same dedupe key: one notification.
  assert.equal((await planDecisionDelivered(asks[0].payload))[0].dedupeKey, planned[0].dedupeKey);
  // With no owner the creator hears (Ada again); an owner who left, nobody.
  await prisma.decision.update({ where: { id: decision.id }, data: { ownerId: null } });
  assert.equal((await planDecisionDelivered(asks[0].payload))[0].recipientUserId, t.ada.id);
  await prisma.decision.update({ where: { id: decision.id }, data: { ownerId: t.outsider.id } });
  assert.deepEqual(await planDecisionDelivered(asks[0].payload), []);

  // Reopening clears Delivered: no new activity, work event or notification.
  queued.length = 0;
  await change(await reload(a.id), { status: "TODO" }, member(t.sam));
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).deliveredAt, null);
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: decision.id, kind: "DECISION_DELIVERED" } }), 1);
  await processWorkEvents(t.ws.id);
  assert.equal(queued.filter((job) => job.payload.kind === "decision_delivered").length, 0);
  // The stale event (deliveredAt cleared) plans nothing.
  assert.deepEqual(await planDecisionDelivered(asks[0].payload), []);
});

test("decided, no plan counts decisions decided over a week ago with no task, not policies (FR-24)", async () => {
  const t = await team();
  const old = new Date(Date.now() - 10 * DAY);
  const stale = await decided(t);
  const planned = await decided(t);
  const fresh = await decided(t);
  const policy = await decided(t);
  await prisma.decision.updateMany({ where: { id: { in: [stale.id, planned.id, policy.id] } }, data: { decidedAt: old } });
  await prisma.decision.update({ where: { id: policy.id }, data: { type: "POLICY" } });
  await makeTask(t, { decisionId: planned.id });
  const health = await api(t.sam.id).decisionInsights.health({ workspaceId: t.ws.id });
  assert.equal(health.counts.decidedNoPlan, 1);
  const list = await api(t.sam.id).decision.listByWorkspace({ workspaceId: t.ws.id, health: "decided-no-plan", take: 50 });
  assert.deepEqual(list.items.map((item) => item.id), [stale.id]);
  assert.ok(!list.items.some((item) => item.id === fresh.id));
});

test("a replaced decision's open tasks move to its replacement by its owner or a manager; closed ones stay (FR-25)", async () => {
  const t = await team();
  const decision = await decided(t);
  const replacement = await decided(t);
  const open = await makeTask(t, { decisionId: decision.id, status: "IN_PROGRESS" });
  const done = await makeTask(t, { decisionId: decision.id, status: "DONE" });
  await expectCode(api(t.ada.id).delivery.moveToReplacement({ workspaceId: t.ws.id, decisionId: decision.id }), "CONFLICT");
  const oldRow = await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } });
  const nextRow = await prisma.decision.findUniqueOrThrow({ where: { id: replacement.id } });
  await api(t.owner.id).decision.supersede({
    workspaceId: t.ws.id, oldDecisionId: oldRow.id, replacementDecisionId: nextRow.id,
    expectedOldVersion: oldRow.version, expectedReplacementVersion: nextRow.version, reason: "A better plan came along",
  });
  const view = await api(t.sam.id).delivery.forDecision({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.equal(view.openOnReplaced, 1);
  assert.equal(view.decision.replacement.id, replacement.id);
  assert.equal(view.viewer.canMoveToReplacement, false, "Sam neither owns it nor manages");
  assert.equal((await api(t.ada.id).delivery.forDecision({ workspaceId: t.ws.id, decisionId: decision.id })).viewer.canMoveToReplacement, true);
  await expectCode(api(t.sam.id).delivery.moveToReplacement({ workspaceId: t.ws.id, decisionId: decision.id }), "FORBIDDEN");
  await expectCode(api(t.ada.id).delivery.createFromFollowUps({ workspaceId: t.ws.id, decisionId: decision.id, idempotencyKey: `key-${suffix()}`, drafts: drafts(["Tell support"]) }), "CONFLICT");

  const moved = await withLiveChanges(() => api(t.ada.id).delivery.moveToReplacement({ workspaceId: t.ws.id, decisionId: decision.id }));
  assert.deepEqual(moved, { moved: 1 });
  assert.equal((await reload(open.id)).decisionId, replacement.id);
  assert.equal((await reload(done.id)).decisionId, decision.id);
  const line = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: open.id, field: "decision" } });
  assert.deepEqual([line.fromValue.id, line.toValue.id, line.actorId], [decision.id, replacement.id, t.ada.id]);
  // Both Delivery sections refresh.
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.x === replacement.id));
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.x === decision.id));
  assert.deepEqual(await api(t.owner.id).delivery.moveToReplacement({ workspaceId: t.ws.id, decisionId: decision.id }), { moved: 0 });
});

// Pages written directly with content, then derived, as after a browser's push.
const text = (value) => ({ type: "text", text: value });
const mention = (who) => ({ type: "mention", attrs: { id: who.id, label: who.name } });
const paragraph = (blockId, ...content) => ({ type: "paragraph", attrs: { blockId }, content });
const todo = (blockId, attrs, ...content) => ({ type: "taskItem", attrs: { blockId, checked: false, ...attrs }, content: [paragraph(`${blockId}-line`, ...content)] });
let positionCounter = 100;
async function notesPage(t, creator, items, extra = {}) {
  positionCounter += 1;
  const created = await prisma.page.create({
    data: {
      workspaceId: t.ws.id, position: String(positionCounter), title: "Launch sync", createdById: creator.id, createdByLabel: creator.name, ownerId: creator.id,
      docState: Buffer.from(createDocFromJson({ type: "doc", content: [{ type: "taskList", attrs: { blockId: "tl" }, content: items }] })), ...extra,
    },
  });
  await withLiveChanges(() => derivePage(created.id, { force: true }));
  return created;
}
const findNode = (json, blockId) => {
  if (json.attrs?.blockId === blockId) return json;
  for (const child of json.content ?? []) {
    const found = findNode(child, blockId);
    if (found) return found;
  }
  return null;
};
const nodeOf = async (pageId, blockId) => findNode(docToJson((await loadDoc(prisma, pageId)).doc), blockId);
const pageTaskOf = (pageId, blockId) => prisma.pageTask.findUniqueOrThrow({ where: { pageId_blockId: { pageId, blockId } } });
async function runMirrors() {
  const runs = mirrors.splice(0);
  for (const run of runs) await run();
  return runs.length;
}

test("action items convert to tasks once, carry owner, due date and decision, and show their key in the page (FR-26, NFR-14)", async () => {
  const t = await team();
  const decision = await decided(t);
  const notes = await notesPage(t, t.ada, [
    todo("t1", { decisionId: decision.id }, mention(t.sam), text(" book the venue "), { type: "dateChip", attrs: { date: "2027-03-01" } }),
    todo("t2", {}, mention(t.outsider), text(" write the brief")),
    todo("t3", { checked: true }, text("Already done")),
  ]);
  const result = await withLiveChanges(() => api(t.sam.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: notes.id, blockIds: ["t1", "missing"] }));
  assert.equal(result.tasks.length, 1);
  assert.deepEqual(result.skipped, ["missing"]);
  const task = await prisma.task.findUniqueOrThrow({ where: { id: result.tasks[0].taskId } });
  assert.match(task.title, /book the venue/);
  assert.deepEqual([task.assigneeId, task.decisionId, task.sourceKind, task.sourcePageId, task.sourcePageBlockId, task.idempotencyKey],
    [t.sam.id, decision.id, "ACTION_ITEM", notes.id, "t1", `ai:${notes.id}:t1`]);
  assert.equal(task.dueOn.toISOString().slice(0, 10), "2027-03-01");
  assert.equal((await pageTaskOf(notes.id, "t1")).taskId, task.id);
  // The to-do carries the task's id in the page content (the key chip), and the page's views refresh.
  assert.equal((await nodeOf(notes.id, "t1")).attrs.taskId, task.id);
  assert.ok(published().some((notice) => notice.k === "page.content" && notice.g === notes.id));

  // Converting again returns the same task; converting all adds the open
  // unconverted one (its owner is not a member: no assignee) and skips the done one.
  const again = await api(t.ada.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: notes.id, blockIds: ["t1"] });
  assert.deepEqual(again.tasks.map((item) => [item.taskId, item.created]), [[task.id, false]]);
  const all = await api(t.ada.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: notes.id, all: true });
  assert.deepEqual(all.tasks.map((item) => [item.blockId, item.created]).sort(), [["t1", false], ["t2", true]]);
  const brief = await prisma.task.findUniqueOrThrow({ where: { id: all.tasks.find((item) => item.blockId === "t2").taskId } });
  assert.deepEqual([brief.assigneeId, brief.decisionId], [null, null]);
  const together = await Promise.all([
    api(t.ada.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: notes.id, all: true }),
    api(t.sam.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: notes.id, blockIds: ["t2"] }),
  ]);
  assert.equal(together[1].tasks[0].taskId, brief.id);
  assert.equal(await prisma.task.count({ where: { sourcePageId: notes.id } }), 2);
  await expectCode(api(t.outsider.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: notes.id, all: true }), "NOT_FOUND");

  // The meeting panel's items show the key.
  const items = await api(t.ada.id).meeting.items({ pageId: notes.id });
  assert.equal(items.actionItems.find((item) => item.blockId === "t1").task.key, result.tasks[0].key);

  // A private page: managers have no bypass; its creator converts, and only
  // the task's ids reach the workspace channel.
  const secret = await notesPage(t, t.ada, [todo("p1", {}, text("Salary review"))], { title: "Salary notes", access: "PRIVATE" });
  await expectCode(api(t.sam.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: secret.id, all: true }), "NOT_FOUND");
  await expectCode(api(t.owner.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: secret.id, all: true }), "NOT_FOUND");
  sent.length = 0;
  const own = await withLiveChanges(() => api(t.ada.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: secret.id, all: true }));
  assert.equal(own.tasks.length, 1);
  assert.equal((await api(t.ada.id).meeting.items({ pageId: secret.id })).actionItems[0].privatePage, true);
  for (const notice of published().filter((item) => item.channel === `ws:${t.ws.id}`)) assert.equal(notice.g, undefined, `${notice.k} names the private page`);
});

test("ticking a converted to-do closes its task and closing the task ticks the to-do, both ways without loops (FR-27)", async () => {
  const t = await team();
  const decision = await decided(t);
  const notes = await notesPage(t, t.ada, [todo("t1", { decisionId: decision.id }, mention(t.sam), text(" book the venue"))]);
  const { tasks: [converted] } = await api(t.ada.id).delivery.convertActionItems({ workspaceId: t.ws.id, pageId: notes.id, blockIds: ["t1"] });
  assert.equal(await runMirrors(), 0);

  // Page to task: Sam ticks it in the page; derive sets the task Done as Commons.
  await editPageDoc(notes.id, { userId: t.sam.id }, (fragment) => setBlockAttrs(fragment, "t1", { checked: true }));
  await withLiveChanges(() => derivePage(notes.id, { force: true }));
  let task = await reload(converted.taskId);
  assert.equal(task.status, "DONE");
  const line = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, field: "status" } });
  assert.deepEqual([line.actorLabel, line.toValue], ["Commons", "DONE"]);
  // Its decision's only task is Done: delivered.
  assert.ok((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).deliveredAt);
  // The to-do already matches: no mirror edit.
  assert.equal(await runMirrors(), 0);

  // Task to page: reopening the task unticks the to-do after commit.
  await change(task, { status: "IN_PROGRESS" }, member(t.sam));
  assert.equal(mirrors.length, 1);
  await runMirrors();
  assert.equal((await nodeOf(notes.id, "t1")).attrs.checked, false);
  assert.equal((await pageTaskOf(notes.id, "t1")).checked, false);
  task = await reload(converted.taskId);
  assert.equal(task.status, "IN_PROGRESS", "derive saw a matching task and left it");
  assert.equal(await runMirrors(), 0, "no loop");

  // Canceling ticks it; moving between closed statuses leaves the page alone.
  await change(task, { status: "CANCELED" }, member(t.sam));
  await runMirrors();
  assert.equal((await nodeOf(notes.id, "t1")).attrs.checked, true);
  await change(await reload(task.id), { status: "DONE" }, member(t.sam));
  assert.equal(mirrors.length, 0);
  assert.equal(await prisma.taskEvent.count({ where: { taskId: task.id, field: "status" } }), 4, "Done (page), In progress, Canceled, Done: nothing echoed");

  // Unticking in the page reopens it as Todo.
  await editPageDoc(notes.id, { userId: t.sam.id }, (fragment) => setBlockAttrs(fragment, "t1", { checked: false }));
  await withLiveChanges(() => derivePage(notes.id, { force: true }));
  assert.equal((await reload(task.id)).status, "TODO");
  assert.equal(await runMirrors(), 0);
});

test("tasks from messages and comments keep a quote and need the source to be readable (FR-28, NFR-14)", async () => {
  const t = await team();
  const comment = await prisma.comment.create({ data: { workspaceId: t.ws.id, discussionId: t.discussion.id, authorId: t.ada.id, body: "We should **add a GIN index** before launch" } });
  const fromComment = await api(t.sam.id).task.create({ workspaceId: t.ws.id, title: "Add a GIN index", source: { kind: "COMMENT", id: comment.id } });
  const commentTask = await prisma.task.findUniqueOrThrow({ where: { id: fromComment.id } });
  assert.deepEqual([commentTask.sourceKind, commentTask.sourceCommentId, commentTask.sourceQuote], ["COMMENT", comment.id, "We should add a GIN index before launch"]);

  const conversation = await prisma.conversation.create({ data: { workspaceId: t.ws.id, kind: "PRIVATE_CHANNEL", name: "salaries", createdByLabel: "Ada", memberCount: 1 } });
  await prisma.conversationMember.create({ data: { conversationId: conversation.id, workspaceId: t.ws.id, userId: t.ada.id } });
  const message = await prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: conversation.id, authorId: t.ada.id, authorLabel: "Ada", body: "word ".repeat(100) } });
  const fromMessage = await api(t.ada.id).task.create({ workspaceId: t.ws.id, title: "Follow up", source: { kind: "MESSAGE", id: message.id } });
  const messageTask = await prisma.task.findUniqueOrThrow({ where: { id: fromMessage.id } });
  assert.deepEqual([messageTask.sourceKind, messageTask.sourceMessageId, messageTask.sourceConversationId], ["MESSAGE", message.id, conversation.id]);
  assert.ok(messageTask.sourceQuote.length > 0 && messageTask.sourceQuote.length <= 300);
  // Sam is not in the private channel: the message does not exist for him.
  await expectCode(api(t.sam.id).task.create({ workspaceId: t.ws.id, title: "Peek", source: { kind: "MESSAGE", id: message.id } }), "NOT_FOUND");
});
