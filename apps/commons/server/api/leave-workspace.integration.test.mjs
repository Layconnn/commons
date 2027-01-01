import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Leaving a workspace (settings PRD, FR-14) against a real database and Redis:
// a member or admin leaves on their own, an owner is told to transfer
// ownership first, and the workspace's activity says who left. Leaving or
// being removed also deletes the member's cached AI output there, and later
// answers leave out what they lost (H6 FRD, FR-48; TDD, row 8).
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
// CI has no Gemini key (H6 NFR-3): the fake model is installed below.
for (const name of ["GOOGLE_GENERATIVE_AI_API_KEY", "AI_FAKE_MODEL", "AI_MODEL_ID", "AI_DATA_TERMS", "AI_DAILY_CAP"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { workspaceRouter } = jiti("./routers/workspace.router.ts");
const { preferencesRouter } = jiti("./routers/preferences.router.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { askRouter } = jiti("./routers/ask.router.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { setModelForTests } = jiti("../ai/model.ts");
const { fakeModel } = jiti("../ai/fake-model.ts");
const { clearBusy } = jiti("../ai/quota.ts");
const { writeCache } = jiti("../ai/cache.ts");
const { resolveCitations } = jiti("../ai/citations.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
const noLimits = { limit: async () => ({ success: true }) };
setRateLimitStore(noLimits);

const suffix = () => randomUUID().replaceAll("-", "").slice(0, 12);
const createdUserIds = [];

const context = (userId) => ({
  user: { id: userId }, requestId: `leave-${suffix()}`, headers: new Headers(),
  requestMethod: "POST", ip: null, responseHeaders: new Headers(),
});
const workspaces = (userId) => workspaceRouter.createCaller(context(userId));

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `lv_${unique}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [maya, sam, lee] = await Promise.all(["Maya", "Sam", "Lee"].map(user));
  const ws = await prisma.workspace.create({ data: { name: "Platform", slug: `lv-${suffix()}`, ownerId: maya.id } });
  await prisma.workspaceMember.createMany({ data: [
    { workspaceId: ws.id, userId: maya.id, role: "OWNER" },
    { workspaceId: ws.id, userId: sam.id, role: "MEMBER" },
    { workspaceId: ws.id, userId: lee.id, role: "ADMIN" },
  ] });
  return { ws, maya, sam, lee };
}

const listed = async (userId) => (await workspaces(userId).listForUser({ take: 20 })).items.map((item) => item.workspaceId);

after(async () => {
  setModelForTests(null);
  await clearBusy();
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  redis.disconnect();
});

test("a member leaves: access ends, settings for that workspace go, and the activity says so", async () => {
  const { ws, maya, sam } = await team();
  await preferencesRouter.createCaller(context(sam.id)).update({ startPage: "default", defaultWorkspaceId: ws.id });
  await preferencesRouter.createCaller(context(sam.id)).setNotificationLevel({ workspaceId: ws.id, level: "INVOLVED" });
  await prisma.userPreference.update({ where: { userId: sam.id }, data: { lastWorkspaceId: ws.id } });
  assert.deepEqual(await listed(sam.id), [ws.id]); // cached now

  assert.deepEqual(await workspaces(sam.id).leave({ workspaceId: ws.id }), { success: true });
  assert.equal(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: sam.id } }), 0);
  assert.deepEqual(await listed(sam.id), []);
  await assert.rejects(workspaces(sam.id).getById({ workspaceId: ws.id }), (error) => error.code === "NOT_FOUND" || error.code === "FORBIDDEN");
  assert.equal(await prisma.workspaceNotificationLevel.count({ where: { userId: sam.id } }), 0);
  const prefs = await prisma.userPreference.findUniqueOrThrow({ where: { userId: sam.id } });
  assert.equal(prefs.defaultWorkspaceId, null);
  assert.equal(prefs.lastWorkspaceId, null);

  const event = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: ws.id, kind: "MEMBER_REMOVED" } });
  assert.equal(event.actorUserId, sam.id);
  assert.equal(event.subjectId, sam.id);
  assert.deepEqual(event.summary, { member: "Sam", previousRole: "MEMBER", left: true });
  // The rest of the team carries on.
  assert.equal(await prisma.workspaceMember.count({ where: { workspaceId: ws.id } }), 2);
  assert.ok((await listed(maya.id)).includes(ws.id));
});

test("an admin can leave; an owner is told to transfer ownership first", async () => {
  const { ws, maya, lee } = await team();
  await assert.rejects(workspaces(maya.id).leave({ workspaceId: ws.id }), (error) => error.code === "CONFLICT" && /Transfer ownership/.test(error.message));
  assert.equal(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: maya.id } }), 1);

  await workspaces(lee.id).leave({ workspaceId: ws.id });
  assert.equal(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: lee.id } }), 0);

  // After a transfer, the former owner can leave.
  await workspaces(maya.id).transferOwnership({ workspaceId: ws.id, newOwnerUserId: (await prisma.workspaceMember.findFirstOrThrow({ where: { workspaceId: ws.id, role: "MEMBER" } })).userId });
  await workspaces(maya.id).leave({ workspaceId: ws.id });
  assert.equal(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, role: "OWNER" } }), 1);
});

test("leaving a workspace you're not in, or twice, is not found", async () => {
  const { ws, sam } = await team();
  const outsider = await user("Outsider");
  await assert.rejects(workspaces(outsider.id).leave({ workspaceId: ws.id }), (error) => error.code === "NOT_FOUND");
  await workspaces(sam.id).leave({ workspaceId: ws.id });
  await assert.rejects(workspaces(sam.id).leave({ workspaceId: ws.id }), (error) => error.code === "NOT_FOUND");
});

// Intelligence (H6 FRD, FR-48): the fake model answers, never Google.
const aiOn = (workspaceId, ownerId) => prisma.workspace.update({ where: { id: workspaceId }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: ownerId, aiChangedAt: new Date() } });
const ask = (userId, workspaceId, question) => withLiveChanges(() => askRouter.createCaller(context(userId)).ask({ workspaceId, question }));
const cached = (workspaceId, userId) => prisma.aiCache.count({ where: { workspaceId, userId } });

test("leaving or being removed deletes the member's cached AI output there, and later answers leave out what they lost (H6 FR-48)", async () => {
  const sent = [];
  setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined, publishDoc: async () => undefined });
  setModelForTests(fakeModel());
  await clearBusy();
  try {
    const { ws, maya, sam, lee } = await team();
    const other = await prisma.workspace.create({ data: { name: "Elsewhere", slug: `lv-${suffix()}`, ownerId: maya.id } });
    await prisma.workspaceMember.createMany({ data: [{ workspaceId: other.id, userId: maya.id, role: "OWNER" }, { workspaceId: other.id, userId: sam.id, role: "MEMBER" }] });
    await aiOn(ws.id, maya.id);
    await aiOn(other.id, maya.id);
    await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: maya.id, title: "Marmot search notes", body: "We chose marmot search in Postgres for the platform." } });
    await prisma.discussion.create({ data: { workspaceId: other.id, authorId: maya.id, title: "Marmot search elsewhere", body: "Elsewhere marmot search runs on a hosted service." } });

    // Sam and Lee ask in the workspace; Sam also asks elsewhere.
    const answer = await ask(sam.id, ws.id, "What did we choose for marmot search?");
    assert.equal(answer.status, "ANSWERED");
    assert.ok(answer.sources.length >= 1 && answer.sources.every((source) => source.href.startsWith(`/workspace/${ws.id}/`)));
    assert.equal((await ask(lee.id, ws.id, "What did we choose for marmot search?")).status, "ANSWERED");
    assert.equal((await ask(sam.id, other.id, "What did we choose for marmot search?")).status, "ANSWERED");
    // A shared output (the digest brief) belongs to the workspace, not to Sam.
    await writeCache({ key: `digest-${suffix()}`, workspaceId: ws.id, userId: null, feature: "DIGEST", output: { bullets: [] }, sources: [], sourceHash: "none", usageId: null, ttlMs: 60_000 });
    assert.equal(await cached(ws.id, sam.id), 1);
    const kept = await prisma.aiCache.findFirstOrThrow({ where: { workspaceId: ws.id, userId: sam.id } });

    await workspaces(sam.id).leave({ workspaceId: ws.id });
    // Their cached output there is gone; elsewhere, Lee's and the shared one stay.
    assert.equal(await cached(ws.id, sam.id), 0);
    assert.equal(await cached(other.id, sam.id), 1);
    assert.equal(await cached(ws.id, lee.id), 1);
    assert.equal(await cached(ws.id, null), 1);
    // They can no longer ask there, and an answer cached before they left
    // keeps none of the workspace's sources when it is re-checked.
    await assert.rejects(ask(sam.id, ws.id, "What did we choose for marmot search?"), (error) => error.code === "NOT_FOUND" || error.code === "FORBIDDEN");
    const rechecked = await resolveCitations(prisma, { userId: sam.id, terms: "free" }, kept.output, kept.sources, ["paragraphs[]"]);
    assert.deepEqual([rechecked.kept, rechecked.sources.length], [0, 0]);
    // Elsewhere they still get answers, from that workspace only.
    const elsewhere = await ask(sam.id, other.id, "Where does marmot search run elsewhere?");
    assert.equal(elsewhere.status, "ANSWERED");
    assert.ok(elsewhere.sources.every((source) => source.href.startsWith(`/workspace/${other.id}/`)));

    // A manager removing a member deletes theirs too.
    await workspaces(maya.id).removeMember({ workspaceId: ws.id, userId: lee.id });
    assert.equal(await cached(ws.id, lee.id), 0);
    assert.equal(await cached(ws.id, null), 1);
  } finally {
    setLiveDriverForTests(undefined);
  }
});

// Enterprise (H7 FRD, FR-8, FR-11, FR-16, FR-22; TDD, row 12).
const { appRouter } = jiti("./root.ts");
const { effectiveCapabilities } = jiti("../enterprise/capabilities.ts");
// Being added to a team plans a notification; the queue is not under test here.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async () => undefined;
const api = (userId) => appRouter.createCaller(context(userId));

test("leaving or being removed takes a member out of their teams, team channels and personal grants, and coming back restores none of them (H7 FR-8, FR-11, FR-16)", async () => {
  const { ws, maya, sam, lee } = await team();
  const other = await prisma.workspace.create({ data: { name: "Elsewhere", slug: `lv-${suffix()}`, ownerId: maya.id } });
  await prisma.workspaceMember.createMany({ data: [{ workspaceId: other.id, userId: maya.id, role: "OWNER" }, { workspaceId: other.id, userId: sam.id, role: "MEMBER" }] });
  const people = [sam.id, lee.id];
  const platform = await api(maya.id).team.create({ workspaceId: ws.id, name: "Platform", handle: "platform", memberIds: people, leadIds: [sam.id] });
  const elsewhere = await api(maya.id).team.create({ workspaceId: other.id, name: "Platform", handle: "platform", memberIds: [sam.id], leadIds: [] });
  const { conversationId } = await api(maya.id).channel.create({ workspaceId: ws.id, name: `launch-${suffix().slice(0, 6)}`, visibility: "PRIVATE" });
  await api(maya.id).team.addToChannel({ teamId: platform.id, conversationId });
  assert.equal(await prisma.conversationMember.count({ where: { conversationId, viaTeamId: platform.id } }), 2);
  await api(maya.id).permissions.addGrant({ workspaceId: ws.id, capability: "VIEW_AUDIT_LOG", target: { userId: sam.id } });
  assert.ok((await effectiveCapabilities(ws.id, sam.id)).caps.VIEW_AUDIT_LOG, "granted, and cached now");

  await workspaces(sam.id).leave({ workspaceId: ws.id });
  await workspaces(maya.id).removeMember({ workspaceId: ws.id, userId: lee.id });
  const here = { workspaceId: ws.id, userId: { in: people } };
  for (const model of ["teamMember", "capabilityGrant", "conversationMember"]) assert.equal(await prisma[model].count({ where: here }), 0, model);
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).memberCount, 1);
  // The team, its channel and their team in another workspace stay.
  assert.equal(await prisma.conversationTeam.count({ where: { teamId: platform.id, conversationId } }), 1);
  assert.deepEqual((await api(maya.id).team.get({ workspaceId: ws.id, handle: "platform" })).members, []);
  assert.equal(await prisma.teamMember.count({ where: { teamId: elsewhere.id, userId: sam.id } }), 1);

  // Back in the workspace, as a plain member.
  await workspaces(maya.id).addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const back = await effectiveCapabilities(ws.id, sam.id);
  assert.deepEqual([back.role, back.caps.VIEW_AUDIT_LOG], ["MEMBER", undefined]);
  assert.equal(await prisma.teamMember.count({ where: here }), 0);
});

test("a guest who leaves loses what was shared with them there, and only there (H7 FR-22)", async () => {
  const { ws, maya, sam } = await team();
  const gus = await user("Gus");
  const other = await prisma.workspace.create({ data: { name: "Elsewhere", slug: `lv-${suffix()}`, ownerId: maya.id } });
  await prisma.workspaceMember.create({ data: { workspaceId: other.id, userId: maya.id, role: "OWNER" } });
  const shared = {};
  for (const workspaceId of [ws.id, other.id]) {
    await prisma.workspaceMember.create({ data: { workspaceId, userId: gus.id, role: "GUEST", guestExpiresAt: new Date(Date.now() + 86_400_000) } });
    const { conversationId } = await api(maya.id).channel.create({ workspaceId, name: `partners-${suffix().slice(0, 6)}`, visibility: "PRIVATE" });
    await api(maya.id).guest.addGrant({ workspaceId, userId: gus.id, grant: { kind: "CHANNEL", targetId: conversationId } });
    shared[workspaceId] = conversationId;
  }
  assert.equal((await api(gus.id).guest.sharedWithMe({ workspaceId: ws.id })).channels.length, 1);

  await workspaces(gus.id).leave({ workspaceId: ws.id });
  assert.equal(await prisma.guestGrant.count({ where: { workspaceId: ws.id, userId: gus.id } }), 0);
  assert.equal(await prisma.conversationMember.count({ where: { conversationId: shared[ws.id], userId: gus.id } }), 0);
  await assert.rejects(api(gus.id).guest.sharedWithMe({ workspaceId: ws.id }), (error) => error.code === "NOT_FOUND" || error.code === "FORBIDDEN");
  // The other workspace still shares its channel, and members are untouched.
  assert.equal((await api(gus.id).guest.sharedWithMe({ workspaceId: other.id })).channels.length, 1);
  assert.equal(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: sam.id } }), 1);
});
