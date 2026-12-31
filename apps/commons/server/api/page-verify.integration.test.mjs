import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Verified pages, row 10 (H4 TDD, test plan; FRD F13, FR-59 to FR-63, FR-70,
// FR-71) against a real database: who may verify (owner and managers; never
// private pages, templates, the trash or a page without an owner), the
// stored verification and its activity event and notice, distinct editors
// since verification, verifying again and removing, the "Needs you" window,
// one due notification per expiry across sweeps in the owner's time zone,
// and an owner leaving.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { editPageDoc } = jiti("../pages/doc-store.ts");
const { insertBlockAfter } = jiti("../pages/doc-edit.ts");
const { setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { verificationsDue } = jiti("../pages/sweep-steps/verifications-due.ts");
const { planVerificationDue } = jiti("../services/page-notifications/verification.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notification events the sweep publishes, as the queue would receive them.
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
setDeriveSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const DAY = 24 * 60 * 60 * 1000;
const todayUtc = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
const dayOf = (date) => new Date(date).toISOString().slice(0, 10);

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `verify-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name, timeZone = "UTC") {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ve_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  await prisma.userPreference.create({ data: { userId: created.id, timeZone } });
  return created;
}

async function team() {
  const [owner, admin, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Out Sider"].map((name) => user(name)));
  const ws = await api(owner.id).workspace.create({ name: "Verify", slug: `ve-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  return { ws, owner, admin, ada, sam, outsider };
}

let positionCounter = 100;
// Pages written directly: row 2 builds the service that creates them.
async function page(t, creator, extra = {}) {
  positionCounter += 1;
  return prisma.page.create({
    data: {
      workspaceId: t.ws.id, position: String(positionCounter), title: extra.title ?? "Runbook", createdById: creator.id, createdByLabel: creator.name,
      ownerId: creator.id, ...extra,
    },
  });
}

// Verification written directly, for dates in the past or near.
const verifiedBy = (by, until) => ({ verifiedAt: new Date(), verifiedById: by.id, verifiedByLabel: by.name, verifiedUntil: until });

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const paragraph = (blockId, value) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text: value }] });
const edit = (pageId, userId, blockId) => editPageDoc(pageId, { userId }, (fragment) => { insertBlockAfter(fragment, null, paragraph(blockId, `Edit ${blockId}`)); });
const pageRow = (id) => prisma.page.findUniqueOrThrow({ where: { id } });

after(async () => {
  setLiveDriverForTests(undefined);
  setDeriveSchedulerForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("the owner and managers verify for a period or until a date; nobody else, and never private, template, trashed or ownerless pages (FR-59)", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Deploy runbook", access: "LOCKED" });

  const result = await withLiveChanges(() => api(t.ada.id).pageVerify.verify({ pageId: doc.id, days: 30 }));
  assert.equal(result.verifiedByLabel, "Ada Lovelace");
  assert.equal(dayOf(result.verifiedUntil), dayOf(todayUtc().getTime() + 30 * DAY));
  assert.equal(result.expired, false);
  assert.equal(result.editedSinceBy, 0);
  const row = await pageRow(doc.id);
  assert.equal(row.verifiedById, t.ada.id);
  assert.equal(row.verifiedByLabel, "Ada Lovelace");
  assert.ok(row.verifiedAt);

  // One PAGE_VERIFIED event, and its notice reaches the workspace.
  const events = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, kind: "PAGE_VERIFIED", subjectId: doc.id } });
  assert.equal(events.length, 1);
  assert.equal(events[0].subjectType, "PAGE");
  assert.equal(events[0].summary.title, "Deploy runbook");
  assert.match(events[0].summary.until, /^\d{1,2} [A-Z][a-z]{2,3} \d{4}$/);
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === doc.id && notice.channel === `ws:${t.ws.id}`));

  // A manager verifies until a chosen date.
  const until = dayOf(todayUtc().getTime() + 200 * DAY);
  const byAdmin = await api(t.admin.id).pageVerify.verify({ pageId: doc.id, until });
  assert.equal(dayOf(byAdmin.verifiedUntil), until);
  assert.equal(byAdmin.verifiedByLabel, "Ade Admin");

  // Dates out of range, members, outsiders.
  await expectCode(api(t.ada.id).pageVerify.verify({ pageId: doc.id, until: dayOf(todayUtc().getTime() - DAY) }), "BAD_REQUEST", /tomorrow/);
  await expectCode(api(t.ada.id).pageVerify.verify({ pageId: doc.id, until: dayOf(todayUtc().getTime() + 740 * DAY) }), "BAD_REQUEST", /two years/);
  await expectCode(api(t.ada.id).pageVerify.verify({ pageId: doc.id, days: 45 }), "BAD_REQUEST");
  await expectCode(api(t.sam.id).pageVerify.verify({ pageId: doc.id, days: 30 }), "FORBIDDEN");
  await expectCode(api(t.sam.id).pageVerify.remove({ pageId: doc.id }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).pageVerify.verify({ pageId: doc.id, days: 30 }), "NOT_FOUND");

  // Private pages: the creator cannot, others do not learn it exists.
  const mine = await page(t, t.ada, { access: "PRIVATE" });
  await expectCode(api(t.ada.id).pageVerify.verify({ pageId: mine.id, days: 30 }), "FORBIDDEN");
  await expectCode(api(t.admin.id).pageVerify.verify({ pageId: mine.id, days: 30 }), "NOT_FOUND");
  // Templates, the trash, a page whose owner left.
  const template = await page(t, t.ada, { isTemplate: true });
  await expectCode(api(t.admin.id).pageVerify.verify({ pageId: template.id, days: 30 }), "FORBIDDEN");
  const trashed = await page(t, t.ada, { archivedAt: new Date(), archivedById: t.ada.id });
  await expectCode(api(t.ada.id).pageVerify.verify({ pageId: trashed.id, days: 30 }), "FORBIDDEN", /trash/);
  const ownerless = await page(t, t.ada, { ownerId: null });
  await expectCode(api(t.admin.id).pageVerify.verify({ pageId: ownerless.id, days: 30 }), "BAD_REQUEST", /owner/);
  assert.equal(await prisma.activityEvent.count({ where: { kind: "PAGE_VERIFIED", subjectId: { in: [mine.id, template.id, trashed.id, ownerless.id] } } }), 0);
});

test("edits since verification count distinct people other than the verifier; verifying again starts over; removing clears it (FR-61, FR-62)", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  await api(t.ada.id).pageVerify.verify({ pageId: doc.id, days: 90 });

  await edit(doc.id, t.ada.id, "a1");
  await edit(doc.id, t.sam.id, "s1");
  await edit(doc.id, t.sam.id, "s2");
  await edit(doc.id, t.owner.id, "o1");
  const edited = await pageRow(doc.id);
  assert.deepEqual([...edited.editorsSinceVerified].sort(), [t.owner.id, t.sam.id].sort());

  // Verify again: a new period, nobody has edited since, a new due notice will be sent.
  await prisma.page.update({ where: { id: doc.id }, data: { verificationNotifiedFor: edited.verifiedUntil } });
  const again = await api(t.admin.id).pageVerify.verify({ pageId: doc.id, days: 365 });
  assert.equal(again.editedSinceBy, 0);
  assert.equal(dayOf(again.verifiedUntil), dayOf(todayUtc().getTime() + 365 * DAY));
  const reset = await pageRow(doc.id);
  assert.deepEqual(reset.editorsSinceVerified, []);
  assert.equal(reset.verificationNotifiedFor, null);
  assert.equal(reset.verifiedById, t.admin.id);
  // The verifier's own edits do not count against their verification.
  await edit(doc.id, t.admin.id, "ad1");
  assert.deepEqual((await pageRow(doc.id)).editorsSinceVerified, []);

  // Remove: every field clears, the workspace hears, removing again is a no-op.
  assert.deepEqual(await withLiveChanges(() => api(t.ada.id).pageVerify.remove({ pageId: doc.id })), { ok: true });
  const removed = await pageRow(doc.id);
  assert.equal(removed.verifiedAt, null);
  assert.equal(removed.verifiedById, null);
  assert.equal(removed.verifiedByLabel, null);
  assert.equal(removed.verifiedUntil, null);
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === doc.id && notice.channel === `ws:${t.ws.id}`));
  sent.length = 0;
  await withLiveChanges(() => api(t.ada.id).pageVerify.remove({ pageId: doc.id }));
  assert.equal(published().length, 0);
  // Edits after removal are not tracked.
  await edit(doc.id, t.sam.id, "s3");
  assert.deepEqual((await pageRow(doc.id)).editorsSinceVerified, []);
});

test("Needs you lists pages I own from 7 days before they run out, until verified again (FR-60)", async () => {
  const t = await team();
  const today = todayUtc();
  const expired = await page(t, t.ada, { title: "Expired", ...verifiedBy(t.ada, new Date(today.getTime() - 2 * DAY)) });
  const soon = await page(t, t.ada, { title: "Soon", ...verifiedBy(t.ada, new Date(today.getTime() + 7 * DAY)) });
  await page(t, t.ada, { title: "Later", ...verifiedBy(t.ada, new Date(today.getTime() + 8 * DAY)) });
  await page(t, t.ada, { title: "Trashed", archivedAt: new Date(), archivedById: t.ada.id, ...verifiedBy(t.ada, today) });
  // Owned by Sam, verified by Ada: Sam's to review.
  const sams = await page(t, t.sam, { title: "Sam's", ...verifiedBy(t.ada, today) });

  const reviews = async (userId) => (await api(userId).home.needsYou({ all: true })).items.filter((item) => item.kind === "PAGE_REVIEW");
  const ada = await reviews(t.ada.id);
  // Home orders items (rankNeeds); the source only decides which are there.
  assert.deepEqual(ada.map((item) => item.pageId).sort(), [expired.id, soon.id].sort());
  const ran = ada.find((item) => item.pageId === expired.id);
  assert.equal(ran.title, "Expired");
  assert.equal(ran.workspace.id, t.ws.id);
  assert.equal(ran.discussionId, null);
  assert.equal(ran.decisionId, null);
  assert.match(ran.excerpt, /^Verification ran out on /);
  assert.match(ada.find((item) => item.pageId === soon.id).excerpt, /^Verification runs out on /);
  assert.deepEqual((await reviews(t.sam.id)).map((item) => item.pageId), [sams.id]);
  assert.deepEqual(await reviews(t.owner.id), []);

  // Verified again for 90 days: out of the window at once.
  await api(t.ada.id).pageVerify.verify({ pageId: expired.id, days: 90 });
  assert.deepEqual((await reviews(t.ada.id)).map((item) => item.pageId), [soon.id]);
});

test("one due notification per expiry, on the expiry day in the owner's time zone, however often the sweep runs (FR-60, FR-71)", async () => {
  const t = await team();
  const kiri = await user("Kiri Early", "Pacific/Kiritimati");
  await api(t.owner.id).workspace.addMember({ workspaceId: t.ws.id, userId: kiri.id, role: "MEMBER" });
  const today = todayUtc();
  const tomorrow = new Date(today.getTime() + DAY);
  // Noon UTC: already tomorrow at UTC+14, still today in UTC.
  const now = new Date(today.getTime() + 12 * 60 * 60 * 1000);
  const dueToday = await page(t, t.ada, { title: "Due today", ...verifiedBy(t.ada, today) });
  const notYet = await page(t, t.ada, { title: "Due tomorrow", ...verifiedBy(t.ada, tomorrow) });
  const early = await page(t, kiri, { title: "Kiri's", ...verifiedBy(kiri, tomorrow) });
  const gone = await page(t, t.ada, { title: "In the trash", archivedAt: new Date(), archivedById: t.ada.id, ...verifiedBy(t.ada, today) });
  const ours = [dueToday.id, notYet.id, early.id, gone.id];
  const dueEvents = () => queued.filter((event) => event.kind === "page_verification_due" && ours.includes(event.pageId));

  const first = await withLiveChanges(() => verificationsDue(now, Date.now() + 30_000));
  assert.equal(first.done, true);
  const events = dueEvents();
  assert.deepEqual(events.map((event) => event.pageId).sort(), [dueToday.id, early.id].sort());
  const adaEvent = events.find((event) => event.pageId === dueToday.id);
  assert.equal(adaEvent.ownerId, t.ada.id);
  assert.equal(adaEvent.day, dayOf(today));
  assert.equal((await pageRow(dueToday.id)).verificationNotifiedFor.getTime(), today.getTime());
  assert.equal((await pageRow(notYet.id)).verificationNotifiedFor, null);
  // The badge turns to Needs review in open tabs.
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === dueToday.id));

  // The planner: one PAGE_VERIFICATION_DUE for the owner, linked to the page.
  const deliveries = await planVerificationDue({ ...adaEvent, requestId: "r", occurredAt: new Date().toISOString() });
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].recipientUserId, t.ada.id);
  assert.equal(deliveries[0].type, "PAGE_VERIFICATION_DUE");
  assert.equal(deliveries[0].pageId, dueToday.id);
  assert.equal(deliveries[0].dedupeKey, `verify:${dueToday.id}:${dayOf(today)}`);
  assert.match(deliveries[0].message, /^Due today needs review/);

  // A second sweep the same day tells nobody again.
  queued.length = 0;
  await verificationsDue(now, Date.now() + 30_000);
  assert.deepEqual(dueEvents(), []);

  // The next day the UTC page comes due, once.
  await verificationsDue(new Date(now.getTime() + DAY), Date.now() + 30_000);
  assert.deepEqual(dueEvents().map((event) => event.pageId), [notYet.id]);

  // Verified again before the job ran, or no longer readable: nothing is sent.
  await api(t.ada.id).pageVerify.verify({ pageId: dueToday.id, days: 30 });
  assert.deepEqual(await planVerificationDue({ ...adaEvent, requestId: "r", occurredAt: new Date().toISOString() }), []);
  await prisma.workspaceMember.deleteMany({ where: { workspaceId: t.ws.id, userId: kiri.id } });
  const kiriEvent = events.find((event) => event.pageId === early.id);
  assert.deepEqual(await planVerificationDue({ ...kiriEvent, requestId: "r", occurredAt: new Date().toISOString() }), []);
});

test("an owner leaving clears the verification; the page then needs an owner before anyone verifies it (FR-63)", async () => {
  const t = await team();
  const doc = await page(t, t.sam, { title: "On-call guide", ...verifiedBy(t.sam, new Date(todayUtc().getTime() + 3 * DAY)) });
  assert.equal((await api(t.sam.id).home.needsYou({ all: true })).items.filter((item) => item.pageId === doc.id).length, 1);

  await withLiveChanges(() => api(t.sam.id).workspace.leave({ workspaceId: t.ws.id }));
  const left = await pageRow(doc.id);
  assert.equal(left.ownerId, null);
  assert.equal(left.verifiedAt, null);
  assert.equal(left.verificationNotifiedFor, null);
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === doc.id));
  assert.equal((await api(t.sam.id).home.needsYou({ all: true })).items.filter((item) => item.pageId === doc.id).length, 0);

  await expectCode(api(t.admin.id).pageVerify.verify({ pageId: doc.id, days: 30 }), "BAD_REQUEST", /owner/);
  // A manager assigns an owner (row 2's Share and access), then it can be verified again.
  await prisma.page.update({ where: { id: doc.id }, data: { ownerId: t.ada.id } });
  await expectCode(api(t.sam.id).pageVerify.verify({ pageId: doc.id, days: 30 }), "NOT_FOUND");
  const verified = await api(t.admin.id).pageVerify.verify({ pageId: doc.id, days: 30 });
  assert.equal(verified.verifiedByLabel, "Ade Admin");
});
