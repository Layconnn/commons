import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Signature depth, row 8 (H2 TDD, Test plan): saved views against a real
// database. Covers saving a page and its filters, cleaned by the codec
// (FR-37); the 50-view limit, also under concurrent saves; renaming, moving up
// and down, and deleting; views being personal, managers included (FR-38,
// NFR-7); and a view naming a member who left opening without that filter,
// saying so (FR-38); and views in the account export and gone on erasure
// (TDD, Security and privacy).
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
const { accountService } = jiti("../services/account.service.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(user) {
  return appRouter.createCaller({
    user: { id: user.id }, requestId: `saved-view-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `views_${unique}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function workspace(owner, members = []) {
  const ws = await prisma.workspace.create({ data: { name: `WS ${suffix().slice(0, 6)}`, slug: `views-${suffix()}`, ownerId: owner.id } });
  await prisma.workspaceMember.createMany({ data: [
    { workspaceId: ws.id, userId: owner.id, role: "OWNER" },
    ...members.map(([member, role]) => ({ workspaceId: ws.id, userId: member.id, role })),
  ] });
  return ws;
}

async function rejects(promise, code, message) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (message) assert.equal(error.message, message);
    return true;
  });
}

const names = (list) => list.views.map((view) => view.name);

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  redis.disconnect();
});

test("a member saves a page and its filters; the query is the codec's and reopens the same page (FR-37)", async () => {
  const owner = await user("Olu");
  const ws = await workspace(owner);

  const empty = await api(owner).savedView.list({ workspaceId: ws.id });
  assert.deepEqual(empty, { views: [], limit: 50 });

  const saved = await api(owner).savedView.create({ workspaceId: ws.id, name: "  Decided ADRs ", page: "DECISIONS", query: "?status=DECIDED&junk=1&type=ADR&type=RFC" });
  assert.equal(typeof saved.id, "string");
  assert.deepEqual(saved.views.map(({ name, page, query, href, dropped }) => ({ name, page, query, href, dropped })), [
    { name: "Decided ADRs", page: "DECISIONS", query: "type=ADR&status=DECIDED", href: `/workspace/${ws.id}/decisions?type=ADR&status=DECIDED`, dropped: [] },
  ]);
  const row = await prisma.savedView.findUnique({ where: { id: saved.id } });
  assert.equal(row.query, "type=ADR&status=DECIDED");

  // Pages keep only their own filters; the discussions list has none.
  await api(owner).savedView.create({ workspaceId: ws.id, name: "Timeline", page: "TIMELINE", query: "health=no-owner&confidence=LOW" });
  const talk = await api(owner).savedView.create({ workspaceId: ws.id, name: "All talk", page: "DISCUSSIONS", query: "type=ADR" });
  assert.deepEqual(talk.views.map((view) => [view.name, view.href]), [
    ["Decided ADRs", `/workspace/${ws.id}/decisions?type=ADR&status=DECIDED`],
    ["Timeline", `/workspace/${ws.id}/decisions/timeline?confidence=LOW`],
    ["All talk", `/workspace/${ws.id}/discussions`],
  ]);

  // Names are 1 to 60 characters.
  await rejects(api(owner).savedView.create({ workspaceId: ws.id, name: "   ", page: "DECISIONS", query: "" }), "BAD_REQUEST");
  await rejects(api(owner).savedView.create({ workspaceId: ws.id, name: "x".repeat(61), page: "DECISIONS", query: "" }), "BAD_REQUEST");
  // Nothing is written to the workspace's activity: views are personal.
  assert.equal(await prisma.activityEvent.count({ where: { workspaceId: ws.id } }), 0);
});

test("up to 50 views per member per workspace, also when saves race (FR-37)", async () => {
  const [owner, sam] = await Promise.all([user("Olu"), user("Sam")]);
  const ws = await workspace(owner, [[sam, "MEMBER"]]);
  const other = await workspace(owner);
  await prisma.savedView.createMany({ data: Array.from({ length: 48 }, (_, position) => ({ userId: owner.id, workspaceId: ws.id, name: `View ${position}`, page: "DECISIONS", query: "", position })) });

  const results = await Promise.allSettled([1, 2, 3, 4].map((n) => api(owner).savedView.create({ workspaceId: ws.id, name: `Race ${n}`, page: "DECISIONS", query: "" })));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 2);
  for (const result of results.filter((item) => item.status === "rejected")) {
    assert.equal(result.reason.code, "CONFLICT");
    assert.equal(result.reason.message, "You can keep up to 50 views in a workspace. Delete one to save another.");
  }
  assert.equal(await prisma.savedView.count({ where: { userId: owner.id, workspaceId: ws.id } }), 50);
  const list = await api(owner).savedView.list({ workspaceId: ws.id });
  assert.equal(list.views.length, 50);
  assert.deepEqual(list.views.map((view) => view.name).slice(0, 2), ["View 0", "View 1"]);

  // The limit is per member and per workspace.
  await api(sam).savedView.create({ workspaceId: ws.id, name: "Sam's", page: "DECISIONS", query: "" });
  await api(owner).savedView.create({ workspaceId: other.id, name: "Elsewhere", page: "DECISIONS", query: "" });
  // Deleting one makes room again.
  await api(owner).savedView.delete({ viewId: list.views[0].id });
  await api(owner).savedView.create({ workspaceId: ws.id, name: "Room again", page: "DECISIONS", query: "" });
});

test("rename, move up and down, and delete; the ends stay put and gaps never stick (FR-38)", async () => {
  const owner = await user("Olu");
  const ws = await workspace(owner);
  const make = (name) => api(owner).savedView.create({ workspaceId: ws.id, name, page: "DECISIONS", query: "" });
  const a = await make("A"); const b = await make("B"); const c = await make("C");

  assert.deepEqual(names(await api(owner).savedView.rename({ viewId: b.id, name: " Bee " })), ["A", "Bee", "C"]);
  await rejects(api(owner).savedView.rename({ viewId: b.id, name: "" }), "BAD_REQUEST");

  assert.deepEqual(names(await api(owner).savedView.move({ viewId: c.id, direction: "up" })), ["A", "C", "Bee"]);
  assert.deepEqual(names(await api(owner).savedView.move({ viewId: a.id, direction: "up" })), ["A", "C", "Bee"]);
  assert.deepEqual(names(await api(owner).savedView.move({ viewId: b.id, direction: "down" })), ["A", "C", "Bee"]);
  assert.deepEqual(names(await api(owner).savedView.move({ viewId: a.id, direction: "down" })), ["C", "A", "Bee"]);

  // A delete leaves a gap; ties from older rows are ordered by id. Moves still swap neighbours.
  assert.deepEqual(names(await api(owner).savedView.delete({ viewId: a.id })), ["C", "Bee"]);
  await prisma.savedView.updateMany({ where: { workspaceId: ws.id }, data: { position: 7 } });
  const tied = names(await api(owner).savedView.list({ workspaceId: ws.id }));
  const moved = await api(owner).savedView.move({ viewId: (await prisma.savedView.findFirst({ where: { workspaceId: ws.id, name: tied[1] } })).id, direction: "up" });
  assert.deepEqual(names(moved), [tied[1], tied[0]]);
  const positions = await prisma.savedView.findMany({ where: { workspaceId: ws.id }, orderBy: { position: "asc" }, select: { position: true } });
  assert.deepEqual(positions.map((row) => row.position), [0, 1]);

  await rejects(api(owner).savedView.delete({ viewId: a.id }), "NOT_FOUND", "Saved view not found.");
});

test("views are personal: nobody else sees or changes them, managers included (FR-38, NFR-7)", async () => {
  const [owner, admin, sam, outsider] = await Promise.all([user("Olu"), user("Ada"), user("Sam"), user("Out")]);
  const ws = await workspace(owner, [[admin, "ADMIN"], [sam, "MEMBER"]]);
  const mine = await api(sam).savedView.create({ workspaceId: ws.id, name: "Sam's view", page: "DECISIONS", query: "status=PROPOSED" });

  for (const someone of [owner, admin]) {
    assert.deepEqual((await api(someone).savedView.list({ workspaceId: ws.id })).views, []);
    await rejects(api(someone).savedView.rename({ viewId: mine.id, name: "Mine now" }), "NOT_FOUND", "Saved view not found.");
    await rejects(api(someone).savedView.move({ viewId: mine.id, direction: "up" }), "NOT_FOUND");
    await rejects(api(someone).savedView.delete({ viewId: mine.id }), "NOT_FOUND");
  }
  await rejects(api(outsider).savedView.list({ workspaceId: ws.id }), "FORBIDDEN");
  await rejects(api(outsider).savedView.create({ workspaceId: ws.id, name: "Sneaky", page: "DECISIONS", query: "" }), "FORBIDDEN");
  assert.equal((await prisma.savedView.findUnique({ where: { id: mine.id } })).name, "Sam's view");

  // A member who left keeps nothing they can reach in that workspace.
  await prisma.workspaceMember.deleteMany({ where: { workspaceId: ws.id, userId: sam.id } });
  await rejects(api(sam).savedView.list({ workspaceId: ws.id }), "FORBIDDEN");
  await rejects(api(sam).savedView.rename({ viewId: mine.id, name: "Still mine?" }), "FORBIDDEN");
  await rejects(api(sam).savedView.create({ workspaceId: ws.id, name: "After leaving", page: "DECISIONS", query: "" }), "FORBIDDEN");
});

test("a view naming a member who left opens without that filter and says so (FR-38)", async () => {
  const [owner, sam] = await Promise.all([user("Olu"), user("Sam")]);
  const ws = await workspace(owner, [[sam, "MEMBER"]]);
  const saved = await api(owner).savedView.create({ workspaceId: ws.id, name: "Sam's decisions", page: "DECISIONS", query: `owner=${sam.id}&status=DECIDED` });
  const unowned = await api(owner).savedView.create({ workspaceId: ws.id, name: "No owner", page: "DECISIONS", query: "owner=none" });
  const before = saved.views.find((view) => view.id === saved.id);
  assert.deepEqual(before.dropped, []);
  assert.equal(before.href, `/workspace/${ws.id}/decisions?owner=${sam.id}&status=DECIDED`);

  await prisma.workspaceMember.deleteMany({ where: { workspaceId: ws.id, userId: sam.id } });
  const list = await api(owner).savedView.list({ workspaceId: ws.id });
  const after = list.views.find((view) => view.id === saved.id);
  assert.deepEqual(after.dropped, ["owner"]);
  assert.equal(after.query, "status=DECIDED");
  assert.equal(after.href, `/workspace/${ws.id}/decisions?status=DECIDED&view=${saved.id}`);
  // "No owner" is not a member and stays.
  assert.deepEqual(list.views.find((view) => view.id === unowned.id).dropped, []);

  // A value the codec no longer knows is dropped the same way.
  await prisma.savedView.update({ where: { id: unowned.id }, data: { query: "type=MEMO&status=DECIDED" } });
  const stale = (await api(owner).savedView.list({ workspaceId: ws.id })).views.find((view) => view.id === unowned.id);
  assert.deepEqual([stale.dropped, stale.query], [["type"], "status=DECIDED"]);
});

test("saved views are in the account export and deleted when the account is erased (TDD, Security and privacy)", async () => {
  const [owner, sam] = await Promise.all([user("Olu"), user("Sam")]);
  const ws = await workspace(owner, [[sam, "MEMBER"]]);
  await api(sam).savedView.create({ workspaceId: ws.id, name: "Mine", page: "TIMELINE", query: "type=ADR" });

  const exported = await accountService.exportData(sam.id);
  assert.deepEqual(exported.savedViews.map(({ workspaceId, name, page, query, position }) => ({ workspaceId, name, page, query, position })), [
    { workspaceId: ws.id, name: "Mine", page: "TIMELINE", query: "type=ADR", position: 0 },
  ]);

  // Closed more than 30 days ago, so the next run erases the account.
  await prisma.user.update({ where: { id: sam.id }, data: { closedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) } });
  await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 30_000 });
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: sam.id } })).erasedAt);
  assert.equal(await prisma.savedView.count({ where: { userId: sam.id } }), 0);
});
