import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Channels, row 2 (H3 TDD, test plan; FRD FR-1 to FR-10, FR-28, FR-29,
// FR-64) against a real database: names and uniqueness, the creation policy,
// join, add, remove, leave, archive rules, #general protections, system
// lines, events only for public channels, live notices for private channels
// only on participants' own channels, and message search returning only
// messages the searcher can see.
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
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notifications are captured instead of queued.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options.jobId }; };

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
beforeEach(() => { sent.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `ch-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

// A call made like a request: its live notices are published when it succeeds.
const live = (work) => withLiveChanges(work);

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ch_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, admin, ada, sam, lin, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Lin Chen", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Channels", slug: `ch-${suffix().slice(0, 20)}` });
  for (const [person, role] of [[admin, "ADMIN"], [ada, "MEMBER"], [sam, "MEMBER"], [lin, "MEMBER"]]) {
    await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: person.id, role });
  }
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, admin, ada, sam, lin, outsider, general };
}

async function otherWorkspace(owner) {
  const ws = await api(owner.id).workspace.create({ name: "Elsewhere", slug: `ch-o-${suffix().slice(0, 16)}` });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, general };
}

async function expectCode(promise, code, message) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (message) assert.equal(error.message, message);
    return true;
  });
}

const ref = (t, conversationId) => ({ workspaceId: t.ws.id, conversationId });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
// Notices about one conversation; setup calls publish their own notices
// outside a request, which may arrive while a test runs.
const about = (conversationId) => published().filter((notice) => notice.t === conversationId);
const systemLines = (conversationId) => prisma.message.findMany({ where: { conversationId, kind: "SYSTEM" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const events = (subjectId) => prisma.activityEvent.findMany({ where: { subjectId }, orderBy: { createdAt: "asc" } });
const participants = async (conversationId) => (await prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true } })).map((row) => row.userId).sort();

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-1, FR-2: create and names
// ---------------------------------------------------------------------------

test("a member creates a public channel: lower-case name, creator as the only participant, one CHANNEL_CREATED event", async () => {
  const t = await team();
  const created = await live(() => api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "#Design Reviews", description: "Weekly crits", visibility: "PUBLIC" }));
  assert.equal(created.name, "design-reviews");
  const row = await prisma.conversation.findUniqueOrThrow({ where: { id: created.conversationId } });
  assert.equal(row.kind, "PUBLIC_CHANNEL");
  assert.equal(row.name, "design-reviews");
  assert.equal(row.description, "Weekly crits");
  assert.equal(row.memberCount, 1);
  assert.equal(row.createdById, t.ada.id);
  assert.equal(row.createdByLabel, "Ada Lovelace");
  assert.deepEqual(await participants(row.id), [t.ada.id]);
  const logged = await events(row.id);
  assert.deepEqual(logged.map((event) => [event.kind, event.subjectType, event.summary.name]), [["CHANNEL_CREATED", "CHANNEL", "design-reviews"]]);
  // The workspace hears about a public channel.
  assert.ok(published().some((notice) => notice.channel === `ws:${t.ws.id}` && notice.k === "conversation.changed" && notice.t === row.id));
});

test("a private channel writes no event and its notice reaches only its creator's channel", async () => {
  const t = await team();
  const created = await live(() => api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "leads", visibility: "PRIVATE" }));
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: created.conversationId } })).kind, "PRIVATE_CHANNEL");
  assert.deepEqual(await events(created.conversationId), []);
  const notices = about(created.conversationId);
  assert.ok(notices.length > 0);
  assert.ok(notices.every((notice) => notice.channel === `user:${t.ada.id}` && notice.s === "p"));
});

test("names are unique among the workspace's channels, archived ones included, and invalid names are refused", async () => {
  const t = await team();
  const first = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  await expectCode(api(t.sam.id).channel.create({ workspaceId: t.ws.id, name: "Design", visibility: "PRIVATE" }), "CONFLICT", "#design is taken. Try another name.");
  await api(t.ada.id).channel.archive(ref(t, first.conversationId));
  await expectCode(api(t.sam.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" }), "CONFLICT");
  await expectCode(api(t.sam.id).channel.create({ workspaceId: t.ws.id, name: "general", visibility: "PUBLIC" }), "CONFLICT");
  await expectCode(api(t.sam.id).channel.create({ workspaceId: t.ws.id, name: "no!", visibility: "PUBLIC" }), "BAD_REQUEST");
  await expectCode(api(t.sam.id).channel.create({ workspaceId: t.ws.id, name: "a".repeat(81), visibility: "PUBLIC" }), "BAD_REQUEST");
  await expectCode(api(t.sam.id).channel.create({ workspaceId: t.ws.id, name: "ok", description: "d".repeat(1001), visibility: "PUBLIC" }), "BAD_REQUEST");
  // Another workspace may use the same name.
  const other = await otherWorkspace(t.outsider);
  await api(t.outsider.id).channel.create({ workspaceId: other.ws.id, name: "design", visibility: "PUBLIC" });
});

test("two people creating the same name at once: one channel, one CONFLICT", async () => {
  const t = await team();
  const results = await Promise.allSettled([t.ada, t.sam].map((person) => api(person.id).channel.create({ workspaceId: t.ws.id, name: "race", visibility: "PUBLIC" })));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.find((result) => result.status === "rejected").reason.code, "CONFLICT");
  assert.equal(await prisma.conversation.count({ where: { workspaceId: t.ws.id, name: "race" } }), 1);
});

// ---------------------------------------------------------------------------
// FR-9: who can create channels
// ---------------------------------------------------------------------------

test("the creation policy: members by default; managers only when set, refused on the server; only managers change it", async () => {
  const t = await team();
  assert.deepEqual(await api(t.ada.id).channel.creationPolicy({ workspaceId: t.ws.id }), { policy: "MEMBERS", canCreate: true, canChange: false });
  assert.deepEqual(await api(t.admin.id).channel.creationPolicy({ workspaceId: t.ws.id }), { policy: "MEMBERS", canCreate: true, canChange: true });
  await expectCode(api(t.ada.id).channel.setCreationPolicy({ workspaceId: t.ws.id, policy: "MANAGERS" }), "FORBIDDEN");
  const changed = await live(() => api(t.admin.id).channel.setCreationPolicy({ workspaceId: t.ws.id, policy: "MANAGERS" }));
  assert.equal(changed.policy, "MANAGERS");
  assert.ok(published().some((notice) => notice.channel === `ws:${t.ws.id}` && notice.k === "workspace.updated"));
  assert.deepEqual(await api(t.ada.id).channel.creationPolicy({ workspaceId: t.ws.id }), { policy: "MANAGERS", canCreate: false, canChange: false });
  await expectCode(api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "nope", visibility: "PUBLIC" }), "FORBIDDEN", "Only managers can create channels in this workspace.");
  await api(t.owner.id).channel.create({ workspaceId: t.ws.id, name: "managers-may", visibility: "PUBLIC" });
  // Outsiders learn nothing.
  await expectCode(api(t.outsider.id).channel.creationPolicy({ workspaceId: t.ws.id }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).channel.create({ workspaceId: t.ws.id, name: "x", visibility: "PUBLIC" }), "FORBIDDEN");
});

// ---------------------------------------------------------------------------
// FR-3: browse and join
// ---------------------------------------------------------------------------

test("browse lists public channels with counts and joined state, by name, archived on their own tab; private channels never appear", async () => {
  const t = await team();
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", description: "Crits and reviews", visibility: "PUBLIC" });
  const old = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "old-stuff", visibility: "PUBLIC" });
  await api(t.ada.id).channel.archive(ref(t, old.conversationId));
  const secret = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "secret-plans", visibility: "PRIVATE" });

  const forSam = await api(t.sam.id).channel.browse({ workspaceId: t.ws.id });
  assert.deepEqual(forSam.map((item) => item.name), ["general", "design"]);
  assert.equal(forSam[0].joined, true);
  assert.equal(forSam[0].memberCount, 5);
  assert.deepEqual(forSam[1], { id: design.conversationId, name: "design", description: "Crits and reviews", memberCount: 1, joined: false, archivedAt: null });
  // Even the creator of a private channel never sees it in Browse.
  assert.ok(!(await api(t.ada.id).channel.browse({ workspaceId: t.ws.id })).some((item) => item.id === secret.conversationId));
  assert.deepEqual((await api(t.sam.id).channel.browse({ workspaceId: t.ws.id, archived: true })).map((item) => item.name), ["old-stuff"]);
  assert.deepEqual((await api(t.sam.id).channel.browse({ workspaceId: t.ws.id, query: "#DES" })).map((item) => item.name), ["design"]);
  assert.deepEqual((await api(t.sam.id).channel.browse({ workspaceId: t.ws.id, query: "reviews" })).map((item) => item.name), ["design"]);
  assert.deepEqual(await api(t.sam.id).channel.browse({ workspaceId: t.ws.id, query: "secret" }), []);
  await expectCode(api(t.outsider.id).channel.browse({ workspaceId: t.ws.id }), "FORBIDDEN");
});

test("joining a public channel adds a participant once, posts \"joined\" and tells the workspace; private and archived channels refuse", async () => {
  const t = await team();
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  sent.length = 0;
  await live(() => api(t.sam.id).channel.join(ref(t, design.conversationId)));
  await api(t.sam.id).channel.join(ref(t, design.conversationId));
  assert.deepEqual(await participants(design.conversationId), [t.ada.id, t.sam.id].sort());
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: design.conversationId } })).memberCount, 2);
  const lines = await systemLines(design.conversationId);
  assert.deepEqual(lines.map((line) => [line.metadata.action, line.authorId, line.body]), [["joined", t.sam.id, ""]]);
  const notices = published();
  assert.ok(notices.some((notice) => notice.channel === `ws:${t.ws.id}` && notice.k === "message.created" && notice.c === lines[0].id && notice.t === design.conversationId));
  assert.ok(notices.some((notice) => notice.channel === `ws:${t.ws.id}` && notice.k === "conversation.changed" && notice.t === design.conversationId));
  // Joining writes no activity event (only CHANNEL_* changes do).
  assert.deepEqual((await events(design.conversationId)).map((event) => event.kind), ["CHANNEL_CREATED"]);

  const secret = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "secret", visibility: "PRIVATE" });
  await expectCode(api(t.sam.id).channel.join(ref(t, secret.conversationId)), "NOT_FOUND");
  await api(t.ada.id).channel.archive(ref(t, design.conversationId));
  await expectCode(api(t.lin.id).channel.join(ref(t, design.conversationId)), "FORBIDDEN", "This channel is archived.");
  await expectCode(api(t.outsider.id).channel.join(ref(t, design.conversationId)), "FORBIDDEN");
  // A channel of another workspace is not found through this one.
  const other = await otherWorkspace(t.outsider);
  await expectCode(api(t.sam.id).channel.join({ workspaceId: t.ws.id, conversationId: other.general.id }), "NOT_FOUND");
});

test("channel operations refuse direct and group messages", async () => {
  const t = await team();
  const dm = await prisma.conversation.create({ data: { workspaceId: t.ws.id, kind: "DIRECT", dmKey: [t.ada.id, t.sam.id].sort().join(","), createdByLabel: "T", memberCount: 2 } });
  await prisma.conversationMember.createMany({ data: [t.ada, t.sam].map((person) => ({ conversationId: dm.id, workspaceId: t.ws.id, userId: person.id })) });
  await expectCode(api(t.ada.id).channel.leave(ref(t, dm.id)), "NOT_FOUND");
  await expectCode(api(t.ada.id).channel.members(ref(t, dm.id)), "NOT_FOUND");
  await expectCode(api(t.ada.id).channel.addMembers({ ...ref(t, dm.id), userIds: [t.lin.id] }), "NOT_FOUND");
});

// ---------------------------------------------------------------------------
// FR-4: add and remove
// ---------------------------------------------------------------------------

test("any participant adds workspace members; one system line; people added to a private channel get CHANNEL_ADDED", async () => {
  const t = await team();
  const secret = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "secret", visibility: "PRIVATE" });
  sent.length = 0;
  const result = await live(() => api(t.ada.id).channel.addMembers({ ...ref(t, secret.conversationId), userIds: [t.sam.id, t.lin.id] }));
  assert.equal(result.added, 2);
  assert.deepEqual(await participants(secret.conversationId), [t.ada.id, t.sam.id, t.lin.id].sort());
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: secret.conversationId } })).memberCount, 3);
  const [line] = await systemLines(secret.conversationId);
  assert.equal(line.metadata.action, "added");
  assert.deepEqual(line.metadata.userIds, [t.sam.id, t.lin.id]);
  // Private: notices only on participants' own channels, including the people just added.
  const notices = about(secret.conversationId);
  assert.ok(notices.every((notice) => notice.channel.startsWith("user:") && notice.s === "p"));
  for (const person of [t.ada, t.sam, t.lin]) assert.ok(notices.some((notice) => notice.channel === `user:${person.id}` && notice.k === "message.created"));
  const direct = queued.find((payload) => payload.kind === "direct" && payload.type === "CHANNEL_ADDED");
  assert.ok(direct, "CHANNEL_ADDED was enqueued");
  assert.deepEqual([...direct.recipientUserIds].sort(), [t.sam.id, t.lin.id].sort());
  assert.equal(direct.conversationId, secret.conversationId);
  assert.equal(direct.message, "Ada Lovelace added you to #secret.");
  // Adding people already in it changes nothing.
  assert.equal((await api(t.sam.id).channel.addMembers({ ...ref(t, secret.conversationId), userIds: [t.lin.id] })).added, 0);
  assert.equal((await systemLines(secret.conversationId)).length, 1);
  // Only workspace members can be added; non-participants cannot add.
  await expectCode(api(t.ada.id).channel.addMembers({ ...ref(t, secret.conversationId), userIds: [t.outsider.id] }), "BAD_REQUEST");
  await expectCode(api(t.owner.id).channel.addMembers({ ...ref(t, secret.conversationId), userIds: [t.owner.id] }), "NOT_FOUND");
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  await expectCode(api(t.sam.id).channel.addMembers({ ...ref(t, design.conversationId), userIds: [t.lin.id] }), "FORBIDDEN");
  // Adding to a public channel does not notify.
  queued.length = 0;
  await api(t.ada.id).channel.addMembers({ ...ref(t, design.conversationId), userIds: [t.lin.id] });
  assert.ok(!queued.some((payload) => payload.type === "CHANNEL_ADDED"));
});

test("stewards remove participants (not from #general, not themselves); members cannot", async () => {
  const t = await team();
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  await api(t.ada.id).channel.addMembers({ ...ref(t, design.conversationId), userIds: [t.sam.id, t.lin.id] });
  await expectCode(api(t.sam.id).channel.removeMember({ ...ref(t, design.conversationId), userId: t.lin.id }), "FORBIDDEN");
  await api(t.ada.id).channel.removeMember({ ...ref(t, design.conversationId), userId: t.lin.id });
  // A manager may remove from a public channel without being in it.
  await api(t.admin.id).channel.removeMember({ ...ref(t, design.conversationId), userId: t.sam.id });
  assert.deepEqual(await participants(design.conversationId), [t.ada.id]);
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: design.conversationId } })).memberCount, 1);
  assert.deepEqual((await systemLines(design.conversationId)).map((line) => [line.metadata.action, line.metadata.userIds ?? []]), [
    ["added", [t.sam.id, t.lin.id]], ["removed", [t.lin.id]], ["removed", [t.sam.id]],
  ]);
  await expectCode(api(t.ada.id).channel.removeMember({ ...ref(t, design.conversationId), userId: t.sam.id }), "NOT_FOUND");
  await expectCode(api(t.ada.id).channel.removeMember({ ...ref(t, design.conversationId), userId: t.ada.id }), "BAD_REQUEST");
  await expectCode(api(t.owner.id).channel.removeMember({ ...ref(t, t.general.id), userId: t.sam.id }), "FORBIDDEN", "Nobody can be removed from #general.");
});

test("someone removed from a private channel stops hearing about it and can no longer read it", async () => {
  const t = await team();
  const secret = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "secret", visibility: "PRIVATE" });
  await api(t.ada.id).channel.addMembers({ ...ref(t, secret.conversationId), userIds: [t.sam.id, t.lin.id] });
  sent.length = 0;
  await live(() => api(t.ada.id).channel.removeMember({ ...ref(t, secret.conversationId), userId: t.sam.id }));
  const notices = about(secret.conversationId);
  // Sam hears that it changed (it leaves the sidebar), but not the system line.
  assert.ok(notices.some((notice) => notice.channel === `user:${t.sam.id}` && notice.k === "conversation.changed"));
  assert.ok(!notices.some((notice) => notice.channel === `user:${t.sam.id}` && notice.k === "message.created"));
  assert.ok(notices.every((notice) => notice.channel.startsWith("user:")));
  await expectCode(api(t.sam.id).channel.members(ref(t, secret.conversationId)), "NOT_FOUND");
});

// ---------------------------------------------------------------------------
// FR-5, FR-8: leave and #general
// ---------------------------------------------------------------------------

test("leaving: \"left\" line, out of the channel; #general cannot be left; the last participant leaving a private channel archives it", async () => {
  const t = await team();
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  await api(t.sam.id).channel.join(ref(t, design.conversationId));
  await api(t.sam.id).channel.leave(ref(t, design.conversationId));
  assert.deepEqual(await participants(design.conversationId), [t.ada.id]);
  assert.deepEqual((await systemLines(design.conversationId)).map((line) => [line.metadata.action, line.authorId]), [["joined", t.sam.id], ["left", t.sam.id]]);
  await expectCode(api(t.sam.id).channel.leave(ref(t, design.conversationId)), "BAD_REQUEST");
  await expectCode(api(t.sam.id).channel.leave(ref(t, t.general.id)), "FORBIDDEN", "Everyone stays in #general, so it can't be left.");

  const secret = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "secret", visibility: "PRIVATE" });
  await api(t.ada.id).channel.addMembers({ ...ref(t, secret.conversationId), userIds: [t.sam.id] });
  await api(t.sam.id).channel.leave(ref(t, secret.conversationId));
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: secret.conversationId } })).archivedAt, null);
  sent.length = 0;
  await live(() => api(t.ada.id).channel.leave(ref(t, secret.conversationId)));
  const row = await prisma.conversation.findUniqueOrThrow({ where: { id: secret.conversationId } });
  assert.equal(row.memberCount, 0);
  assert.ok(row.archivedAt);
  // Ada's own sidebar still hears that it changed.
  assert.ok(published().some((notice) => notice.channel === `user:${t.ada.id}` && notice.k === "conversation.changed"));
  await expectCode(api(t.ada.id).channel.members(ref(t, secret.conversationId)), "NOT_FOUND");
});

test("#general cannot be renamed or archived, but its topic can change", async () => {
  const t = await team();
  await expectCode(api(t.owner.id).channel.update({ ...ref(t, t.general.id), name: "everyone" }), "FORBIDDEN", "#general can't be renamed.");
  await expectCode(api(t.owner.id).channel.archive(ref(t, t.general.id)), "FORBIDDEN", "#general can't be archived.");
  await api(t.sam.id).channel.update({ ...ref(t, t.general.id), topic: "Company news" });
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: t.general.id } })).topic, "Company news");
});

// ---------------------------------------------------------------------------
// FR-6: rename, topic, description
// ---------------------------------------------------------------------------

test("participants set the topic and description, stewards rename; each change posts a line and, for public channels, CHANNEL_UPDATED", async () => {
  const t = await team();
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  await api(t.sam.id).channel.join(ref(t, design.conversationId));
  await api(t.sam.id).channel.update({ ...ref(t, design.conversationId), topic: "Crits on Fridays" });
  await api(t.sam.id).channel.update({ ...ref(t, design.conversationId), description: "Design reviews" });
  // The same values again change nothing.
  await api(t.sam.id).channel.update({ ...ref(t, design.conversationId), topic: "Crits on Fridays" });
  await expectCode(api(t.sam.id).channel.update({ ...ref(t, design.conversationId), name: "design-team" }), "FORBIDDEN");
  await expectCode(api(t.lin.id).channel.update({ ...ref(t, design.conversationId), topic: "Mine now" }), "FORBIDDEN");
  const renamed = await api(t.ada.id).channel.update({ ...ref(t, design.conversationId), name: "Design Team" });
  assert.equal(renamed.name, "design-team");
  await api(t.ada.id).channel.update({ ...ref(t, design.conversationId), topic: "" });
  const row = await prisma.conversation.findUniqueOrThrow({ where: { id: design.conversationId } });
  assert.deepEqual([row.name, row.topic, row.description], ["design-team", null, "Design reviews"]);
  assert.deepEqual((await systemLines(design.conversationId)).map((line) => [line.metadata.action, line.metadata.topic ?? line.metadata.name ?? null]), [
    ["joined", null], ["topic", "Crits on Fridays"], ["description", null], ["renamed", "design-team"], ["topic", null],
  ]);
  const logged = await events(design.conversationId);
  assert.deepEqual(logged.map((event) => [event.kind, event.summary.change ?? null, event.summary.name, event.summary.previousName ?? null]), [
    ["CHANNEL_CREATED", null, "design", null],
    ["CHANNEL_UPDATED", "topic", "design", null],
    ["CHANNEL_UPDATED", "description", "design", null],
    ["CHANNEL_UPDATED", "renamed", "design-team", "design"],
    ["CHANNEL_UPDATED", "topic", "design-team", null],
  ]);
  // Activity summaries never carry the topic text itself.
  assert.ok(logged.every((event) => !JSON.stringify(event.summary).includes("Crits")));
  await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "taken", visibility: "PUBLIC" });
  await expectCode(api(t.ada.id).channel.update({ ...ref(t, design.conversationId), name: "taken" }), "CONFLICT", "#taken is taken. Try another name.");
  // A manager renames a public channel without being in it.
  await api(t.admin.id).channel.update({ ...ref(t, design.conversationId), name: "design-guild" });
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: design.conversationId } })).name, "design-guild");
});

test("private channel changes write no events and notify participants only", async () => {
  const t = await team();
  const secret = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "secret", visibility: "PRIVATE" });
  await api(t.ada.id).channel.addMembers({ ...ref(t, secret.conversationId), userIds: [t.sam.id] });
  sent.length = 0;
  await live(() => api(t.sam.id).channel.update({ ...ref(t, secret.conversationId), topic: "Hush" }));
  await live(() => api(t.ada.id).channel.update({ ...ref(t, secret.conversationId), name: "hush" }));
  await live(() => api(t.ada.id).channel.archive(ref(t, secret.conversationId)));
  await live(() => api(t.ada.id).channel.unarchive(ref(t, secret.conversationId)));
  assert.deepEqual(await events(secret.conversationId), []);
  const notices = about(secret.conversationId);
  assert.ok(notices.length > 0);
  assert.ok(notices.every((notice) => notice.s === "p" && [`user:${t.ada.id}`, `user:${t.sam.id}`].includes(notice.channel)));
  // A manager outside the private channel cannot see or change it.
  await expectCode(api(t.owner.id).channel.update({ ...ref(t, secret.conversationId), name: "mine" }), "NOT_FOUND");
  await expectCode(api(t.owner.id).channel.archive(ref(t, secret.conversationId)), "NOT_FOUND");
});

// ---------------------------------------------------------------------------
// FR-7: archive and unarchive
// ---------------------------------------------------------------------------

test("archiving: stewards only, read-only for everyone (no joining, adding or editing), still in Browse → Archived; unarchiving restores it", async () => {
  const t = await team();
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  await api(t.ada.id).channel.addMembers({ ...ref(t, design.conversationId), userIds: [t.sam.id] });
  await expectCode(api(t.sam.id).channel.archive(ref(t, design.conversationId)), "FORBIDDEN");
  await api(t.ada.id).channel.archive(ref(t, design.conversationId));
  await api(t.ada.id).channel.archive(ref(t, design.conversationId));
  const row = await prisma.conversation.findUniqueOrThrow({ where: { id: design.conversationId } });
  assert.ok(row.archivedAt);
  assert.equal(row.archivedById, t.ada.id);
  await expectCode(api(t.sam.id).channel.update({ ...ref(t, design.conversationId), topic: "x" }), "FORBIDDEN", "This channel is archived.");
  await expectCode(api(t.ada.id).channel.update({ ...ref(t, design.conversationId), topic: "x" }), "FORBIDDEN", "This channel is archived. Unarchive it to post.");
  await expectCode(api(t.sam.id).channel.addMembers({ ...ref(t, design.conversationId), userIds: [t.lin.id] }), "FORBIDDEN");
  await expectCode(api(t.lin.id).channel.join(ref(t, design.conversationId)), "FORBIDDEN");
  // Archived is still readable: members are listed and it shows in Browse → Archived.
  assert.equal((await api(t.lin.id).channel.members(ref(t, design.conversationId))).length, 2);
  assert.ok((await api(t.lin.id).channel.browse({ workspaceId: t.ws.id, archived: true })).some((item) => item.id === design.conversationId));
  await expectCode(api(t.sam.id).channel.unarchive(ref(t, design.conversationId)), "FORBIDDEN");
  await api(t.admin.id).channel.unarchive(ref(t, design.conversationId));
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: design.conversationId } })).archivedAt, null);
  await api(t.lin.id).channel.join(ref(t, design.conversationId));
  assert.deepEqual((await systemLines(design.conversationId)).map((line) => line.metadata.action), ["added", "archived", "unarchived", "joined"]);
  assert.deepEqual((await events(design.conversationId)).map((event) => event.kind), ["CHANNEL_CREATED", "CHANNEL_ARCHIVED", "CHANNEL_UNARCHIVED"]);
});

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

test("members lists participants by name with role and stewardship; outsiders see nothing", async () => {
  const t = await team();
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  await api(t.ada.id).channel.addMembers({ ...ref(t, design.conversationId), userIds: [t.sam.id, t.admin.id] });
  const people = await api(t.lin.id).channel.members(ref(t, design.conversationId));
  assert.deepEqual(people.map((person) => [person.label, person.role, person.steward]), [
    ["Ada Lovelace", "MEMBER", true], ["Ade Admin", "ADMIN", true], ["Sam Okoro", "MEMBER", false],
  ]);
  await expectCode(api(t.outsider.id).channel.members(ref(t, design.conversationId)), "NOT_FOUND");
});

// ---------------------------------------------------------------------------
// FR-28: message search
// ---------------------------------------------------------------------------

test("search finds messages only where the searcher can see them: public channels, private conversations they are in, never deleted or other workspaces", async () => {
  const t = await team();
  const word = `zebra${suffix().slice(0, 8)}`;
  const design = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "design", visibility: "PUBLIC" });
  const secret = await api(t.ada.id).channel.create({ workspaceId: t.ws.id, name: "secret", visibility: "PRIVATE" });
  const dm = await prisma.conversation.create({ data: { workspaceId: t.ws.id, kind: "DIRECT", dmKey: [t.ada.id, t.lin.id].sort().join(","), createdByLabel: "T", memberCount: 2 } });
  await prisma.conversationMember.createMany({ data: [t.ada, t.lin].map((person) => ({ conversationId: dm.id, workspaceId: t.ws.id, userId: person.id })) });
  const other = await otherWorkspace(t.outsider);
  // Messages written directly: row 3 builds the send path.
  const write = (conversationId, workspaceId, author, body, extra = {}) => prisma.message.create({ data: { workspaceId, conversationId, authorId: author.id, authorLabel: author.name, body, ...extra } });
  const inPublic = await write(design.conversationId, t.ws.id, t.ada, `The ${word} plan for the public channel`);
  const inPrivate = await write(secret.conversationId, t.ws.id, t.ada, `The ${word} plan for the private channel`);
  const inDirect = await write(dm.id, t.ws.id, t.ada, `The ${word} plan in a direct message`);
  await write(design.conversationId, t.ws.id, t.ada, `A removed ${word} that stays deleted`, { deletedAt: new Date() });
  await write(design.conversationId, t.ws.id, t.ada, `${word} system`, { kind: "SYSTEM" });
  const elsewhere = await write(other.general.id, other.ws.id, t.outsider, `The ${word} plan elsewhere`);

  const ids = async (person, input = {}) => (await api(person.id).search.query({ query: word, ...input })).items.map((item) => item.id).sort();
  // Sam: a member, not in the private channel or the direct message.
  assert.deepEqual(await ids(t.sam), [inPublic.id]);
  // Ada: in all three.
  assert.deepEqual(await ids(t.ada), [inPublic.id, inPrivate.id, inDirect.id].sort());
  // Lin: the public channel and her direct message.
  assert.deepEqual(await ids(t.lin), [inPublic.id, inDirect.id].sort());
  // The owner has no read bypass for private conversations (PRD decision).
  assert.deepEqual(await ids(t.owner), [inPublic.id]);
  // Someone outside the workspace sees only their own workspace's message.
  assert.deepEqual(await ids(t.outsider), [elsewhere.id]);

  const result = (await api(t.ada.id).search.query({ query: word })).items;
  const pub = result.find((item) => item.id === inPublic.id);
  assert.equal(pub.type, "MESSAGE");
  assert.equal(pub.title, "#design");
  assert.equal(pub.conversationId, design.conversationId);
  assert.equal(pub.discussionId, null);
  assert.equal(pub.author, "Ada Lovelace");
  assert.match(pub.snippet, /\u0002/);
  assert.equal(result.find((item) => item.id === inDirect.id).title, "Lin Chen");
  assert.equal(result.find((item) => item.id === inPrivate.id).title, "#secret");

  // The existing filters apply: type, workspace, author and status.
  assert.deepEqual(await ids(t.ada, { types: ["MESSAGE"], workspaceId: t.ws.id, authorId: t.ada.id }), [inPublic.id, inPrivate.id, inDirect.id].sort());
  assert.deepEqual(await ids(t.ada, { types: ["DECISION"] }), []);
  assert.deepEqual(await ids(t.ada, { authorId: t.sam.id }), []);
  assert.deepEqual(await ids(t.ada, { status: "DECIDED" }), []);
  // Leaving the private channel takes its messages out of the results.
  await api(t.ada.id).channel.addMembers({ ...ref(t, secret.conversationId), userIds: [t.sam.id] });
  assert.ok((await ids(t.sam)).includes(inPrivate.id));
  await api(t.sam.id).channel.leave(ref(t, secret.conversationId));
  assert.ok(!(await ids(t.sam)).includes(inPrivate.id));
});
