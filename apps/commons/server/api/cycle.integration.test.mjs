import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Work, row 6: cycles (H5 TDD, test plan; FRD FR-38 to FR-46, FR-63, FR-76,
// NFR-4, NFR-11) against a real database, on a fixed clock: turning on
// creates three cycles; the sweep starts, snapshots, completes, rolls over
// and catches up after missed runs, each once however often it runs; a
// settings change rebuilds upcoming cycles keeping their tasks; the report's
// task and decision-throughput numbers, frozen at completion; turning off;
// permissions; live notices; and the report's timing for 300 tasks.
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
const { applyTaskChanges, TASK_WRITE_SELECT } = jiti("../work/task-write.ts");
const { setWorkSchedulerForTests } = jiti("../work/events.ts");
const { CYCLE_TX, CYCLE_WORKSPACE_SELECT, lockCycles, runWorkspaceCycles } = jiti("../work/cycle-runner.ts");
const { runCycles } = jiti("../work/sweep-steps/run-cycles.ts");
const { cycleService } = jiti("../services/cycle.service.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (name, payload, options) => ({ id: options.jobId });

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
// Work events are left for the sweep; nothing processes them here.
setWorkSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const at = (value) => new Date(value);
const iso = (date) => date.toISOString();

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `cycle-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `cy_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `cy-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return { ws, owner, ada, sam, outsider, discussion };
}

const member = (who) => ({ kind: "member", userId: who.id, label: who.name });

// Tasks written the way row 2's service does: a number in the insert's transaction.
async function makeTask(t, extra = {}) {
  return prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    return tx.task.create({
      data: { workspaceId: t.ws.id, number, title: `Task ${number}`, position: String(1000 + number), createdById: t.ada.id, createdByLabel: "Ada Lovelace", ...extra },
      select: TASK_WRITE_SELECT,
    });
  });
}

const reload = (id) => prisma.task.findUniqueOrThrow({ where: { id }, select: TASK_WRITE_SELECT });
const change = (id, changes, actor, now) => prisma.$transaction(async (tx) => applyTaskChanges(tx, await tx.task.findUniqueOrThrow({ where: { id }, select: TASK_WRITE_SELECT }), changes, actor, { now }));

// A decided decision whose decided date is on the fixed clock.
async function decided(t, decidedAt) {
  const created = await api(t.ada.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question: `Use Postgres for search? ${suffix().slice(0, 6)}`, outcome: "Use PostgreSQL", rationale: "One database to run",
  });
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version });
  return prisma.decision.update({ where: { id: created.id }, data: { decidedAt } });
}

// One workspace's sweep at a fixed time, exactly as runCycles runs it.
const sweepAt = (t, now) => prisma.$transaction(async (tx) => {
  await lockCycles(tx, t.ws.id);
  const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: t.ws.id }, select: CYCLE_WORKSPACE_SELECT });
  return workspace.cyclesEnabled ? runWorkspaceCycles(tx, workspace, now) : 0;
}, CYCLE_TX);

const cyclesOf = (t) => prisma.cycle.findMany({ where: { workspaceId: t.ws.id }, orderBy: { number: "asc" } });
const turnOn = (t, now, settings = {}) => cycleService.updateSettings(t.owner.id, { workspaceId: t.ws.id, enabled: true, weeks: 1, startDay: 1, timeZone: "UTC", ...settings }, now);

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
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// Wednesday 9 January 2030, noon UTC; cycles are a week long from Monday.
const WED = at("2030-01-09T12:00:00Z");

test("only managers change cycle settings; members read; outsiders see nothing (FR-38, Permissions, NFR-7)", async () => {
  const t = await team();
  const settings = await api(t.sam.id).cycle.settings({ workspaceId: t.ws.id });
  assert.deepEqual(settings, { enabled: false, weeks: 2, startDay: 1, timeZone: null, rollover: true, canManage: false });
  assert.equal((await api(t.owner.id).cycle.settings({ workspaceId: t.ws.id })).canManage, true);
  await expectCode(api(t.sam.id).cycle.updateSettings({ workspaceId: t.ws.id, enabled: true, weeks: 2, startDay: 1, timeZone: "UTC" }), "FORBIDDEN", /owner or admin/);
  await expectCode(api(t.outsider.id).cycle.list({ workspaceId: t.ws.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).cycle.updateSettings({ workspaceId: t.ws.id, enabled: false }), "NOT_FOUND");
  await expectCode(api(t.owner.id).cycle.updateSettings({ workspaceId: t.ws.id, enabled: true }), "BAD_REQUEST");
  await expectCode(api(t.owner.id).cycle.updateSettings({ workspaceId: t.ws.id, enabled: true, weeks: 2, startDay: 1, timeZone: "Mars/Olympus" }), "BAD_REQUEST");
  assert.deepEqual(await api(t.sam.id).cycle.list({ workspaceId: t.ws.id }), { enabled: false, timeZone: null, current: null, upcoming: [], past: [] });
  await expectCode(api(t.sam.id).cycle.get({ workspaceId: t.ws.id, number: 1 }), "NOT_FOUND", /Cycle 1 not found/);
  await expectCode(api(t.sam.id).cycle.report({ workspaceId: t.ws.id, number: 1 }), "NOT_FOUND");

  // Through the router on the real clock: turning on works and is announced.
  const on = await api(t.owner.id).cycle.updateSettings({ workspaceId: t.ws.id, enabled: true, weeks: 2, startDay: 3, timeZone: "Africa/Lagos", rollover: false });
  assert.deepEqual(on, { enabled: true, weeks: 2, startDay: 3, timeZone: "Africa/Lagos", rollover: false, canManage: true });
  assert.ok(published().some((notice) => notice.k === "cycle.changed" && notice.w === t.ws.id), "cycle.changed reaches the workspace");
  const list = await api(t.sam.id).cycle.list({ workspaceId: t.ws.id });
  assert.equal(list.current.number, 1);
  assert.equal(list.timeZone, "Africa/Lagos");
  assert.deepEqual(list.upcoming.map((cycle) => cycle.number), [2, 3]);
  assert.equal((await api(t.sam.id).cycle.get({ workspaceId: t.ws.id, number: 2 })).state, "upcoming");
  assert.deepEqual(await api(t.sam.id).cycle.trend({ workspaceId: t.ws.id }), []);
});

test("turning on creates the current cycle and the next two, and starts the current one (FR-38, FR-39, FR-76)", async () => {
  const t = await team();
  const settings = await turnOn(t, WED);
  assert.equal(settings.enabled, true);
  const cycles = await cyclesOf(t);
  assert.deepEqual(cycles.map((cycle) => [cycle.number, iso(cycle.startsAt), iso(cycle.endsAt)]), [
    [1, "2030-01-07T00:00:00.000Z", "2030-01-14T00:00:00.000Z"],
    [2, "2030-01-14T00:00:00.000Z", "2030-01-21T00:00:00.000Z"],
    [3, "2030-01-21T00:00:00.000Z", "2030-01-28T00:00:00.000Z"],
  ]);
  assert.equal(iso(cycles[0].startedAt), iso(WED));
  assert.equal(cycles[0].scopeAtStart, 0);
  assert.equal(cycles[1].startedAt, null);
  const started = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, kind: "CYCLE_STARTED" } });
  assert.equal(started.length, 1);
  assert.equal(started[0].actorUserId, null);
  assert.equal(started[0].actorLabel, "Commons");
  assert.deepEqual(started[0].summary, { number: 1 });
  // Turning on again with the same settings changes nothing.
  await turnOn(t, WED);
  assert.equal((await cyclesOf(t)).length, 3);
  assert.equal(await prisma.activityEvent.count({ where: { workspaceId: t.ws.id, kind: "CYCLE_STARTED" } }), 1);
  const list = await cycleService.list(t.owner.id, t.ws.id, WED);
  assert.equal(list.current.state, "current");
  assert.equal(list.current.daysLeft, 5);
});

test("the sweep snapshots daily, completes with roll-over and a frozen report, starts the next, and is idempotent (FR-39 to FR-45, FR-63, NFR-11)", async () => {
  const t = await team();
  await turnOn(t, WED);
  const [c1, c2] = await cyclesOf(t);
  const d1 = await decided(t, at("2030-01-08T00:00:00Z"));
  const d2 = await decided(t, at("2030-01-09T00:00:00Z"));
  const plannedAt = at("2030-01-09T13:00:00Z");
  const a = await makeTask(t, { decisionId: d1.id, assigneeId: t.ada.id });
  const b = await makeTask(t, { decisionId: d1.id, assigneeId: t.ada.id });
  const c = await makeTask(t);
  const e = await makeTask(t, { decisionId: d2.id, assigneeId: t.ada.id });
  const f = await makeTask(t, { assigneeId: t.sam.id });
  const g = await makeTask(t);
  // Planned into the running cycle after it started: they count as added (FR-40).
  for (const task of [a, b, c, e, f]) await change(task.id, { cycleId: c1.id }, member(t.ada), plannedAt);
  // g goes into the upcoming cycle.
  await change(g.id, { cycleId: c2.id }, member(t.ada), plannedAt);
  const history = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: a.id, field: "cycle" } });
  assert.deepEqual(history.toValue, { id: c1.id, number: 1 });

  // A day later: one snapshot for the day, however often the sweep runs (FR-42).
  assert.equal(await sweepAt(t, at("2030-01-10T01:00:00Z")), 1);
  assert.equal(await sweepAt(t, at("2030-01-10T09:00:00Z")), 0);
  assert.deepEqual((await prisma.cycleSnapshot.findMany({ where: { cycleId: c1.id }, orderBy: { day: "asc" } })).map((row) => [iso(row.day).slice(0, 10), row.scope]), [["2030-01-09", 0], ["2030-01-10", 5]]);

  await change(a.id, { status: "DONE" }, member(t.ada), at("2030-01-10T10:00:00Z"));
  await change(e.id, { status: "IN_PROGRESS" }, member(t.ada), at("2030-01-10T11:00:00Z"));
  await change(b.id, { status: "DONE" }, member(t.ada), at("2030-01-11T10:00:00Z"));
  await change(c.id, { status: "CANCELED" }, member(t.ada), at("2030-01-11T11:00:00Z"));
  await change(f.id, { status: "DONE" }, member(t.sam), at("2030-01-12T10:00:00Z"));
  // Every task of d1 is done, so it is delivered; dated on the fixed clock here.
  assert.ok((await prisma.decision.findUniqueOrThrow({ where: { id: d1.id } })).deliveredAt, "recomputeDelivery set deliveredAt");
  await prisma.decision.update({ where: { id: d1.id }, data: { deliveredAt: at("2030-01-12T00:00:00Z") } });

  // The open cycle's report is live.
  const live = await cycleService.report(t.sam.id, t.ws.id, 1);
  assert.equal(live.cycle.completed, false);
  assert.deepEqual(live.tasks, { scopeAtStart: 0, added: 5, completed: 3, canceled: 1, carriedOver: 0, completion: 75 });

  // Monday 00:10: cycle 1 completes, e carries over, cycle 2 starts, cycle 4 appears.
  const monday = at("2030-01-14T00:10:00Z");
  sent.length = 0;
  assert.equal(await sweepAt(t, monday), 3);
  assert.equal(await sweepAt(t, monday), 0, "a second sweep changes nothing");
  const after1 = await cyclesOf(t);
  assert.deepEqual(after1.map((cycle) => [cycle.number, Boolean(cycle.startedAt), Boolean(cycle.completedAt)]), [[1, true, true], [2, true, false], [3, false, false], [4, false, false]]);
  assert.equal(after1[1].scopeAtStart, 2, "the carried-over task and the planned one");
  assert.equal((await reload(e.id)).cycleId, c2.id);
  assert.equal((await reload(a.id)).cycleId, c1.id, "done tasks stay");
  assert.equal((await reload(c.id)).cycleId, c1.id, "canceled tasks stay");
  const carried = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: e.id, field: "carried_over" } });
  assert.equal(carried.actorLabel, "Commons");
  assert.equal(carried.actorId, null);
  assert.deepEqual([carried.fromValue, carried.toValue], [{ id: c1.id, number: 1 }, { id: c2.id, number: 2 }]);
  assert.ok(published().some((notice) => notice.k === "task.changed" && notice.i === e.id && !notice.by), "carried-over tasks are announced without a by");
  assert.ok(published().some((notice) => notice.k === "cycle.changed" && notice.w === t.ws.id && !notice.by));

  const completed = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, kind: "CYCLE_COMPLETED" } });
  assert.equal(completed.actorLabel, "Commons");
  assert.deepEqual(completed.summary, { number: 1, completed: 3, delivered: 1 });
  assert.equal(await prisma.activityEvent.count({ where: { workspaceId: t.ws.id, kind: "CYCLE_STARTED" } }), 2);
  const ended = await prisma.workEvent.findMany({ where: { workspaceId: t.ws.id, kind: "CYCLE_ENDED" } });
  assert.equal(ended.length, 1);
  assert.equal(ended[0].cycleId, c1.id);
  assert.equal(ended[0].payload.carriedOver, 1);

  // The frozen report (FR-43, FR-44).
  const report = await api(t.sam.id).cycle.report({ workspaceId: t.ws.id, number: 1 });
  assert.equal(report.cycle.completed, true);
  assert.ok(report.cycle.startsAt instanceof Date);
  assert.deepEqual(report.tasks, { scopeAtStart: 0, added: 5, completed: 3, canceled: 1, carriedOver: 1, completion: 75 });
  assert.deepEqual(report.burnUp.map((point) => [point.day, point.scope, point.started, point.done]), [
    ["2030-01-09", 0, 0, 0], ["2030-01-10", 5, 0, 0], ["2030-01-13", 4, 1, 3],
  ]);
  assert.equal(report.notEnoughData, false);
  const { deliveredDecisions, ...throughput } = report.throughput;
  assert.deepEqual(throughput, { served: 2, advanced: 1, delivered: 1, decided: 2, medianLeadDays: 4, completedWithDecision: 67 });
  assert.deepEqual(deliveredDecisions, [{ id: d1.id, number: d1.number, question: d1.question, leadDays: 4 }]);
  assert.deepEqual(report.people.map((person) => [person.label, person.assigned, person.completed, person.member?.member ?? null]), [
    ["Ada Lovelace", 3, 2, true], ["Sam Okoro", 1, 1, true],
  ]);

  // Later changes leave it as it was.
  await change(a.id, { cycleId: null }, member(t.ada), at("2030-01-15T10:00:00Z"));
  await change(b.id, { status: "TODO" }, member(t.ada), at("2030-01-15T10:00:00Z"));
  assert.deepEqual(await api(t.sam.id).cycle.report({ workspaceId: t.ws.id, number: 1 }), report);
  // A completed cycle cannot be chosen again (FR-40).
  await assert.rejects(change(a.id, { cycleId: c1.id }, member(t.ada), at("2030-01-15T10:00:00Z")), /current or an upcoming cycle/);

  // The overview and the cycle page (FR-45, F10.3).
  const list = await cycleService.list(t.sam.id, t.ws.id, monday);
  assert.equal(list.current.number, 2);
  assert.deepEqual(list.upcoming.map((cycle) => cycle.number), [3, 4]);
  assert.deepEqual(list.past.map((cycle) => [cycle.number, cycle.completed, cycle.decisionsDelivered, cycle.scope]), [[1, 3, 1, 5]]);
  const page = await cycleService.get(t.sam.id, t.ws.id, 2, monday);
  assert.deepEqual(page.tasks.map((task) => task.id).sort(), [e.id, g.id].sort());
  assert.equal(page.tasks.find((task) => task.id === e.id).decision.id, d2.id);
  assert.equal(page.tasks.find((task) => task.id === e.id).assignee.label, "Ada Lovelace");
  assert.deepEqual([page.previous, page.next, page.state], [1, 3, "current"]);
  assert.deepEqual(await cycleService.trend(t.sam.id, t.ws.id), [{ number: 1, startsAt: c1.startsAt, endsAt: c1.endsAt, decisionsDelivered: 1, tasksCompleted: 3 }]);
});

test("a missed sweep catches up in order; a settings change rebuilds upcoming cycles keeping their tasks (FR-38, FR-39, FR-41)", async () => {
  const t = await team();
  await turnOn(t, WED);
  const [c1] = await cyclesOf(t);
  const open = await makeTask(t);
  await change(open.id, { cycleId: c1.id }, member(t.ada), WED);

  // Nothing ran for almost four weeks: Tuesday 5 February.
  const later = at("2030-02-05T09:00:00Z");
  await sweepAt(t, later);
  const cycles = await cyclesOf(t);
  assert.deepEqual(cycles.map((cycle) => [cycle.number, iso(cycle.startsAt).slice(0, 10), Boolean(cycle.completedAt)]), [
    [1, "2030-01-07", true], [2, "2030-01-14", true], [3, "2030-01-21", true], [4, "2030-01-28", true],
    [5, "2030-02-04", false], [6, "2030-02-11", false], [7, "2030-02-18", false],
  ]);
  const completions = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, kind: "CYCLE_COMPLETED" }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(completions.map((event) => event.summary.number), [1, 2, 3, 4]);
  assert.equal((await reload(open.id)).cycleId, cycles[4].id);
  assert.equal(await prisma.taskEvent.count({ where: { taskId: open.id, field: "carried_over" } }), 4);
  assert.equal(await sweepAt(t, later), 0);

  // Two weeks from Thursday, from the next cycle not yet started; its tasks stay.
  const planned = await makeTask(t);
  await change(planned.id, { cycleId: cycles[5].id }, member(t.ada), later);
  await turnOn(t, later, { weeks: 2, startDay: 4 });
  const rebuilt = await cyclesOf(t);
  assert.deepEqual(rebuilt.slice(4).map((cycle) => [cycle.number, iso(cycle.startsAt).slice(0, 10), iso(cycle.endsAt).slice(0, 10)]), [
    [5, "2030-02-04", "2030-02-11"], [6, "2030-02-11", "2030-02-21"], [7, "2030-02-21", "2030-03-07"],
  ]);
  assert.equal(rebuilt.length, 7);
  assert.equal((await reload(planned.id)).cycleId, cycles[5].id);
});

test("turning off deletes upcoming cycles, completes the current one now and keeps past reports; turning on again numbers on (FR-46, FR-38)", async () => {
  const t = await team();
  await turnOn(t, WED);
  const [c1, c2] = await cyclesOf(t);
  const current = await makeTask(t);
  const upcoming = await makeTask(t);
  await change(current.id, { cycleId: c1.id }, member(t.ada), WED);
  await change(upcoming.id, { cycleId: c2.id }, member(t.ada), WED);

  const friday = at("2030-01-11T15:00:00Z");
  await expectCode(api(t.ada.id).cycle.updateSettings({ workspaceId: t.ws.id, enabled: false }), "FORBIDDEN");
  const off = await cycleService.updateSettings(t.owner.id, { workspaceId: t.ws.id, enabled: false }, friday);
  assert.equal(off.enabled, false);
  const cycles = await cyclesOf(t);
  assert.deepEqual(cycles.map((cycle) => cycle.number), [1]);
  assert.equal(iso(cycles[0].completedAt), iso(friday));
  assert.equal(iso(cycles[0].endsAt), iso(friday), "it ends now");
  assert.ok(cycles[0].report);
  assert.equal((await reload(upcoming.id)).cycleId, null);
  const lost = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: upcoming.id, field: "cycle" }, orderBy: { createdAt: "desc" } });
  assert.equal(lost.toValue, null);
  assert.equal(lost.actorId, t.owner.id);
  assert.equal((await reload(current.id)).cycleId, c1.id, "no roll-over when turning off");
  const completed = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, kind: "CYCLE_COMPLETED" } });
  assert.equal(completed.actorUserId, t.owner.id);
  const report = await api(t.sam.id).cycle.report({ workspaceId: t.ws.id, number: 1 });
  assert.equal(report.tasks.carriedOver, 0);
  assert.equal(report.cycle.completed, true);
  const list = await cycleService.list(t.sam.id, t.ws.id, friday);
  assert.deepEqual({ enabled: list.enabled, current: list.current, upcoming: list.upcoming, past: list.past.map((cycle) => cycle.number) }, { enabled: false, current: null, upcoming: [], past: [1] });
  // The sweep leaves a workspace with cycles off alone; turning off twice is a no-op.
  assert.equal(await sweepAt(t, at("2030-01-20T00:00:00Z")), 0);
  await cycleService.updateSettings(t.owner.id, { workspaceId: t.ws.id, enabled: false }, friday);
  assert.equal((await cyclesOf(t)).length, 1);

  // On again the next day: numbering continues, from where the last cycle ended.
  await turnOn(t, at("2030-01-12T09:00:00Z"));
  const again = await cyclesOf(t);
  assert.deepEqual(again.map((cycle) => [cycle.number, iso(cycle.startsAt)]), [
    [1, "2030-01-07T00:00:00.000Z"], [2, iso(friday)], [3, "2030-01-21T00:00:00.000Z"], [4, "2030-01-28T00:00:00.000Z"],
  ]);
  assert.equal(iso(again[1].endsAt), "2030-01-21T00:00:00.000Z");
  assert.ok(again[1].startedAt);
});

test("runCycles runs from the work sweep on the real clock, once (FR-39, NFR-11)", async () => {
  const t = await team();
  await api(t.owner.id).cycle.updateSettings({ workspaceId: t.ws.id, enabled: true, weeks: 1, startDay: 1, timeZone: "UTC" });
  const [current] = await cyclesOf(t);
  await prisma.cycleSnapshot.deleteMany({ where: { cycleId: current.id } });
  const first = await runCycles(new Date(), Date.now() + 30_000);
  assert.equal(first.done, true);
  assert.equal(await prisma.cycleSnapshot.count({ where: { cycleId: current.id } }), 1);
  await runCycles(new Date(), Date.now() + 30_000);
  assert.equal(await prisma.cycleSnapshot.count({ where: { cycleId: current.id } }), 1);
  // Out of time: it stops and says so.
  assert.deepEqual(await runCycles(new Date(), Date.now() - 1), { done: false, count: 0 });
});

test("the report of a cycle of 300 tasks answers within 300 ms at p95 (NFR-4)", async () => {
  const t = await team();
  await turnOn(t, WED);
  const [c1] = await cyclesOf(t);
  const decisions = [await decided(t, WED), await decided(t, WED)];
  const statuses = ["TODO", "IN_PROGRESS", "DONE", "BACKLOG", "IN_REVIEW", "CANCELED"];
  await prisma.task.createMany({
    data: Array.from({ length: 300 }, (_, index) => ({
      workspaceId: t.ws.id, number: 10_000 + index, title: `Load ${index}`, position: String(10_000 + index), createdByLabel: "Seed",
      cycleId: c1.id, status: statuses[index % statuses.length], decisionId: index % 3 ? decisions[index % 2].id : null,
      assigneeId: [t.ada.id, t.sam.id, null][index % 3], completedAt: statuses[index % statuses.length] === "DONE" ? at("2030-01-10T00:00:00Z") : null,
    })),
  });
  const timings = [];
  for (let run = 0; run < 20; run += 1) {
    const started = performance.now();
    const report = await cycleService.report(t.sam.id, t.ws.id, 1);
    timings.push(performance.now() - started);
    assert.equal(report.tasks.completed, 50);
  }
  timings.sort((x, y) => x - y);
  const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
  assert.ok(p95 < 300, `cycle.report p95 ${p95.toFixed(1)} ms`);
});
