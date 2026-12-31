import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Pages, row 2 (H4 TDD, test plan; FRD FR-1 to FR-12, FR-70, FR-72, NFR-2,
// NFR-3, NFR-7) against a real database: create with access inheritance; the
// tree's order, two levels and lazy children; move rules (cycle, depth,
// private) and concurrent moves; access, page editors and owners per level
// and role; trash a subtree, restore to the old parent or the top level,
// delete forever and the sweep's purge after 30 days; the browser's filters;
// saved pages; search (only readable, not trashed, not templates, verified
// first); live notices (private pages only to their creator); and the tree's
// timing over 500 pages.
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
const { setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { purgeTrash } = jiti("../pages/sweep-steps/purge-trash.ts");
const { pageVerification, dayIn } = jiti("../services/page.service.ts");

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
setDeriveSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `pg-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pg_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, admin, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Pages", slug: `pg-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  return { ws, owner, admin, ada, sam, outsider };
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const create = async (t, who, extra = {}) => (await api(who.id).page.create({ workspaceId: t.ws.id, ...extra })).id;
const titles = (nodes) => nodes.map((node) => node.title);
const DAY = 86_400_000;
const todayUtc = () => new Date(new Date().toISOString().slice(0, 10));
const verify = (id, by, until) => prisma.page.update({ where: { id }, data: { verifiedAt: new Date(), verifiedByLabel: by.name, verifiedById: by.id, verifiedUntil: until } });

after(async () => {
  setLiveDriverForTests(undefined);
  setDeriveSchedulerForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-1, FR-2, FR-4, FR-5: create, the tree, title and icon, the meta
// ---------------------------------------------------------------------------

test("create: Workspace at the top, Private under Private, a Locked or private parent's access inherited, an event unless private (FR-1, FR-70, FR-72)", async () => {
  const t = await team();
  const top = await create(t, t.ada, { title: "Runbook" });
  const stored = await prisma.page.findUniqueOrThrow({ where: { id: top } });
  assert.equal(stored.access, "WORKSPACE");
  assert.equal(stored.createdById, t.ada.id);
  assert.equal(stored.ownerId, t.ada.id);
  assert.equal(stored.createdByLabel, "Ada Lovelace");
  const events = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, kind: "PAGE_CREATED" } });
  assert.deepEqual(events.map((event) => event.subjectId), [top]);
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === top && notice.channel === `ws:${t.ws.id}`));

  sent.length = 0;
  const mine = await create(t, t.ada, { private: true, title: "Drafts" });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: mine } })).access, "PRIVATE");
  assert.equal(await prisma.activityEvent.count({ where: { workspaceId: t.ws.id, subjectId: mine } }), 0, "no event for a private page");
  const privateNotices = published().filter((notice) => notice.g === mine);
  assert.ok(privateNotices.length > 0);
  assert.ok(privateNotices.every((notice) => notice.channel === `user:${t.ada.id}` && notice.s === "p"), "a private page's notice never reaches ws:");
  assert.ok(!published().some((notice) => notice.channel === `ws:${t.ws.id}`));

  const privateChild = await create(t, t.ada, { parentId: mine });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: privateChild } })).access, "PRIVATE");

  await api(t.ada.id).page.setAccess({ pageId: top, access: "LOCKED" });
  const lockedChild = await create(t, t.ada, { parentId: top });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: lockedChild } })).access, "LOCKED");
  // A reader of a Locked page cannot add a page inside it; an outsider learns nothing.
  await expectCode(create(t, t.sam, { parentId: top }), "FORBIDDEN");
  await expectCode(create(t, t.sam, { parentId: mine }), "NOT_FOUND");
  await expectCode(create(t, t.outsider), "NOT_FOUND");
  await expectCode(api(t.ada.id).page.create({ workspaceId: t.ws.id, parentId: top, private: true }), "BAD_REQUEST");
});

test("tree: position order, two levels, lazy children and expanded pages; someone else's private pages never show (FR-2, NFR-2)", async () => {
  const t = await team();
  const a = await create(t, t.ada, { title: "A" });
  await create(t, t.ada, { title: "B" });
  const a1 = await create(t, t.ada, { title: "A1", parentId: a });
  const a1x = await create(t, t.ada, { title: "A1x", parentId: a1 });
  await create(t, t.ada, { title: "A1x deep", parentId: a1x });
  await create(t, t.sam, { title: "Sam's drafts", private: true });
  const adaPrivate = await create(t, t.ada, { title: "Ada's drafts", private: true });

  const tree = await api(t.ada.id).page.tree({ workspaceId: t.ws.id });
  assert.deepEqual(titles(tree.workspace), ["A", "B"]);
  assert.deepEqual(titles(tree.private), ["Ada's drafts"]);
  const nodeA = tree.workspace[0];
  assert.deepEqual(titles(nodeA.children), ["A1"]);
  assert.equal(nodeA.children[0].hasChildren, true);
  assert.equal(nodeA.children[0].children, undefined, "the third level loads lazily");
  assert.deepEqual(tree.workspace[1].children, []);
  assert.equal(tree.workspace[1].hasChildren, false);

  const expanded = await api(t.ada.id).page.tree({ workspaceId: t.ws.id, expandedIds: [a1, a1x] });
  const levelThree = expanded.workspace[0].children[0].children;
  assert.deepEqual(titles(levelThree), ["A1x"]);
  assert.deepEqual(titles(levelThree[0].children), ["A1x deep"]);

  assert.deepEqual(titles(await api(t.ada.id).page.children({ pageId: a1 })), ["A1x"]);
  const samTree = await api(t.sam.id).page.tree({ workspaceId: t.ws.id });
  assert.deepEqual(titles(samTree.private), ["Sam's drafts"]);
  assert.ok(!JSON.stringify(samTree).includes(adaPrivate));
  await expectCode(api(t.sam.id).page.children({ pageId: adaPrivate }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).page.tree({ workspaceId: t.ws.id }), "NOT_FOUND");
});

test("title and icon: editors change them, readers of a Locked page cannot, one emoji only (FR-4, FR-5)", async () => {
  const t = await team();
  const id = await create(t, t.ada, { title: "Draft" });
  await api(t.sam.id).page.update({ pageId: id, title: "  Release plan ", icon: "🚀" });
  let meta = await api(t.ada.id).page.get({ pageId: id });
  assert.equal(meta.title, "Release plan");
  assert.equal(meta.icon, "🚀");
  await api(t.ada.id).page.update({ pageId: id, icon: null });
  await expectCode(api(t.ada.id).page.update({ pageId: id, icon: "ab" }), "BAD_REQUEST");
  await expectCode(api(t.ada.id).page.update({ pageId: id, title: "x".repeat(201) }), "BAD_REQUEST");
  await api(t.ada.id).page.setAccess({ pageId: id, access: "LOCKED" });
  await expectCode(api(t.sam.id).page.update({ pageId: id, title: "Mine now" }), "FORBIDDEN", /only read/);
  meta = await api(t.ada.id).page.get({ pageId: id });
  assert.equal(meta.icon, null);
  assert.equal(meta.title, "Release plan");
});

test("get: breadcrumbs, the viewer's permissions per role, counts; someone else's private page answers NOT_FOUND (FR-5, NFR-7)", async () => {
  const t = await team();
  const root = await create(t, t.ada, { title: "Engineering", icon: "🛠️" });
  const mid = await create(t, t.ada, { title: "Runbooks", parentId: root });
  const leaf = await create(t, t.ada, { title: "On call", parentId: mid });
  await api(t.ada.id).page.setAccess({ pageId: leaf, access: "LOCKED" });
  const meta = await api(t.ada.id).page.get({ pageId: leaf });
  assert.deepEqual(meta.breadcrumbs.map((crumb) => crumb.title), ["Engineering", "Runbooks"]);
  assert.equal(meta.breadcrumbs[0].icon, "🛠️");
  assert.deepEqual(meta.owner, { id: t.ada.id, label: "Ada Lovelace" });
  assert.equal(meta.viewer.canManage, true);
  const samView = await api(t.sam.id).page.get({ pageId: leaf });
  assert.deepEqual(samView.viewer, { canRead: true, canComment: true, canEdit: false, canManage: false, canTrash: false, canVerify: false });
  const adminView = await api(t.admin.id).page.get({ pageId: leaf });
  assert.equal(adminView.viewer.canEdit, true);
  assert.equal(adminView.viewer.canManage, true);
  assert.equal((await api(t.ada.id).page.get({ pageId: mid })).counts.children, 1);

  const mine = await create(t, t.ada, { private: true });
  await expectCode(api(t.sam.id).page.get({ pageId: mine }), "NOT_FOUND");
  await expectCode(api(t.admin.id).page.get({ pageId: mine }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).page.get({ pageId: root }), "NOT_FOUND");
});

// ---------------------------------------------------------------------------
// FR-3: move
// ---------------------------------------------------------------------------

test("move: reorder among siblings, nest, refuse a cycle, more than 10 levels and crossing Private (FR-3)", async () => {
  const t = await team();
  const a = await create(t, t.ada, { title: "A" });
  const b = await create(t, t.ada, { title: "B" });
  const c = await create(t, t.ada, { title: "C" });
  await api(t.ada.id).page.move({ pageId: c, parentId: null, afterId: a });
  assert.deepEqual(titles((await api(t.ada.id).page.tree({ workspaceId: t.ws.id })).workspace), ["A", "C", "B"]);
  await api(t.ada.id).page.move({ pageId: b, parentId: null, beforeId: a });
  assert.deepEqual(titles((await api(t.ada.id).page.tree({ workspaceId: t.ws.id })).workspace), ["B", "A", "C"]);

  await api(t.sam.id).page.move({ pageId: c, parentId: a });
  const child = await create(t, t.ada, { title: "C1", parentId: c });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: c } })).parentId, a);
  await expectCode(api(t.ada.id).page.move({ pageId: a, parentId: child }), "BAD_REQUEST", /inside itself/);
  await expectCode(api(t.ada.id).page.move({ pageId: a, parentId: a }), "BAD_REQUEST", /inside itself/);

  // A chain 10 deep: nothing more fits under its last page.
  let parent = null;
  const chain = [];
  for (let level = 1; level <= 10; level += 1) {
    parent = await create(t, t.ada, { title: `L${level}`, parentId: parent });
    chain.push(parent);
  }
  await expectCode(create(t, t.ada, { parentId: chain[9] }), "BAD_REQUEST", /10 levels/);
  // A carries C and C1 (two levels below it): under L8 it would reach level 11.
  await expectCode(api(t.ada.id).page.move({ pageId: a, parentId: chain[7] }), "BAD_REQUEST", /10 levels/);
  await api(t.ada.id).page.move({ pageId: a, parentId: chain[6] });

  const mine = await create(t, t.ada, { private: true, title: "Mine" });
  await expectCode(api(t.ada.id).page.move({ pageId: mine, parentId: b }), "BAD_REQUEST", /private/i);
  await expectCode(api(t.ada.id).page.move({ pageId: b, parentId: mine }), "BAD_REQUEST", /private/i);
  await expectCode(api(t.sam.id).page.move({ pageId: b, parentId: mine }), "NOT_FOUND");
  await api(t.ada.id).page.setAccess({ pageId: b, access: "LOCKED" });
  await expectCode(api(t.sam.id).page.move({ pageId: b, parentId: null }), "FORBIDDEN");
});

test("move: two members moving pages under each other at the same time never create a cycle or lose a page (FR-3)", async () => {
  const t = await team();
  for (let round = 0; round < 5; round += 1) {
    const x = await create(t, t.ada, { title: `X${round}` });
    const y = await create(t, t.ada, { title: `Y${round}` });
    const results = await Promise.allSettled([
      api(t.ada.id).page.move({ pageId: x, parentId: y }),
      api(t.sam.id).page.move({ pageId: y, parentId: x }),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1, "exactly one of the moves wins");
    const rows = await prisma.page.findMany({ where: { id: { in: [x, y] } }, select: { id: true, parentId: true } });
    assert.equal(rows.length, 2);
    assert.ok(!(rows[0].parentId === rows[1].id && rows[1].parentId === rows[0].id), "no cycle");
    assert.ok(rows.some((row) => row.parentId === null), "one of them stays at the top");
  }
});

// ---------------------------------------------------------------------------
// FR-5 to FR-7: access, page editors, owner
// ---------------------------------------------------------------------------

test("access: owner or manager changes it; Private only by the creator and only without pages by others; the workspace never hears which page went private (FR-5, NFR-2)", async () => {
  const t = await team();
  const id = await create(t, t.ada, { title: "Plan" });
  await expectCode(api(t.sam.id).page.setAccess({ pageId: id, access: "LOCKED" }), "FORBIDDEN");
  await api(t.admin.id).page.setAccess({ pageId: id, access: "LOCKED" });
  await api(t.ada.id).page.setAccess({ pageId: id, access: "WORKSPACE" });
  await expectCode(api(t.admin.id).page.setAccess({ pageId: id, access: "PRIVATE" }), "FORBIDDEN", /creator/);

  const samChild = await create(t, t.sam, { parentId: id, title: "Sam's notes" });
  await expectCode(api(t.ada.id).page.setAccess({ pageId: id, access: "PRIVATE" }), "BAD_REQUEST", /Someone else/);
  await api(t.sam.id).page.move({ pageId: samChild, parentId: null });
  const adaChild = await create(t, t.ada, { parentId: id, title: "Ada's notes" });
  await verify(id, t.admin, new Date(todayUtc().getTime() + 30 * DAY));

  sent.length = 0;
  await api(t.ada.id).page.setAccess({ pageId: id, access: "PRIVATE" });
  const rows = await prisma.page.findMany({ where: { id: { in: [id, adaChild] } } });
  assert.ok(rows.every((row) => row.access === "PRIVATE" && row.ownerId === t.ada.id && row.verifiedAt === null));
  const wsNotices = published().filter((notice) => notice.channel === `ws:${t.ws.id}`);
  assert.ok(wsNotices.length > 0, "the workspace's trees refresh");
  assert.ok(wsNotices.every((notice) => notice.g === undefined), "without naming the page");
  assert.ok(published().some((notice) => notice.channel === `user:${t.ada.id}` && notice.g === id && notice.s === "p"));
  await expectCode(api(t.sam.id).page.get({ pageId: adaChild }), "NOT_FOUND");
  assert.deepEqual(titles((await api(t.ada.id).page.tree({ workspaceId: t.ws.id })).private), ["Plan"]);

  // Publishing brings the whole subtree back to the workspace's Pages.
  await api(t.ada.id).page.setAccess({ pageId: id, access: "WORKSPACE" });
  assert.equal((await api(t.sam.id).page.get({ pageId: adaChild })).access, "WORKSPACE");
  assert.ok(titles((await api(t.sam.id).page.tree({ workspaceId: t.ws.id })).workspace).includes("Plan"));
});

test("page editors: on Locked pages only, members of the workspace, up to 50; they can edit (FR-6)", async () => {
  const t = await team();
  const id = await create(t, t.ada, { title: "Policy" });
  await expectCode(api(t.ada.id).page.setEditors({ pageId: id, userIds: [t.sam.id] }), "BAD_REQUEST", /Locked/);
  await api(t.ada.id).page.setAccess({ pageId: id, access: "LOCKED" });
  await expectCode(api(t.ada.id).page.setEditors({ pageId: id, userIds: [t.outsider.id] }), "BAD_REQUEST", /members/);
  await expectCode(api(t.sam.id).page.setEditors({ pageId: id, userIds: [t.sam.id] }), "FORBIDDEN");
  await api(t.ada.id).page.setEditors({ pageId: id, userIds: [t.sam.id] });
  assert.deepEqual((await api(t.ada.id).page.get({ pageId: id })).editors, [{ id: t.sam.id, label: "Sam Okoro" }]);
  await api(t.sam.id).page.update({ pageId: id, title: "Policy v2" });
  assert.equal((await api(t.sam.id).page.get({ pageId: id })).viewer.canEdit, true);
  await api(t.ada.id).page.setEditors({ pageId: id, userIds: [] });
  await expectCode(api(t.sam.id).page.update({ pageId: id, title: "Policy v3" }), "FORBIDDEN");
  const tooMany = Array.from({ length: 51 }, () => `c${suffix().slice(0, 24)}`);
  await expectCode(api(t.ada.id).page.setEditors({ pageId: id, userIds: tooMany }), "BAD_REQUEST");
});

test("owner: handed to a member by the owner or a manager; not for private pages (FR-7)", async () => {
  const t = await team();
  const id = await create(t, t.ada, { title: "Roadmap" });
  await expectCode(api(t.sam.id).page.setOwner({ pageId: id, ownerId: t.sam.id }), "FORBIDDEN");
  await expectCode(api(t.ada.id).page.setOwner({ pageId: id, ownerId: t.outsider.id }), "BAD_REQUEST");
  await api(t.ada.id).page.setOwner({ pageId: id, ownerId: t.sam.id });
  assert.deepEqual((await api(t.ada.id).page.get({ pageId: id })).owner, { id: t.sam.id, label: "Sam Okoro" });
  await expectCode(api(t.ada.id).page.setAccess({ pageId: id, access: "LOCKED" }), "FORBIDDEN", /owner/);
  await api(t.admin.id).page.setOwner({ pageId: id, ownerId: t.ada.id });
  const mine = await create(t, t.ada, { private: true });
  await expectCode(api(t.ada.id).page.setOwner({ pageId: mine, ownerId: t.sam.id }), "BAD_REQUEST", /private/);
});

// ---------------------------------------------------------------------------
// FR-8, FR-9: trash, restore, purge
// ---------------------------------------------------------------------------

test("trash and restore: the subtree leaves every list with an event, comes back to its parent, or to the top while the parent is trashed (FR-8, FR-70)", async () => {
  const t = await team();
  const parent = await create(t, t.ada, { title: "Parent" });
  const page = await create(t, t.ada, { title: "Page", parentId: parent });
  const child = await create(t, t.ada, { title: "Child", parentId: page });
  await api(t.ada.id).page.setAccess({ pageId: page, access: "LOCKED" });
  await expectCode(api(t.sam.id).page.trash({ pageId: page }), "FORBIDDEN");

  await api(t.ada.id).page.trash({ pageId: page });
  const trashed = await prisma.page.findMany({ where: { id: { in: [page, child] } } });
  assert.ok(trashed.every((row) => row.archivedAt && row.archiveRootId === page && row.archivedById === t.ada.id));
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: page, kind: "PAGE_ARCHIVED" } }), 1);
  assert.deepEqual((await api(t.sam.id).page.tree({ workspaceId: t.ws.id })).workspace[0].children, []);
  const trashList = await api(t.sam.id).page.list({ workspaceId: t.ws.id, filter: "trash" });
  assert.deepEqual(trashList.items.map((item) => item.title), ["Page"], "the trash lists what someone trashed, not what went with it");
  assert.equal(trashList.items[0].archivedByLabel, "Ada Lovelace");
  assert.ok(!(await api(t.sam.id).page.list({ workspaceId: t.ws.id })).items.some((item) => item.id === child));
  await expectCode(api(t.ada.id).page.update({ pageId: child, title: "No" }), "FORBIDDEN", /trash/);

  await api(t.ada.id).page.restore({ pageId: page });
  assert.equal(await prisma.page.count({ where: { id: { in: [page, child] }, archivedAt: null } }), 2);
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: page } })).parentId, parent);
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: page, kind: "PAGE_RESTORED" } }), 1);

  // The parent goes with everything inside; restoring the grandchild alone puts it at the top.
  await api(t.ada.id).page.trash({ pageId: parent });
  await api(t.ada.id).page.restore({ pageId: child });
  const restored = await prisma.page.findUniqueOrThrow({ where: { id: child } });
  assert.equal(restored.archivedAt, null);
  assert.equal(restored.parentId, null);
  assert.ok((await prisma.page.findUniqueOrThrow({ where: { id: page } })).archivedAt, "the rest stays in the trash");
});

test("delete forever: owner or manager, only from the trash, with everything inside; the sweep purges after 30 days (FR-9)", async () => {
  const t = await team();
  const page = await create(t, t.sam, { title: "Old" });
  const child = await create(t, t.sam, { title: "Old child", parentId: page });
  await expectCode(api(t.sam.id).page.purge({ pageId: page }), "BAD_REQUEST", /trash first/);
  await api(t.sam.id).page.trash({ pageId: page });
  await expectCode(api(t.ada.id).page.purge({ pageId: page }), "FORBIDDEN");
  await api(t.admin.id).page.purge({ pageId: page });
  assert.equal(await prisma.page.count({ where: { id: { in: [page, child] } } }), 0);

  const old = await create(t, t.ada, { title: "Expired" });
  const oldChild = await create(t, t.ada, { title: "Expired child", parentId: old });
  const recent = await create(t, t.ada, { title: "Recent" });
  await api(t.ada.id).page.trash({ pageId: old });
  await api(t.ada.id).page.trash({ pageId: recent });
  await prisma.page.updateMany({ where: { id: { in: [old, oldChild] } }, data: { archivedAt: new Date(Date.now() - 31 * DAY) } });
  const result = await purgeTrash(new Date(), Date.now() + 30_000);
  assert.equal(result.done, true);
  assert.ok(result.count >= 1);
  assert.equal(await prisma.page.count({ where: { id: { in: [old, oldChild] } } }), 0);
  assert.equal(await prisma.page.count({ where: { id: recent } }), 1, "pages trashed less than 30 days ago stay");
});

// ---------------------------------------------------------------------------
// FR-10, FR-11: the browser and Saved
// ---------------------------------------------------------------------------

test("browser: filters (all, mine, recent, verified, needs review, templates, trash), sorts, title search and pages of 50 (FR-10)", async () => {
  const t = await team();
  const alpha = await create(t, t.ada, { title: "Alpha" });
  const beta = await create(t, t.sam, { title: "Beta" });
  await create(t, t.ada, { title: "Gamma", parentId: alpha });
  await verify(alpha, t.ada, new Date(todayUtc().getTime() + 30 * DAY));
  await prisma.page.update({ where: { id: alpha }, data: { lastEditedAt: new Date() } });
  await verify(beta, t.sam, new Date(todayUtc().getTime() - DAY));
  const ownerless = await create(t, t.ada, { title: "Delta" });
  await prisma.page.update({ where: { id: ownerless }, data: { ownerId: null } });
  await prisma.page.create({ data: { workspaceId: t.ws.id, position: "9", title: "Template one", isTemplate: true, createdById: t.ada.id, createdByLabel: "Ada Lovelace", ownerId: t.ada.id } });
  await create(t, t.sam, { title: "Sam private", private: true });

  const list = (input) => api(t.ada.id).page.list({ workspaceId: t.ws.id, ...input });
  const names = async (input) => (await list(input)).items.map((item) => item.title);
  assert.deepEqual(await names({ sort: "title" }), ["Alpha", "Beta", "Delta", "Gamma"]);
  assert.deepEqual(await names({ filter: "mine", sort: "title" }), ["Alpha", "Delta", "Gamma"]);
  assert.deepEqual(await names({ filter: "recent" }), ["Alpha"]);
  assert.deepEqual(await names({ filter: "verified" }), ["Alpha"]);
  assert.deepEqual(await names({ filter: "needsReview", sort: "title" }), ["Beta", "Delta"]);
  assert.deepEqual(await names({ filter: "templates" }), ["Template one"]);
  assert.deepEqual(await names({ query: "amm" }), ["Gamma"]);
  const gamma = (await list({ query: "Gamma" })).items[0];
  assert.equal(gamma.location, "Alpha");
  assert.equal(gamma.parentId, alpha);
  assert.equal((await list({ filter: "verified" })).items[0].verification.expired, false);
  assert.equal((await list({ query: "Beta" })).items[0].verification.expired, true);

  await prisma.page.createMany({ data: Array.from({ length: 52 }, (_, index) => ({ workspaceId: t.ws.id, position: String(1000 + index), title: `Bulk ${index}`, createdById: t.ada.id, createdByLabel: "Ada Lovelace", ownerId: t.ada.id })) });
  const first = await list({ query: "Bulk" });
  assert.equal(first.items.length, 50);
  assert.ok(first.nextCursor);
  const second = await list({ query: "Bulk", cursor: first.nextCursor });
  assert.equal(second.items.length, 2);
  assert.equal(second.nextCursor, null);
  await expectCode(api(t.outsider.id).page.list({ workspaceId: t.ws.id }), "NOT_FOUND");
});

test("saved: save and unsave a page; a page that becomes unreadable leaves the list (FR-11)", async () => {
  const t = await team();
  const id = await create(t, t.ada, { title: "Handbook", icon: "📚" });
  await api(t.sam.id).saved.set({ workspaceId: t.ws.id, pageId: id, saved: true });
  await api(t.sam.id).saved.set({ workspaceId: t.ws.id, pageId: id, saved: true });
  assert.deepEqual((await api(t.sam.id).saved.idsInWorkspace({ workspaceId: t.ws.id })).pageIds, [id]);
  const [item] = (await api(t.sam.id).saved.list({})).items;
  assert.equal(item.type, "PAGE");
  assert.equal(item.title, "📚 Handbook");
  assert.equal(item.href, `/workspace/${t.ws.id}/pages/${id}`);

  await api(t.ada.id).page.setAccess({ pageId: id, access: "PRIVATE" });
  assert.deepEqual((await api(t.sam.id).saved.list({})).items, [], "a page made private leaves others' Saved");
  await api(t.ada.id).page.setAccess({ pageId: id, access: "WORKSPACE" });
  assert.equal((await api(t.sam.id).saved.list({})).items.length, 1);
  await api(t.ada.id).page.trash({ pageId: id });
  assert.deepEqual((await api(t.sam.id).saved.list({})).items, [], "a trashed page leaves Saved");
  await api(t.sam.id).saved.set({ workspaceId: t.ws.id, pageId: id, saved: false });
  assert.deepEqual((await api(t.sam.id).saved.idsInWorkspace({ workspaceId: t.ws.id })).pageIds, []);

  const mine = await create(t, t.ada, { private: true });
  await expectCode(api(t.sam.id).saved.set({ workspaceId: t.ws.id, pageId: mine, saved: true }), "NOT_FOUND");
});

// ---------------------------------------------------------------------------
// FR-12: search
// ---------------------------------------------------------------------------

test("search: pages the searcher can read by title and text, never private, trashed or template pages; verified first (FR-12, NFR-2)", async () => {
  const t = await team();
  const word = `zebra${suffix().slice(0, 6)}`;
  const plain = await create(t, t.ada, { title: `${word} notes` });
  const verified = await create(t, t.ada, { title: `${word} notes`, icon: "📘" });
  await verify(verified, t.ada, new Date(todayUtc().getTime() + 30 * DAY));
  const inText = await create(t, t.ada, { title: "Ops" });
  await prisma.page.update({ where: { id: inText }, data: { plainText: `The ${word} rollout steps.` } });
  const child = await create(t, t.ada, { title: `${word} child`, parentId: plain });
  const privatePage = await create(t, t.ada, { title: `${word} secret`, private: true });
  const trashed = await create(t, t.ada, { title: `${word} old` });
  await api(t.ada.id).page.trash({ pageId: trashed });
  await prisma.page.create({ data: { workspaceId: t.ws.id, position: "9", title: `${word} template`, isTemplate: true, createdById: t.ada.id, createdByLabel: "Ada Lovelace", ownerId: t.ada.id } });

  const samResults = (await api(t.sam.id).search.query({ query: word, types: ["PAGE"] })).items;
  const ids = samResults.map((item) => item.id);
  assert.deepEqual(new Set(ids), new Set([plain, verified, inText, child]));
  assert.ok(ids.indexOf(verified) < ids.indexOf(plain), "a verified page ranks above the same match unverified");
  const hit = samResults.find((item) => item.id === verified);
  assert.equal(hit.type, "PAGE");
  assert.deepEqual(hit.page, { icon: "📘", location: null, verified: true });
  assert.equal(samResults.find((item) => item.id === child).page.location, `${word} notes`);
  assert.match(samResults.find((item) => item.id === inText).snippet, /rollout/);
  // Pages are part of the default types, and the creator finds their own private page.
  assert.ok((await api(t.sam.id).search.query({ query: word })).items.some((item) => item.type === "PAGE"));
  assert.ok((await api(t.ada.id).search.query({ query: word, types: ["PAGE"] })).items.some((item) => item.id === privatePage));
  assert.deepEqual((await api(t.outsider.id).search.query({ query: word, types: ["PAGE"] })).items, []);
  assert.deepEqual((await api(t.sam.id).search.query({ query: word, status: "DECIDED" })).items.filter((item) => item.type === "PAGE"), []);
});

// ---------------------------------------------------------------------------
// Verification as everyone sees it, and the tree's timing (NFR-3)
// ---------------------------------------------------------------------------

test("verification reads Needs review from the expiry day in the owner's time zone (FR-60)", () => {
  const now = new Date("2027-04-02T23:30:00Z");
  const page = { verifiedAt: new Date("2027-01-01T00:00:00Z"), verifiedByLabel: "Ada", verifiedUntil: new Date("2027-04-03T00:00:00Z"), editorsSinceVerified: ["a", "b"] };
  assert.equal(dayIn(now, "UTC"), "2027-04-02");
  assert.equal(dayIn(now, "Africa/Lagos"), "2027-04-03");
  assert.equal(dayIn(now, "Not/AZone"), "2027-04-02");
  assert.equal(pageVerification(page, "UTC", now).expired, false);
  assert.equal(pageVerification(page, "Africa/Lagos", now).expired, true);
  assert.equal(pageVerification(page, "UTC", now).editedSinceBy, 2);
  assert.equal(pageVerification({ ...page, verifiedAt: null }, "UTC", now), null);
});

test("the tree over 500 pages answers under 200 ms at p95 (NFR-3)", async () => {
  const t = await team();
  const roots = await prisma.page.createManyAndReturn({
    data: Array.from({ length: 50 }, (_, index) => ({ workspaceId: t.ws.id, position: String(100 + index), title: `Root ${index}`, createdById: t.ada.id, createdByLabel: "Ada Lovelace", ownerId: t.ada.id })),
    select: { id: true },
  });
  await prisma.page.createMany({
    data: roots.flatMap((root, index) => Array.from({ length: 9 }, (_, child) => ({ workspaceId: t.ws.id, parentId: root.id, position: String(100 + child), title: `Child ${index}.${child}`, createdById: t.ada.id, createdByLabel: "Ada Lovelace", ownerId: t.ada.id }))),
  });
  assert.equal(await prisma.page.count({ where: { workspaceId: t.ws.id } }), 500);
  const caller = api(t.sam.id);
  await caller.page.tree({ workspaceId: t.ws.id });
  const timings = [];
  for (let run = 0; run < 20; run += 1) {
    const started = performance.now();
    const tree = await caller.page.tree({ workspaceId: t.ws.id });
    timings.push(performance.now() - started);
    assert.equal(tree.workspace.length, 50);
  }
  timings.sort((a, b) => a - b);
  const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
  assert.ok(p95 < 200, `page.tree p95 was ${p95.toFixed(1)} ms`);
});

// Row 3 (editor) fills this in.
test.todo("mentions notify once and never for unreadable or private pages (row 3)");
