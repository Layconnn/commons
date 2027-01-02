import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Databases, row 8 (knowledge TDD, test plan; FRD FR-44 to FR-51, FR-70,
// FR-72, NFR-3, NFR-7) against a real database: creating a database, its
// properties and their limits, type changes with counts and confirmation,
// values checked per type, concurrent cell edits on one row, filters and
// sorts per operator, board grouping and row moves, shared views, access
// for readers, Locked and private databases, live notices, and the timing
// of database.rows over 1,000 rows with 3 filters and 2 sorts.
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

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options.jobId });

// Notices as the live driver would send them.
const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
setDeriveSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const randomCuid = () => `c${suffix().slice(0, 24)}`;
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `db-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `db_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Databases", slug: `db-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  return { ws, owner, ada, sam, outsider };
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

// A database with one property of each type; returns its id and property ids.
async function vendors(t, creator = t.ada, input = {}) {
  const caller = api(creator.id);
  const { id } = await caller.database.create({ workspaceId: t.ws.id, title: "Vendors", ...input });
  const add = async (name, type) => {
    const info = await caller.database.updateSchema({ databaseId: id, change: { op: "add", name, type } });
    return info.schema.properties.at(-1).id;
  };
  const ids = {
    status: await add("Status", "select"),
    score: await add("Score", "number"),
    notes: await add("Notes", "text"),
    owner: await add("Owner", "person"),
    due: await add("Due", "date"),
    signed: await add("Signed", "checkbox"),
    site: await add("Site", "url"),
    tags: await add("Tags", "multiSelect"),
    decision: await add("Decision", "decision"),
    created: await add("Created", "createdTime"),
  };
  await caller.database.updateSchema({ databaseId: id, change: { op: "setOptions", propertyId: ids.status, options: [
    { id: "o_new", label: "New", color: "blue" }, { id: "o_talk", label: "Talking", color: "yellow" }, { id: "o_won", label: "Won", color: "green" },
  ] } });
  await caller.database.updateSchema({ databaseId: id, change: { op: "setOptions", propertyId: ids.tags, options: [
    { id: "o_eu", label: "EU", color: "purple" }, { id: "o_us", label: "US", color: "red" },
  ] } });
  return { id, ids, caller };
}

// An ISO day relative to today (UTC).
const day = (offset) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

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
// FR-44: creating a database
// ---------------------------------------------------------------------------

test("a new database has a Title property, a Table view and a DATABASE_CREATED event (FR-44, FR-70)", async () => {
  const t = await team();
  const { id } = await api(t.ada.id).database.create({ workspaceId: t.ws.id, title: "Vendors" });
  const info = await api(t.sam.id).database.get({ databaseId: id });
  assert.deepEqual(info.schema.properties, [{ id: "title", name: "Title", type: "title" }]);
  assert.deepEqual(info.views.map((view) => [view.name, view.type]), [["Table", "TABLE"]]);
  assert.equal(info.rowCount, 0);
  assert.equal(info.canEdit, true);
  const stored = await prisma.page.findUniqueOrThrow({ where: { id } });
  assert.equal(stored.kind, "DATABASE");
  assert.equal(stored.access, "WORKSPACE");
  const events = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, subjectId: id } });
  assert.deepEqual(events.map((event) => event.kind), ["DATABASE_CREATED"]);
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === id && notice.channel === `ws:${t.ws.id}`));

  // Outsiders can't create in the workspace, nor read the database.
  await expectCode(api(t.outsider.id).database.create({ workspaceId: t.ws.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).database.get({ databaseId: id }), "NOT_FOUND");
  // A plain page isn't a database.
  const doc = await prisma.page.create({ data: { workspaceId: t.ws.id, position: "5", title: "Doc", createdById: t.ada.id, createdByLabel: "Ada", ownerId: t.ada.id } });
  await expectCode(api(t.ada.id).database.get({ databaseId: doc.id }), "NOT_FOUND", /Database not found/);
  // Inside a page it can edit; never inside another database.
  const inside = await api(t.ada.id).database.create({ workspaceId: t.ws.id, parentId: doc.id });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: inside.id } })).parentId, doc.id);
  await expectCode(api(t.ada.id).database.create({ workspaceId: t.ws.id, parentId: id }), "BAD_REQUEST");
});

test("a private database writes no event and tells only its creator (FR-72, NFR-2)", async () => {
  const t = await team();
  const { id } = await api(t.ada.id).database.create({ workspaceId: t.ws.id, private: true, title: "Salaries" });
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: id } }), 0);
  assert.deepEqual(published().filter((notice) => notice.g === id).map((notice) => notice.channel), [`user:${t.ada.id}`]);
  sent.length = 0;
  const row = await api(t.ada.id).database.addRow({ databaseId: id, title: "Ada" });
  for (const notice of published()) assert.ok(!notice.channel.startsWith("ws:"), `no workspace notice for a private database (${notice.k})`);
  assert.ok(published().some((notice) => notice.k === "database.changed" && notice.g === id && notice.channel === `user:${t.ada.id}`));
  // Others, managers included, get NOT_FOUND on every read and write.
  for (const other of [t.sam, t.owner]) {
    await expectCode(api(other.id).database.get({ databaseId: id }), "NOT_FOUND");
    await expectCode(api(other.id).database.rows({ databaseId: id }), "NOT_FOUND");
    await expectCode(api(other.id).database.row({ databaseId: id, rowId: row.id }), "NOT_FOUND");
    await expectCode(api(other.id).database.setCell({ rowId: row.id, propertyId: "title", value: { type: "text", value: "x" } }), "NOT_FOUND");
  }
});

// ---------------------------------------------------------------------------
// FR-45: properties
// ---------------------------------------------------------------------------

test("properties: add up to 30, rename, reorder, format, options and delete (FR-45)", async () => {
  const t = await team();
  const { id, ids, caller } = await vendors(t);
  let info = await caller.database.get({ databaseId: id });
  assert.equal(info.schema.properties.length, 11);
  assert.deepEqual(info.schema.properties.find((property) => property.id === ids.status).options.map((option) => option.label), ["New", "Talking", "Won"]);
  for (let index = info.schema.properties.length; index < 30; index += 1) await caller.database.updateSchema({ databaseId: id, change: { op: "add", name: `Extra ${index}`, type: "text" } });
  await expectCode(caller.database.updateSchema({ databaseId: id, change: { op: "add", name: "One too many", type: "text" } }), "BAD_REQUEST", /30 properties/);

  info = await caller.database.updateSchema({ databaseId: id, change: { op: "rename", propertyId: ids.score, name: "Rating" } });
  assert.equal(info.schema.properties.find((property) => property.id === ids.score).name, "Rating");
  const reversed = info.schema.properties.map((property) => property.id).reverse();
  info = await caller.database.updateSchema({ databaseId: id, change: { op: "reorder", propertyIds: reversed } });
  assert.deepEqual(info.schema.properties.map((property) => property.id), reversed);
  await expectCode(caller.database.updateSchema({ databaseId: id, change: { op: "reorder", propertyIds: reversed.slice(1) } }), "BAD_REQUEST");
  info = await caller.database.updateSchema({ databaseId: id, change: { op: "setFormat", propertyId: ids.score, format: "percent" } });
  assert.equal(info.schema.properties.find((property) => property.id === ids.score).format, "percent");
  await expectCode(caller.database.updateSchema({ databaseId: id, change: { op: "setFormat", propertyId: ids.notes, format: "percent" } }), "BAD_REQUEST");
  await expectCode(caller.database.updateSchema({ databaseId: id, change: { op: "setOptions", propertyId: ids.notes, options: [] } }), "BAD_REQUEST");
  // The title stays, with its type.
  await expectCode(caller.database.updateSchema({ databaseId: id, change: { op: "delete", propertyId: "title" } }), "BAD_REQUEST");
  await expectCode(caller.database.updateSchema({ databaseId: id, change: { op: "retype", propertyId: "title", type: "text" } }), "BAD_REQUEST");

  // Deleting a property removes its values and cleans the views using it.
  const row = await caller.database.addRow({ databaseId: id, title: "Acme", values: { [ids.notes]: { type: "text", value: "Call back" }, [ids.status]: { type: "select", value: "o_new" } } });
  // After the reorder, a new board groups by the first groupable property in the new order.
  const view = await caller.database.createView({ databaseId: id, name: "Board", type: "BOARD" });
  assert.equal(view.groupBy, reversed.find((propertyId) => [ids.status, ids.owner, ids.signed].includes(propertyId)));
  await caller.database.updateView({ viewId: view.id, groupBy: ids.status, filters: [{ propertyId: ids.notes, op: "contains", value: "call" }], sorts: [{ propertyId: ids.notes, direction: "asc" }], cardProps: [ids.notes] });
  await caller.database.updateSchema({ databaseId: id, change: { op: "delete", propertyId: ids.notes } });
  const stored = await prisma.page.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(ids.notes in stored.properties, false);
  assert.equal(stored.properties[ids.status].value, "o_new");
  const cleaned = (await caller.database.get({ databaseId: id })).views.find((candidate) => candidate.id === view.id);
  assert.deepEqual([cleaned.filters, cleaned.sorts, cleaned.cardProps, cleaned.groupBy], [[], [], [], ids.status]);

  // Removing an option clears the cells that held it.
  await caller.database.updateSchema({ databaseId: id, change: { op: "setOptions", propertyId: ids.status, options: [{ id: "o_won", label: "Won", color: "green" }] } });
  assert.equal((await caller.database.row({ databaseId: id, rowId: row.id })).cells[ids.status], null);
});

test("changing a type converts what it can and confirms how many values it clears (FR-45)", async () => {
  const t = await team();
  const { id, ids, caller } = await vendors(t);
  const rows = [];
  for (const value of ["12", "1,500", "high", "low"]) rows.push(await caller.database.addRow({ databaseId: id, values: { [ids.notes]: { type: "text", value } } }));
  await expectCode(caller.database.updateSchema({ databaseId: id, change: { op: "retype", propertyId: ids.notes, type: "number" } }), "CONFLICT", /^Changing Notes to Number clears 2 values that aren't numbers\.$/);
  // Nothing changed until confirmed.
  assert.equal((await caller.database.get({ databaseId: id })).schema.properties.find((property) => property.id === ids.notes).type, "text");
  await caller.database.updateSchema({ databaseId: id, change: { op: "retype", propertyId: ids.notes, type: "number", confirm: true } });
  const result = await caller.database.rows({ databaseId: id, sorts: [] });
  assert.deepEqual(rows.map((row) => result.rows.find((item) => item.id === row.id).cells[ids.notes]), [
    { type: "number", value: 12 }, { type: "number", value: 1500 }, null, null,
  ]);
  // Select to multi-select keeps values and options.
  await caller.database.setCell({ rowId: rows[0].id, propertyId: ids.status, value: { type: "select", value: "o_won" } });
  await caller.database.updateSchema({ databaseId: id, change: { op: "retype", propertyId: ids.status, type: "multiSelect" } });
  assert.deepEqual((await caller.database.row({ databaseId: id, rowId: rows[0].id })).cells[ids.status], { type: "multiSelect", value: ["o_won"] });
  // Text to select makes options from the values.
  await caller.database.updateSchema({ databaseId: id, change: { op: "retype", propertyId: ids.site, type: "text" } });
  await caller.database.setCell({ rowId: rows[1].id, propertyId: ids.site, value: { type: "text", value: "Lagos" } });
  const asSelect = await caller.database.updateSchema({ databaseId: id, change: { op: "retype", propertyId: ids.site, type: "select" } });
  const lagos = asSelect.schema.properties.find((property) => property.id === ids.site).options.find((option) => option.label === "Lagos");
  assert.ok(lagos);
  assert.deepEqual((await caller.database.row({ databaseId: id, rowId: rows[1].id })).cells[ids.site], { type: "select", value: lagos.id });
});

// ---------------------------------------------------------------------------
// FR-46, FR-47, FR-51: rows and values
// ---------------------------------------------------------------------------

test("values are checked against their property, the workspace and its decisions (FR-46, FR-51)", async () => {
  const t = await team();
  const { id, ids, caller } = await vendors(t);
  const row = await caller.database.addRow({ databaseId: id, title: "Acme" });
  const set = (propertyId, value) => caller.database.setCell({ rowId: row.id, propertyId, value });
  await expectCode(set(ids.status, { type: "select", value: "o_gone" }), "BAD_REQUEST", /options/);
  await expectCode(set(ids.status, { type: "text", value: "New" }), "BAD_REQUEST");
  await expectCode(set(ids.owner, { type: "person", value: t.outsider.id }), "BAD_REQUEST", /member/);
  await expectCode(set(ids.created, { type: "text", value: "x" }), "BAD_REQUEST", /automatically/);
  await expectCode(set(ids.site, { type: "url", value: "javascript:alert(1)" }), "BAD_REQUEST");
  await expectCode(set("p_missing", { type: "text", value: "x" }), "NOT_FOUND");

  // A decision of another workspace is refused; one of this workspace shows its status live.
  const other = await team();
  const otherDiscussion = await prisma.discussion.create({ data: { workspaceId: other.ws.id, authorId: other.ada.id, title: "Elsewhere", body: "?" } });
  const foreign = await api(other.ada.id).decision.create({ workspaceId: other.ws.id, question: "Elsewhere?", idempotencyKey: randomUUID(), sourceDiscussionId: otherDiscussion.id });
  await expectCode(set(ids.decision, { type: "decision", value: foreign.id }), "BAD_REQUEST", /decision in this workspace/);
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Vendors", body: "Which one?" } });
  const decision = await api(t.ada.id).decision.create({ workspaceId: t.ws.id, question: "Pick Acme?", idempotencyKey: randomUUID(), sourceDiscussionId: discussion.id });
  let updated = await set(ids.decision, { type: "decision", value: decision.id });
  assert.deepEqual(updated.cells[ids.decision], { type: "decisionView", value: decision.id, status: "PROPOSED", question: "Pick Acme?" });
  await prisma.decision.update({ where: { id: decision.id }, data: { status: "DECIDED", decidedAt: new Date() } });
  assert.equal((await caller.database.row({ databaseId: id, rowId: row.id })).cells[ids.decision].status, "DECIDED");
  // Filtering by decision status works.
  assert.equal((await caller.database.rows({ databaseId: id, filters: [{ propertyId: ids.decision, op: "statusIs", value: "DECIDED" }] })).total, 1);
  assert.equal((await caller.database.rows({ databaseId: id, filters: [{ propertyId: ids.decision, op: "statusIs", value: "PROPOSED" }] })).total, 0);

  updated = await set(ids.owner, { type: "person", value: t.sam.id });
  assert.deepEqual(updated.cells[ids.owner], { type: "personView", value: t.sam.id, label: "Sam Okoro" });
  updated = await set(ids.tags, { type: "multiSelect", value: ["o_eu", "o_eu", "o_us"] });
  assert.deepEqual(updated.cells[ids.tags], { type: "multiSelect", value: ["o_eu", "o_us"] });
  updated = await set(ids.tags, null);
  assert.equal(updated.cells[ids.tags], null);
  assert.equal(updated.cells[ids.created].type, "time");
  // The title cell is the row page's title.
  sent.length = 0;
  updated = await set("title", { type: "text", value: "Acme Ltd" });
  assert.equal(updated.title, "Acme Ltd");
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: row.id } })).title, "Acme Ltd");
  assert.ok(published().some((notice) => notice.k === "database.changed" && notice.g === id && notice.channel === `ws:${t.ws.id}`));
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === row.id));
});

test("two people editing different cells of one row keep both changes (FR-47)", async () => {
  const t = await team();
  const { id, ids } = await vendors(t);
  const row = await api(t.ada.id).database.addRow({ databaseId: id, title: "Acme" });
  for (let round = 0; round < 5; round += 1) {
    await Promise.all([
      api(t.ada.id).database.setCell({ rowId: row.id, propertyId: ids.score, value: { type: "number", value: round } }),
      api(t.sam.id).database.setCell({ rowId: row.id, propertyId: ids.notes, value: { type: "text", value: `Round ${round}` } }),
      api(t.ada.id).database.setCell({ rowId: row.id, propertyId: ids.signed, value: { type: "checkbox", value: round % 2 === 0 } }),
    ]);
    const cells = (await api(t.sam.id).database.row({ databaseId: id, rowId: row.id })).cells;
    assert.deepEqual([cells[ids.score], cells[ids.notes], cells[ids.signed]], [
      { type: "number", value: round }, { type: "text", value: `Round ${round}` }, { type: "checkbox", value: round % 2 === 0 },
    ]);
  }
});

test("rows: add after a row, move when unsorted, leave with the trash, 1,000 at most (FR-46)", async () => {
  const t = await team();
  const { id, caller } = await vendors(t);
  const a = await caller.database.addRow({ databaseId: id, title: "A" });
  const c = await caller.database.addRow({ databaseId: id, title: "C" });
  const b = await caller.database.addRow({ databaseId: id, title: "B", afterId: a.id });
  const titles = async () => (await caller.database.rows({ databaseId: id })).rows.map((row) => row.title);
  assert.deepEqual(await titles(), ["A", "B", "C"]);
  await caller.database.moveRow({ rowId: c.id, beforeId: a.id });
  assert.deepEqual(await titles(), ["C", "A", "B"]);
  await caller.database.moveRow({ rowId: c.id, afterId: b.id });
  assert.deepEqual(await titles(), ["A", "B", "C"]);
  await expectCode(caller.database.moveRow({ rowId: a.id, afterId: randomCuid() }), "NOT_FOUND");
  // A row in the trash leaves the table.
  await prisma.page.update({ where: { id: b.id }, data: { archivedAt: new Date(), archivedById: t.ada.id, archiveRootId: b.id } });
  assert.deepEqual(await titles(), ["A", "C"]);
  assert.equal((await caller.database.get({ databaseId: id })).rowCount, 2);
  // Rows are pages that answer to their database.
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: a.id } })).databaseId, id);

  // The 1,000-row limit.
  await prisma.page.createMany({ data: Array.from({ length: 998 }, (_, index) => ({
    workspaceId: t.ws.id, databaseId: id, position: `9${String(index).padStart(4, "0")}`, title: `Bulk ${index}`, createdById: t.ada.id, createdByLabel: "Ada",
  })) });
  await expectCode(caller.database.addRow({ databaseId: id }), "BAD_REQUEST", /1,000 rows/);
});

// ---------------------------------------------------------------------------
// FR-48: filters and sorts
// ---------------------------------------------------------------------------

test("filters per operator and sorts apply on the server, 100 at a time (FR-48)", async () => {
  const t = await team();
  const { id, ids, caller } = await vendors(t);
  const add = (title, values) => caller.database.addRow({ databaseId: id, title, values });
  await add("Acme", { [ids.status]: { type: "select", value: "o_new" }, [ids.score]: { type: "number", value: 3 }, [ids.notes]: { type: "text", value: "Strong in EU" }, [ids.owner]: { type: "person", value: t.ada.id }, [ids.due]: { type: "date", value: day(-2) }, [ids.signed]: { type: "checkbox", value: true }, [ids.tags]: { type: "multiSelect", value: ["o_eu"] } });
  await add("Globex", { [ids.status]: { type: "select", value: "o_won" }, [ids.score]: { type: "number", value: 9 }, [ids.owner]: { type: "person", value: t.sam.id }, [ids.due]: { type: "date", value: day(3) }, [ids.tags]: { type: "multiSelect", value: ["o_eu", "o_us"] } });
  await add("Initech", { [ids.score]: { type: "number", value: 5 }, [ids.due]: { type: "date", value: day(30) } });
  await add("", {});
  const names = async (filters, sorts = []) => (await caller.database.rows({ databaseId: id, filters, sorts })).rows.map((row) => row.title);
  const f = (propertyId, op, value) => ({ propertyId, op, ...(value === undefined ? {} : { value }) });

  assert.deepEqual(await names([f("title", "contains", "ac")]), ["Acme"]);
  assert.deepEqual(await names([f("title", "is", "globex")]), ["Globex"]);
  assert.deepEqual(await names([f("title", "isEmpty")]), [""]);
  assert.deepEqual(await names([f(ids.notes, "contains", "eu")]), ["Acme"]);
  assert.deepEqual(await names([f(ids.score, "eq", 5)]), ["Initech"]);
  assert.deepEqual(await names([f(ids.score, "neq", 5)]), ["Acme", "Globex", ""]);
  assert.deepEqual(await names([f(ids.score, "lt", 5)]), ["Acme"]);
  assert.deepEqual(await names([f(ids.score, "gt", 4)]), ["Globex", "Initech"]);
  assert.deepEqual(await names([f(ids.score, "isEmpty")]), [""]);
  assert.deepEqual(await names([f(ids.status, "is", "o_new")]), ["Acme"]);
  assert.deepEqual(await names([f(ids.status, "isNot", "o_new")]), ["Globex", "Initech", ""]);
  assert.deepEqual(await names([f(ids.status, "isEmpty")]), ["Initech", ""]);
  assert.deepEqual(await names([f(ids.tags, "contains", "o_us")]), ["Globex"]);
  assert.deepEqual(await names([f(ids.owner, "is", t.sam.id)]), ["Globex"]);
  assert.deepEqual(await names([f(ids.owner, "isMe")]), ["Acme"]);
  assert.deepEqual(await names([f(ids.due, "before", day(0))]), ["Acme"]);
  assert.deepEqual(await names([f(ids.due, "after", day(0))]), ["Globex", "Initech"]);
  assert.deepEqual(await names([f(ids.due, "on", day(3))]), ["Globex"]);
  assert.deepEqual(await names([f(ids.due, "pastWeek")]), ["Acme"]);
  assert.deepEqual(await names([f(ids.due, "nextWeek")]), ["Globex"]);
  assert.deepEqual(await names([f(ids.due, "isEmpty")]), [""]);
  assert.deepEqual(await names([f(ids.signed, "is", true)]), ["Acme"]);
  assert.deepEqual(await names([f(ids.signed, "is", false)]), ["Globex", "Initech", ""]);
  assert.deepEqual(await names([f(ids.created, "on", day(0))]), ["Acme", "Globex", "Initech", ""]);
  // All filters must match; an unfinished one (no value yet) is left out.
  assert.deepEqual(await names([f(ids.tags, "contains", "o_eu"), f(ids.score, "gt", 4)]), ["Globex"]);
  assert.deepEqual(await names([f(ids.score, "gt", null)]), ["Acme", "Globex", "Initech", ""]);
  // Operators the type doesn't take, and unknown properties, are refused.
  await expectCode(caller.database.rows({ databaseId: id, filters: [f(ids.signed, "isEmpty")] }), "BAD_REQUEST");
  await expectCode(caller.database.rows({ databaseId: id, filters: [f("p_nope", "is", "x")] }), "BAD_REQUEST");

  // Sorts in order; empty values last in both directions.
  assert.deepEqual(await names([], [{ propertyId: ids.score, direction: "desc" }]), ["Globex", "Initech", "Acme", ""]);
  assert.deepEqual(await names([], [{ propertyId: ids.status, direction: "asc" }, { propertyId: "title", direction: "desc" }]), ["Acme", "Globex", "Initech", ""]);
  assert.deepEqual(await names([], [{ propertyId: ids.owner, direction: "desc" }, { propertyId: "title", direction: "asc" }]), ["Globex", "Acme", "Initech", ""]);
  // A saved view's filters and sorts apply when it is named.
  const view = await caller.database.createView({ databaseId: id, name: "Scored", type: "TABLE" });
  await caller.database.updateView({ viewId: view.id, filters: [f(ids.score, "gt", 0)], sorts: [{ propertyId: ids.score, direction: "asc" }] });
  assert.deepEqual((await caller.database.rows({ databaseId: id, viewId: view.id })).rows.map((row) => row.title), ["Acme", "Initech", "Globex"]);
  await expectCode(caller.database.rows({ databaseId: id, viewId: randomCuid() }), "NOT_FOUND");
  // Paging.
  const first = await caller.database.rows({ databaseId: id, take: 3 });
  assert.equal(first.rows.length, 3);
  assert.equal(first.total, 4);
  const second = await caller.database.rows({ databaseId: id, take: 3, cursor: first.nextCursor });
  assert.deepEqual([second.rows.length, second.nextCursor], [1, null]);
});

// ---------------------------------------------------------------------------
// FR-49, FR-50: boards and views
// ---------------------------------------------------------------------------

test("boards group by select, person or checkbox; moving a card sets the property (FR-49)", async () => {
  const t = await team();
  const { id, ids, caller } = await vendors(t);
  const board = await caller.database.createView({ databaseId: id, name: "Pipeline", type: "BOARD" });
  assert.equal(board.groupBy, ids.status);
  await expectCode(caller.database.updateView({ viewId: board.id, groupBy: ids.notes }), "BAD_REQUEST", /select, person or checkbox/);
  for (const property of [ids.owner, ids.signed, ids.status]) assert.equal((await caller.database.updateView({ viewId: board.id, groupBy: property })).groupBy, property);
  await expectCode(caller.database.updateView({ viewId: board.id, cardProps: [ids.score, ids.notes, ids.due, ids.owner] }), "BAD_REQUEST");
  assert.deepEqual((await caller.database.updateView({ viewId: board.id, cardProps: [ids.score, ids.owner] })).cardProps, [ids.score, ids.owner]);
  // A card added in a column starts with its value; moving it sets the value.
  const card = await caller.database.addRow({ databaseId: id, title: "Acme", values: { [ids.status]: { type: "select", value: "o_talk" } } });
  assert.deepEqual(card.cells[ids.status], { type: "select", value: "o_talk" });
  const moved = await caller.database.setCell({ rowId: card.id, propertyId: ids.status, value: { type: "select", value: "o_won" } });
  assert.deepEqual(moved.cells[ids.status], { type: "select", value: "o_won" });
  const none = await caller.database.setCell({ rowId: card.id, propertyId: ids.status, value: null });
  assert.equal(none.cells[ids.status], null);
});

test("views: up to 20, shared, renamed, reordered, deleted down to one (FR-50)", async () => {
  const t = await team();
  const { id, ids, caller } = await vendors(t);
  const first = (await caller.database.get({ databaseId: id })).views[0];
  const made = [];
  for (let index = 1; index < 20; index += 1) made.push(await caller.database.createView({ databaseId: id, name: `View ${index}`, type: index % 2 ? "TABLE" : "BOARD" }));
  await expectCode(caller.database.createView({ databaseId: id, name: "Too many" }), "BAD_REQUEST", /20 views/);
  // Every reader sees them.
  assert.equal((await api(t.sam.id).database.get({ databaseId: id })).views.length, 20);
  const renamed = await caller.database.updateView({ viewId: made[0].id, name: "Mine", hidden: [ids.notes] });
  assert.deepEqual([renamed.name, renamed.hidden], ["Mine", [ids.notes]]);
  await expectCode(caller.database.updateView({ viewId: made[0].id, hidden: ["title"] }), "BAD_REQUEST", /title/);
  const order = [made[0].id, first.id, ...made.slice(1).map((view) => view.id)];
  await caller.database.reorderViews({ databaseId: id, viewIds: order });
  assert.deepEqual((await caller.database.get({ databaseId: id })).views.map((view) => view.id), order);
  await expectCode(caller.database.reorderViews({ databaseId: id, viewIds: order.slice(1) }), "BAD_REQUEST");
  for (const view of [first, ...made.slice(1)]) await caller.database.deleteView({ viewId: view.id });
  await expectCode(caller.database.deleteView({ viewId: made[0].id }), "BAD_REQUEST", /at least one view/);
  assert.ok(published().some((notice) => notice.k === "database.changed" && notice.g === id && notice.channel === `ws:${t.ws.id}`));
});

// ---------------------------------------------------------------------------
// Permissions (FRD Permissions, NFR-7)
// ---------------------------------------------------------------------------

test("readers of a Locked database browse it; only its editors change it (NFR-7)", async () => {
  const t = await team();
  const { id, ids, caller } = await vendors(t, t.ada);
  const row = await caller.database.addRow({ databaseId: id, title: "Acme" });
  await prisma.page.update({ where: { id }, data: { access: "LOCKED" } });
  const sam = api(t.sam.id);
  const info = await sam.database.get({ databaseId: id });
  assert.equal(info.canEdit, false);
  assert.equal((await sam.database.rows({ databaseId: id })).total, 1);
  assert.equal((await sam.database.row({ databaseId: id, rowId: row.id })).title, "Acme");
  const view = info.views[0];
  for (const call of [
    () => sam.database.addRow({ databaseId: id }),
    () => sam.database.setCell({ rowId: row.id, propertyId: ids.score, value: { type: "number", value: 1 } }),
    () => sam.database.moveRow({ rowId: row.id }),
    () => sam.database.updateSchema({ databaseId: id, change: { op: "add", name: "Mine", type: "text" } }),
    () => sam.database.createView({ databaseId: id, name: "Mine" }),
    () => sam.database.updateView({ viewId: view.id, name: "Mine" }),
    () => sam.database.deleteView({ viewId: view.id }),
    () => sam.database.reorderViews({ databaseId: id, viewIds: [view.id] }),
  ]) await expectCode(call(), "FORBIDDEN");
  // Managers and page editors edit.
  assert.equal((await api(t.owner.id).database.get({ databaseId: id })).canEdit, true);
  await prisma.pageEditor.create({ data: { pageId: id, workspaceId: t.ws.id, userId: t.sam.id } });
  await sam.database.setCell({ rowId: row.id, propertyId: ids.score, value: { type: "number", value: 7 } });
  // Nothing in a trashed database can be edited.
  await prisma.page.update({ where: { id }, data: { archivedAt: new Date(), archivedById: t.ada.id, archiveRootId: id } });
  await expectCode(caller.database.setCell({ rowId: row.id, propertyId: ids.score, value: { type: "number", value: 8 } }), "FORBIDDEN");
});

// ---------------------------------------------------------------------------
// NFR-3: timing
// ---------------------------------------------------------------------------

test("database.rows over 1,000 rows with 3 filters and 2 sorts stays under 300 ms p95 (NFR-3)", async () => {
  const t = await team();
  const { id, ids, caller } = await vendors(t);
  const options = ["o_new", "o_talk", "o_won"];
  await prisma.page.createMany({ data: Array.from({ length: 1000 }, (_, index) => ({
    workspaceId: t.ws.id, databaseId: id, position: `5${String(index).padStart(4, "0")}`, title: `Vendor ${index}`,
    createdById: t.ada.id, createdByLabel: "Ada",
    properties: {
      [ids.status]: { type: "select", value: options[index % 3] },
      [ids.score]: { type: "number", value: index % 100 },
      [ids.notes]: { type: "text", value: index % 2 ? "Strong in EU" : "Weak" },
      [ids.owner]: { type: "person", value: index % 2 ? t.ada.id : t.sam.id },
      [ids.due]: { type: "date", value: day((index % 60) - 30) },
    },
  })) });
  const input = {
    databaseId: id,
    filters: [{ propertyId: ids.status, op: "isNot", value: "o_won" }, { propertyId: ids.score, op: "gt", value: 10 }, { propertyId: ids.notes, op: "contains", value: "eu" }],
    sorts: [{ propertyId: ids.due, direction: "desc" }, { propertyId: "title", direction: "asc" }],
  };
  const first = await caller.database.rows(input);
  assert.ok(first.total > 100 && first.total < 1000, `filtered to ${first.total}`);
  assert.equal(first.rows.length, 100);
  const timings = [];
  for (let run = 0; run < 20; run += 1) {
    const started = performance.now();
    await caller.database.rows(input);
    timings.push(performance.now() - started);
  }
  timings.sort((a, b) => a - b);
  const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
  assert.ok(p95 < 300, `database.rows p95 was ${p95.toFixed(1)} ms`);
});
