import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Templates, row 4 (H4 TDD, test plan; FRD F6, FR-23 to FR-26) against a
// real database: built-ins present; {{date}} and {{me}} filled in the
// member's zone; new block ids; where a new page goes and the access it
// takes; workspace templates saved from pages, their permissions and their
// limit; editing a template leaves pages made from it unchanged; an empty
// page filled from its chips, and refused once it has content; private
// pages stay private on every path, and the live notices each change sends.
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
const { readablePageWhere } = jiti("../pages/page.access.ts");
const { editPageDoc, loadDoc, createDocFromJson } = jiti("../pages/doc-store.ts");
const { setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { docToJson, jsonToYXml } = jiti("../../lib/pages/schema/index.ts");
const { positionBetween } = jiti("../../lib/pages/order.ts");
const { templateDate } = jiti("../../lib/pages/templates/index.ts");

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
// Derives after pushes are not run here; templates derive their pages inline.
setDeriveSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `tp-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name, timeZone) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `tp_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  if (timeZone) await prisma.userPreference.create({ data: { userId: created.id, timeZone } });
  return created;
}

async function team() {
  const [owner, admin, ada, sam, outsider] = await Promise.all([
    user("Olu Owner"), user("Ade Admin"), user("Ada Lovelace", "Africa/Lagos"), user("Sam Okoro", "America/Los_Angeles"), user("Out Sider"),
  ]);
  const ws = await api(owner.id).workspace.create({ name: "Templates", slug: `tp-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  return { ws, owner, admin, ada, sam, outsider };
}

const text = (value) => ({ type: "text", text: value });
const paragraph = (blockId, ...content) => ({ type: "paragraph", attrs: { blockId }, content });

let lastPosition = null;
// Pages written directly: row 2 builds the service that creates blank ones.
async function page(t, creator, extra = {}) {
  lastPosition = positionBetween(lastPosition, null);
  const { content, ...rest } = extra;
  return prisma.page.create({
    data: {
      workspaceId: t.ws.id, position: lastPosition, title: "Runbook", createdById: creator.id, createdByLabel: creator.name, ownerId: creator.id,
      ...(content ? { docState: Buffer.from(createDocFromJson({ type: "doc", content })) } : {}),
      ...rest,
    },
  });
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const live = (fn) => withLiveChanges(fn);
const contentOf = async (pageId) => docToJson((await loadDoc(prisma, pageId)).doc);
const blockIds = (json) => {
  const ids = [];
  const visit = (node) => { if (typeof node.attrs?.blockId === "string") ids.push(node.attrs.blockId); for (const child of node.content ?? []) visit(child); };
  visit(json);
  return ids;
};
const textOf = (node) => (node.text ?? "") + (node.content ?? []).map(textOf).join("");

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
// Built-ins and new pages (FR-23, FR-24)
// ---------------------------------------------------------------------------

test("every member sees the six built-ins first; outsiders see nothing", async () => {
  const t = await team();
  const list = await api(t.sam.id).pageTemplate.list({ workspaceId: t.ws.id });
  assert.deepEqual(list.map((item) => item.key), ["proposal", "meeting-notes", "project-spec", "retrospective", "one-on-one", "weekly-update"]);
  assert.ok(list.every((item) => item.builtIn && !item.can.edit && !item.can.delete && item.description && item.icon));
  await expectCode(api(t.outsider.id).pageTemplate.list({ workspaceId: t.ws.id }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal" }), "FORBIDDEN");

  const preview = await api(t.ada.id).pageTemplate.preview({ workspaceId: t.ws.id, key: "proposal" });
  assert.equal(preview.name, "Proposal");
  assert.equal(preview.content.content.at(-1).type, "decisionDraft");
  assert.equal(textOf(preview.content.content.at(-2)), "Decisions this proposal asks for");
  // Filled for the viewer: their name and today in their zone.
  assert.match(JSON.stringify(preview.content), new RegExp(templateDate(new Date(), "Africa/Lagos")));
  assert.match(JSON.stringify(preview.content), /Ada Lovelace/);
  assert.doesNotMatch(JSON.stringify(preview.content), /\{\{/);
});

test("a page from a built-in: filled for the member in their zone, new block ids, derived, remembered, announced", async () => {
  const t = await team();
  const first = await live(() => api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "meeting-notes" }));
  const row = await prisma.page.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(row.title, `Meeting notes ${templateDate(new Date(), "Africa/Lagos")}`);
  assert.equal(row.icon, "🗓️");
  assert.equal(row.fromTemplate, "meeting-notes");
  assert.equal(row.access, "WORKSPACE");
  assert.equal(row.createdById, t.ada.id);
  assert.equal(row.ownerId, t.ada.id);
  assert.equal(row.parentId, null);
  assert.equal(row.isTemplate, false);
  // Derived at once: text for search, the attendee mention, the empty to-do.
  assert.match(row.plainText, /Attendees/);
  assert.match(row.plainText, /@Ada Lovelace/);
  assert.ok(row.wordCount > 0);
  const refs = await prisma.pageReference.findMany({ where: { pageId: first.id } });
  assert.deepEqual(refs.map((ref) => [ref.kind, ref.targetUserId]), [["MENTION", t.ada.id]]);
  assert.equal(await prisma.pageTask.count({ where: { pageId: first.id } }), 1);
  // FR-70: a PAGE_CREATED event, which reaches the workspace as page.changed.
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { subjectId: first.id } });
  assert.equal(event.kind, "PAGE_CREATED");
  assert.equal(event.summary.template, "Meeting notes");
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === first.id && notice.channel === `ws:${t.ws.id}`));

  // Sam is in Los Angeles: his date is his own day.
  const second = await api(t.sam.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "meeting-notes" });
  const samRow = await prisma.page.findUniqueOrThrow({ where: { id: second.id } });
  assert.equal(samRow.title, `Meeting notes ${templateDate(new Date(), "America/Los_Angeles")}`);
  const [one, two] = await Promise.all([contentOf(first.id), contentOf(second.id)]);
  const firstIds = blockIds(one);
  assert.ok(firstIds.length > 5);
  assert.equal(new Set(firstIds).size, firstIds.length);
  assert.ok(blockIds(two).every((id) => !firstIds.includes(id)), "each page gets new block ids");
  // Sam's attendee is Sam.
  assert.match(JSON.stringify(two), new RegExp(t.sam.id));
  // Appended after the existing top-level pages.
  assert.ok(samRow.position > row.position);
});

test("a new page takes its place and access: under a page, Locked from its parent, Private under Private", async () => {
  const t = await team();
  const locked = await page(t, t.ada, { title: "Handbook", access: "LOCKED" });
  // Sam can read the Locked page but not edit it, so he can't add under it.
  await expectCode(api(t.sam.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", parentId: locked.id }), "FORBIDDEN");
  const child = await api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", parentId: locked.id });
  const childRow = await prisma.page.findUniqueOrThrow({ where: { id: child.id } });
  assert.equal(childRow.parentId, locked.id);
  assert.equal(childRow.access, "LOCKED");

  await expectCode(api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", parentId: locked.id, private: true }), "BAD_REQUEST", /private page can only go/);

  // A private page: no event, and its notices go to Ada alone (NFR-2).
  const mine = await live(() => api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "one-on-one", private: true }));
  const mineRow = await prisma.page.findUniqueOrThrow({ where: { id: mine.id } });
  assert.equal(mineRow.access, "PRIVATE");
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: mine.id } }), 0);
  const aboutMine = published().filter((notice) => notice.g === mine.id);
  assert.ok(aboutMine.length > 0);
  assert.ok(aboutMine.every((notice) => notice.channel === `user:${t.ada.id}` && notice.s === "p"));
  // Under a private page, private too; others can't place pages there.
  const nested = await api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", parentId: mine.id });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: nested.id } })).access, "PRIVATE");
  await expectCode(api(t.sam.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", parentId: mine.id }), "NOT_FOUND");

  // Pages nest 10 levels deep.
  let parentId = null;
  for (let depth = 1; depth <= 10; depth += 1) parentId = (await page(t, t.ada, { title: `Level ${depth}`, parentId })).id;
  await expectCode(api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", parentId }), "BAD_REQUEST", /10 levels/);

  // Not under a template, a database or a page of another workspace.
  const template = await page(t, t.ada, { title: "A template", isTemplate: true });
  await expectCode(api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", parentId: template.id }), "BAD_REQUEST");
  const other = await team();
  const elsewhere = await page(other, other.ada);
  await expectCode(api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", parentId: elsewhere.id }), "NOT_FOUND");
});

// ---------------------------------------------------------------------------
// Workspace templates (FR-25)
// ---------------------------------------------------------------------------

test("any reader saves a page as a workspace template: a copy, Workspace access, out of the tree and search", async () => {
  const t = await team();
  const source = await page(t, t.ada, { title: "Launch runbook", icon: "🚀", access: "LOCKED", content: [paragraph("p1", text("Check the alarms on {{date}}"))] });
  // Sam only reads the Locked page, and that is enough to save it.
  const saved = await live(() => api(t.sam.id).pageTemplate.saveFromPage({ pageId: source.id, name: "Launch", description: "  For every launch " }));
  const template = await prisma.page.findUniqueOrThrow({ where: { id: saved.id } });
  assert.equal(template.isTemplate, true);
  assert.equal(template.access, "WORKSPACE");
  assert.equal(template.title, "Launch");
  assert.equal(template.templateDescription, "For every launch");
  assert.equal(template.icon, "🚀");
  assert.equal(template.createdById, t.sam.id);
  assert.equal(template.parentId, null);
  const copy = await contentOf(saved.id);
  assert.equal(textOf(copy), "Check the alarms on {{date}}");
  assert.notEqual(blockIds(copy)[0], "p1");
  // Not derived: its mentions and to-dos stay quiet until a page uses it.
  assert.equal(await prisma.pageReference.count({ where: { pageId: saved.id } }), 0);
  assert.deepEqual(published().filter((notice) => notice.k === "templates.changed").map((notice) => notice.channel), [`ws:${t.ws.id}`]);

  // Out of the tree, lists and search (readablePageWhere leaves templates out by default).
  const visible = await prisma.page.findMany({ where: { ...readablePageWhere(t.ada.id), workspaceId: t.ws.id }, select: { id: true } });
  assert.ok(!visible.some((row) => row.id === saved.id));

  // Listed for everyone after the built-ins; its creator and managers may change it.
  for (const [who, steward] of [[t.sam, true], [t.owner, true], [t.admin, true], [t.ada, false]]) {
    const item = (await api(who.id).pageTemplate.list({ workspaceId: t.ws.id })).find((entry) => entry.key === saved.id);
    assert.ok(item, who.name);
    assert.equal(item.builtIn, false);
    assert.equal(item.description, "For every launch");
    assert.deepEqual(item.can, { edit: steward, delete: steward }, who.name);
    assert.equal(item.createdBy.label, "Sam Okoro");
  }
  const preview = await api(t.ada.id).pageTemplate.preview({ workspaceId: t.ws.id, key: saved.id });
  assert.equal(textOf(preview.content), `Check the alarms on ${templateDate(new Date(), "Africa/Lagos")}`);
});

test("private pages: others can't save or preview them; the creator's saved copy becomes a Workspace template", async () => {
  const t = await team();
  const secret = await page(t, t.ada, { title: "My notes", access: "PRIVATE", content: [paragraph("p1", text("Only mine"))] });
  await expectCode(api(t.sam.id).pageTemplate.saveFromPage({ pageId: secret.id, name: "Stolen" }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageTemplate.preview({ workspaceId: t.ws.id, key: secret.id }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: secret.id }), "NOT_FOUND");
  // A page that is not a template can't be used as one, even by its creator.
  await expectCode(api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: secret.id }), "NOT_FOUND", /Template not found/);
  const saved = await api(t.ada.id).pageTemplate.saveFromPage({ pageId: secret.id, name: "Notes layout" });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: saved.id } })).access, "WORKSPACE");
  // The private page itself is untouched.
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: secret.id } })).access, "PRIVATE");

  // Databases can't be saved; templates of another workspace aren't reachable.
  const database = await page(t, t.ada, { title: "Tracker", kind: "DATABASE", dbSchema: { properties: [] } });
  await expectCode(api(t.ada.id).pageTemplate.saveFromPage({ pageId: database.id, name: "Tracker" }), "BAD_REQUEST");
  const other = await team();
  await expectCode(api(other.ada.id).pageTemplate.preview({ workspaceId: other.ws.id, key: saved.id }), "NOT_FOUND");
  await expectCode(api(other.ada.id).pageTemplate.createPage({ workspaceId: other.ws.id, key: saved.id }), "NOT_FOUND");
});

test("only a template's creator and managers rename and delete it; pages made from it keep their content", async () => {
  const t = await team();
  const source = await page(t, t.sam, { title: "Standup", content: [paragraph("p1", text("Yesterday, today, blockers"))] });
  const saved = await api(t.sam.id).pageTemplate.saveFromPage({ pageId: source.id, name: "Standup {{date}}" });

  await expectCode(api(t.ada.id).pageTemplate.update({ templateId: saved.id, name: "Mine now" }), "FORBIDDEN", /creator or a workspace manager/);
  await expectCode(api(t.ada.id).pageTemplate.delete({ templateId: saved.id }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).pageTemplate.delete({ templateId: saved.id }), "NOT_FOUND");
  // A normal page is not a template to rename.
  await expectCode(api(t.sam.id).pageTemplate.update({ templateId: source.id, name: "Nope" }), "NOT_FOUND");

  await live(() => api(t.admin.id).pageTemplate.update({ templateId: saved.id, description: "Daily check-in" }));
  assert.ok(published().some((notice) => notice.k === "templates.changed" && notice.channel === `ws:${t.ws.id}`));
  const renamed = await prisma.page.findUniqueOrThrow({ where: { id: saved.id } });
  assert.equal(renamed.title, "Standup {{date}}");
  assert.equal(renamed.templateDescription, "Daily check-in");
  await api(t.sam.id).pageTemplate.update({ templateId: saved.id, description: null });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: saved.id } })).templateDescription, null);

  // A page from it: the name, filled, is its title; it remembers the template.
  const made = await api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: saved.id });
  const madeRow = await prisma.page.findUniqueOrThrow({ where: { id: made.id } });
  assert.equal(madeRow.title, `Standup ${templateDate(new Date(), "Africa/Lagos")}`);
  assert.equal(madeRow.fromTemplate, saved.id);
  assert.equal(textOf(await contentOf(made.id)), "Yesterday, today, blockers");

  // Editing the template (as a page) never reaches pages made from it.
  await editPageDoc(saved.id, { userId: t.sam.id }, (fragment) => fragment.insert(fragment.length, [jsonToYXml(paragraph("p2", text("New section")))]));
  assert.match(textOf(await contentOf(saved.id)), /New section/);
  assert.equal(textOf(await contentOf(made.id)), "Yesterday, today, blockers");

  await live(() => api(t.sam.id).pageTemplate.delete({ templateId: saved.id }));
  assert.equal(await prisma.page.count({ where: { id: saved.id } }), 0);
  assert.ok(published().some((notice) => notice.k === "templates.changed" && notice.channel === `ws:${t.ws.id}`));
  assert.ok(!(await api(t.ada.id).pageTemplate.list({ workspaceId: t.ws.id })).some((item) => item.key === saved.id));
  // The page made from it stays, with its content.
  assert.equal(textOf(await contentOf(made.id)), "Yesterday, today, blockers");
  await expectCode(api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: saved.id }), "NOT_FOUND");
});

test("a workspace holds up to 100 templates", async () => {
  const t = await team();
  let position = null;
  const rows = Array.from({ length: 100 }, (_, index) => {
    position = positionBetween(position, null);
    return { workspaceId: t.ws.id, position, title: `Template ${index}`, isTemplate: true, createdById: t.owner.id, createdByLabel: "Olu Owner", ownerId: t.owner.id };
  });
  await prisma.page.createMany({ data: rows });
  const source = await page(t, t.ada);
  await expectCode(api(t.ada.id).pageTemplate.saveFromPage({ pageId: source.id, name: "One more" }), "CONFLICT", /100 templates/);
  const list = await api(t.ada.id).pageTemplate.list({ workspaceId: t.ws.id });
  assert.equal(list.filter((item) => !item.builtIn).length, 100);
  // Deleting one makes room.
  const first = await prisma.page.findFirstOrThrow({ where: { workspaceId: t.ws.id, isTemplate: true } });
  await api(t.owner.id).pageTemplate.delete({ templateId: first.id });
  await api(t.ada.id).pageTemplate.saveFromPage({ pageId: source.id, name: "One more" });
});

// ---------------------------------------------------------------------------
// Chips on an empty page (FR-26)
// ---------------------------------------------------------------------------

test("a chip fills an empty page; once it has a title or content the template is refused", async () => {
  const t = await team();
  const empty = await page(t, t.ada, { title: "" });
  const filled = await live(() => api(t.sam.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", pageId: empty.id }));
  assert.equal(filled.id, empty.id);
  const row = await prisma.page.findUniqueOrThrow({ where: { id: empty.id } });
  assert.equal(row.title, "Proposal");
  assert.equal(row.icon, "📝");
  assert.equal(row.fromTemplate, "proposal");
  assert.equal(row.lastSeq, 1, "stored as one update, like a browser's");
  assert.equal(row.lastEditedById, t.sam.id);
  assert.match(row.plainText, /Decisions this proposal asks for/);
  const content = await contentOf(empty.id);
  assert.equal(content.content.at(-1).type, "decisionDraft");
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === empty.id && notice.channel === `ws:${t.ws.id}`));

  // Now it has a title and content: refused, and nothing changes.
  await expectCode(api(t.sam.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "retrospective", pageId: empty.id }), "CONFLICT", /already has content/);
  const written = await page(t, t.ada, { title: "", content: [paragraph("p1", text("My words"))] });
  await expectCode(api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", pageId: written.id }), "CONFLICT", /already has content/);
  assert.equal(textOf(await contentOf(written.id)), "My words");
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: written.id } })).title, "");

  // Only editors fill a page: Sam reads Ada's Locked page; nobody else sees her private one.
  const locked = await page(t, t.ada, { title: "", access: "LOCKED" });
  await expectCode(api(t.sam.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", pageId: locked.id }), "FORBIDDEN");
  const secret = await page(t, t.ada, { title: "", access: "PRIVATE" });
  await expectCode(api(t.sam.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "proposal", pageId: secret.id }), "NOT_FOUND");
  // Ada fills her own private page; its notices reach her alone.
  await live(() => api(t.ada.id).pageTemplate.createPage({ workspaceId: t.ws.id, key: "one-on-one", pageId: secret.id }));
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: secret.id } })).fromTemplate, "one-on-one");
  const aboutSecret = published().filter((notice) => notice.g === secret.id);
  assert.ok(aboutSecret.length > 0);
  assert.ok(aboutSecret.every((notice) => notice.channel === `user:${t.ada.id}`));
});
