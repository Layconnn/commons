import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Imports (H7 TDD, test plan; FRD FR-17, FR-49 to FR-55) against a real
// database, with plans made by the same code the browser runs: who may
// import, batches that can be sent twice, pages with links, tables and
// backlinks, a Notion export into a database with row pages, CSV rows into
// tasks, limits, resume, finish, undo, private destinations and the sweep.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
process.env.NEXT_PUBLIC_APP_URL = "https://commons.test";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { importSweep } = jiti("../imports/import-sweep.ts");
const { parseFiles } = jiti("../../lib/imports/tree.ts");
const { parseCsv, chooseColumns } = jiti("../../lib/imports/csv.ts");
const { planFiles, planDatabase, planTasks } = jiti("../../lib/imports/plan.ts");
const { guessTaskMapping } = jiti("../../lib/imports/task-fields.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const jobs = [];
notificationQueue.add = async (name, payload, options) => { jobs.push({ name, payload }); return { id: options?.jobId }; };

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
beforeEach(() => { sent.length = 0; jobs.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `im-${suffix()}`, headers: new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130" }),
    requestMethod: "POST", ip: "203.0.113.9", responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `im_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function setup() {
  const [owner, admin, ada, guest, outsider] = await Promise.all(["Olu Owner", "Amy Admin", "Ada Lovelace", "Gus Guest", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `im-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: guest.id, role: "GUEST" } });
  return { ws, owner, admin, ada, guest, outsider };
}

const upload = (files, others = []) => ({ name: "export.zip", files: Object.entries(files).map(([path, text]) => ({ path, text })), others });
const markdown = (files) => planFiles("MARKDOWN", "notes.zip", parseFiles(upload(files), "MARKDOWN"));
const start = (who, ws, plan, extra = {}) => api(who.id).importer.start({ workspaceId: ws.id, kind: plan.kind, name: plan.name, expected: plan.expected, ...extra });
const send = async (who, job, plan, from = 1, to = plan.batches.length) => {
  for (let batch = from; batch <= to; batch += 1) await api(who.id).importer.addBatch({ jobId: job.id, batch, items: plan.batches[batch - 1] });
};
async function run(who, ws, plan, extra) {
  const job = await start(who, ws, plan, extra);
  await send(who, job, plan);
  return api(who.id).importer.finish({ jobId: job.id, warnings: plan.warnings });
}
const pagesOf = (jobId) => prisma.page.findMany({ where: { importJobId: jobId }, orderBy: [{ createdAt: "asc" }, { position: "asc" }] });
const activities = (ws, kind) => prisma.activityEvent.findMany({ where: { workspaceId: ws.id, kind } });
const HOUR = 60 * 60 * 1000;
const age = (jobId, ms) => prisma.importJob.update({ where: { id: jobId }, data: { createdAt: new Date(Date.now() - ms), completedAt: null } });
const sweepNow = () => importSweep(new Date(), Date.now() + 30_000);

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("only people who may import reach imports, and only the importer goes on with one (FR-17, FR-49)", async () => {
  const s = await setup();
  const plan = markdown({ "a.md": "# A" });
  await assert.rejects(start(s.ada, s.ws, plan), { code: "FORBIDDEN" });
  await assert.rejects(api(s.ada.id).importer.list({ workspaceId: s.ws.id }), { code: "FORBIDDEN" });
  for (const who of [s.guest, s.outsider]) await assert.rejects(api(who.id).importer.list({ workspaceId: s.ws.id }));
  const job = await start(s.admin, s.ws, plan);
  assert.equal(job.status, "RUNNING");
  await assert.rejects(api(s.outsider.id).importer.get({ jobId: job.id }), { code: "NOT_FOUND" });
  await assert.rejects(api(s.ada.id).importer.get({ jobId: job.id }), { code: "FORBIDDEN" });
  await assert.rejects(send(s.owner, job, plan), { code: "FORBIDDEN" });
  // One at a time for each person.
  await assert.rejects(start(s.admin, s.ws, plan), { code: "CONFLICT" });
  assert.equal((await start(s.owner, s.ws, plan)).status, "RUNNING");
  assert.equal(await prisma.page.count({ where: { workspaceId: s.ws.id } }), 0, "starting writes no page");
});

test("Markdown becomes a tree of pages with links, tables, to-dos and backlinks; a batch sent twice changes nothing (FR-50, FR-53, FR-54)", async () => {
  const s = await setup();
  const plan = markdown({
    "Guide/Plan.md": "# The plan\n\nSee [the steps](Steps.md) and [gone](nowhere.md).\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- [ ] Ship it",
    "Guide/Steps.md": "Steps to [plan](Plan.md)",
    "Top.md": "top",
  });
  const job = await start(s.admin, s.ws, plan);
  const first = await api(s.admin.id).importer.addBatch({ jobId: job.id, batch: 1, items: plan.batches[0] });
  const again = await api(s.admin.id).importer.addBatch({ jobId: job.id, batch: 1, items: plan.batches[0] });
  const ids = (result) => result.created.map((item) => item.refId).sort();
  assert.deepEqual(ids(again), ids(first));
  const done = await api(s.admin.id).importer.finish({ jobId: job.id, warnings: plan.warnings });
  assert.equal(done.status, "COMPLETED");
  assert.deepEqual(done.created, { pages: 4, databases: 0, rows: 0, tasks: 0 });
  assert.ok(done.canUndo);
  assert.equal((await api(s.admin.id).importer.finish({ jobId: job.id, warnings: [] })).status, "COMPLETED");

  const pages = await pagesOf(job.id);
  assert.equal(pages.length, 4);
  const by = Object.fromEntries(pages.map((page) => [page.title, page]));
  assert.equal(by["The plan"].parentId, by.Guide.id);
  assert.equal(by.Guide.parentId, null);
  assert.equal(by["The plan"].createdById, s.admin.id);
  const content = JSON.stringify(by["The plan"].contentJson);
  assert.ok(content.includes(`"pageId":"${by.Steps.id}"`));
  assert.ok(content.includes("tableRow"));
  assert.match(by["The plan"].plainText, /gone/);
  assert.equal(await prisma.pageTask.count({ where: { pageId: by["The plan"].id, text: "Ship it" } }), 1);
  assert.equal(await prisma.pageReference.count({ where: { pageId: by.Steps.id, targetPageId: by["The plan"].id } }), 1);
  const opened = await api(s.ada.id).page.get({ pageId: by["The plan"].id });
  assert.equal(opened.counts.backlinks, 1);

  // One event for the whole import, one notice to the importer.
  const events = await activities(s.ws, "IMPORT_COMPLETED");
  assert.equal(events.length, 1);
  assert.equal(events[0].summary.pages, 4);
  assert.equal((await activities(s.ws, "PAGE_CREATED")).length, 0);
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: s.ws.id, action: "IMPORT_STARTED" } }), 1);
  assert.ok(published().some((notice) => notice.k === "import.changed" && notice.x === job.id));
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.w === s.ws.id));

  // Where it came from, for anyone who can read the page (FR-54).
  const source = await api(s.ada.id).importer.source({ workspaceId: s.ws.id, pageId: by.Guide.id });
  assert.deepEqual({ kind: source.kind, by: source.by }, { kind: "MARKDOWN", by: "Amy Admin" });
  const plainPage = await api(s.ada.id).page.create({ workspaceId: s.ws.id, title: "By hand" });
  assert.equal(await api(s.ada.id).importer.source({ workspaceId: s.ws.id, pageId: plainPage.id }), null);
  await assert.rejects(api(s.outsider.id).importer.source({ workspaceId: s.ws.id, pageId: by.Guide.id }), { code: "NOT_FOUND" });
});

test("a Notion export becomes pages and a database whose rows keep their text (FR-52)", async () => {
  const s = await setup();
  const id = (digit) => digit.repeat(32);
  const files = {
    [`Home ${id("a")}.md`]: `# Home\n\n[Work](Home%20${id("a")}/Work%20${id("b")}.csv)\n\n![](pic.png)`,
    [`Home ${id("a")}/Work ${id("b")}_all.csv`]: "Name,Stage,Points,When\nShip it,Doing,3,2027-01-05\nTest it,Doing,1,2027-01-06\nRest,Later,,\nPlan,Later,2,\n",
    [`Home ${id("a")}/Work ${id("b")}/Ship it ${id("c")}.md`]: `# Ship it\n\nStage: Doing\nPoints: 3\n\nThe steps, from [home](../../Home%20${id("a")}.md)`,
  };
  const plan = planFiles("NOTION", "export.zip", parseFiles(upload(files, ["pic.png"]), "NOTION"));
  const done = await run(s.admin, s.ws, plan);
  assert.deepEqual(done.created, { pages: 1, databases: 1, rows: 4, tasks: 0 });
  const pages = await pagesOf(done.id);
  const home = pages.find((page) => page.title === "Home");
  const database = pages.find((page) => page.kind === "DATABASE");
  assert.equal(database.title, "Work");
  assert.equal(database.parentId, home.id);
  const properties = database.dbSchema.properties;
  assert.deepEqual(properties.map((property) => property.type), ["title", "select", "number", "date"]);
  const row = pages.find((page) => page.title === "Ship it");
  assert.equal(row.databaseId, database.id);
  const stage = properties[1];
  assert.equal(stage.options.find((option) => option.id === row.properties[stage.id].value).label, "Doing");
  assert.equal(row.properties[properties[2].id].value, 3);
  assert.equal(row.properties[properties[3].id].value, "2027-01-05");
  assert.match(row.plainText, /The steps/);
  assert.ok(JSON.stringify(row.contentJson).includes(home.id));
  assert.match(home.plainText, /Image not imported: pic\.png/);
  assert.equal(await prisma.databaseView.count({ where: { databaseId: database.id } }), 1);
  // The database reads through its own service.
  assert.ok(await api(s.ada.id).page.get({ pageId: row.id }));
});

test("a CSV becomes a database, and its rows go in order (FR-51)", async () => {
  const s = await setup();
  const table = parseCsv(`Name,Done\n${Array.from({ length: 120 }, (_, index) => `Row ${index + 1},${index % 2 ? "yes" : "no"}`).join("\n")}`);
  const plan = planDatabase("list.csv", table, chooseColumns(table), 0);
  assert.ok(plan.batches.length >= 3);
  const done = await run(s.admin, s.ws, plan);
  const database = await prisma.page.findFirst({ where: { importJobId: done.id, kind: "DATABASE" } });
  const rows = await prisma.page.findMany({ where: { databaseId: database.id }, select: { title: true, position: true } });
  rows.sort((a, b) => (a.position < b.position ? -1 : 1));
  assert.deepEqual(rows.map((row) => row.title), Array.from({ length: 120 }, (_, index) => `Row ${index + 1}`));
  assert.equal(new Set(rows.map((row) => row.position)).size, 120);
});

test("CSV rows become tasks matched to people, teams and decisions, without a notification each (FR-51, FR-54)", async () => {
  const s = await setup();
  const team = await prisma.team.create({ data: { workspaceId: s.ws.id, name: "Search", handle: "search", createdById: s.owner.id, createdByLabel: "Olu" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: s.ws.id, authorId: s.owner.id, title: "Which queue?", body: "?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: s.ws.id, sourceWorkspaceId: s.ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: s.owner.id, createdByLabel: "Olu", question: "Adopt a queue", outcome: "Yes.", rationale: "One.", idempotencyKey: `im-${suffix()}`,
    },
  });
  const table = parseCsv(`Title,Status,Assignee,Due date,Team,Decision\nShip,In progress,${s.ada.email},2027-02-01,@search,D-${decision.number}\nTest,odd,${s.guest.username},,nobody,99999\nRest,Done,@${s.owner.username},,,\n`);
  const plan = planTasks("tasks.csv", table, guessTaskMapping(table));
  const done = await run(s.admin, s.ws, plan);
  assert.equal(done.created.tasks, 3);
  const tasks = await prisma.task.findMany({ where: { importJobId: done.id }, orderBy: { number: "asc" } });
  assert.deepEqual(tasks.map((task) => [task.title, task.status, task.assigneeId]), [["Ship", "IN_PROGRESS", s.ada.id], ["Test", "TODO", null], ["Rest", "DONE", s.owner.id]]);
  assert.equal(tasks[0].teamId, team.id);
  assert.equal(tasks[0].decisionId, decision.id);
  assert.equal(tasks[0].dueOn.toISOString().slice(0, 10), "2027-02-01");
  assert.ok(tasks[2].completedAt);
  assert.ok(done.warnings.includes("1 assignee didn’t match a member here and was left empty."), "a guest is not a match");
  assert.ok(done.warnings.some((warning) => warning.startsWith("1 team ")) && done.warnings.some((warning) => warning.startsWith("1 decision ")));
  assert.equal((await activities(s.ws, "IMPORT_COMPLETED")).length, 1);
  assert.equal(jobs.filter((job) => JSON.stringify(job.payload).includes("TASK_ASSIGNED")).length, 0);
  const next = await api(s.ada.id).task.create({ workspaceId: s.ws.id, title: "After" });
  assert.equal(next.number, tasks[2].number + 1);
});

test("batches are checked: order, size, kind, keys and how much an import may hold (FR-49, FR-53)", async () => {
  const s = await setup();
  const page = (key, markdownText = "x") => ({ type: "page", sourceKey: key, title: key, markdown: markdownText, importedFrom: "n" });
  const job = await api(s.admin.id).importer.start({ workspaceId: s.ws.id, kind: "MARKDOWN", name: "n", expected: { pages: 3, databases: 0, rows: 0, tasks: 0 } });
  const add = (batch, items) => api(s.admin.id).importer.addBatch({ jobId: job.id, batch, items });
  await assert.rejects(add(2, [page("a")]), { code: "CONFLICT" });
  await assert.rejects(add(1, [{ type: "task", sourceKey: "t", title: "t" }]), { code: "BAD_REQUEST" });
  await assert.rejects(add(1, [page("a"), page("a")]), { code: "BAD_REQUEST" });
  await assert.rejects(add(1, [page("a", "x".repeat(500_000)), page("b", "x".repeat(500_000))]), { code: "BAD_REQUEST" });
  await assert.rejects(add(1, Array.from({ length: 51 }, (_, index) => page(`k${index}`))), { code: "BAD_REQUEST" });
  assert.equal(await prisma.page.count({ where: { importJobId: job.id } }), 0);
  await add(1, [page("a")]);
  await assert.rejects(api(s.admin.id).importer.finish({ jobId: job.id, warnings: [] }), { code: "CONFLICT" });
  await assert.rejects(start(s.owner, s.ws, { kind: "MARKDOWN", name: "n", expected: { pages: 2001, databases: 0, rows: 0, tasks: 0 } }));
  await assert.rejects(start(s.owner, s.ws, { kind: "NOTION", name: "n", expected: { pages: 0, databases: 1, rows: 6000, tasks: 0 } }), { code: "BAD_REQUEST" });

  // Two copies of one batch at once make one set of pages.
  await Promise.allSettled([add(2, [page("b"), page("c")]), add(2, [page("b"), page("c")])]);
  assert.equal(await prisma.page.count({ where: { importJobId: job.id } }), 3);
  assert.equal((await api(s.admin.id).importer.get({ jobId: job.id })).created.pages, 3);
});

test("pages past the tenth level and a parent that has gone still land somewhere sensible", async () => {
  const s = await setup();
  const deep = markdown({ [`${Array.from({ length: 13 }, (_, index) => `L${index + 1}`).join("/")}/End.md`]: "end" });
  const done = await run(s.admin, s.ws, deep);
  const pages = await pagesOf(done.id);
  const byId = new Map(pages.map((page) => [page.id, page]));
  const depth = (page) => (page.parentId ? 1 + depth(byId.get(page.parentId)) : 1);
  assert.equal(pages.length, 14);
  assert.equal(Math.max(...pages.map(depth)), 10);
  assert.ok(done.warnings.some((warning) => warning.includes("10 levels")));
});

test("resume goes on from the last batch; after 24 hours the sweep stops it and keeps what it made (FR-53)", async () => {
  const s = await setup();
  const plan = markdown(Object.fromEntries(Array.from({ length: 70 }, (_, index) => [`n${index}.md`, `[next](n${(index + 1) % 70}.md)`])));
  const job = await start(s.admin, s.ws, plan);
  await send(s.admin, job, plan, 1, 1);
  const [listed] = await api(s.admin.id).importer.list({ workspaceId: s.ws.id });
  assert.deepEqual([listed.status, listed.lastBatch, listed.created.pages], ["RUNNING", 1, 50]);
  await send(s.admin, job, plan, 2);
  assert.equal((await api(s.admin.id).importer.finish({ jobId: job.id, warnings: [] })).created.pages, 70);

  const late = await start(s.admin, s.ws, plan);
  await send(s.admin, late, plan, 1, 1);
  await age(late.id, 23 * HOUR);
  await sweepNow();
  assert.equal((await prisma.importJob.findUnique({ where: { id: late.id } })).status, "RUNNING");
  await age(late.id, 25 * HOUR);
  sent.length = 0;
  const { count } = await sweepNow();
  assert.ok(count >= 1);
  const stopped = await api(s.admin.id).importer.get({ jobId: late.id });
  assert.deepEqual([stopped.status, stopped.canUndo, stopped.created.pages], ["CANCELLED", true, 50]);
  assert.ok(published().some((notice) => notice.k === "import.changed" && notice.x === late.id));
  await assert.rejects(send(s.admin, late, plan, 2), { code: "CONFLICT" });
  assert.equal((await api(s.admin.id).importer.undo({ jobId: late.id })).status, "UNDONE");
});

test("undo trashes pages and databases together and deletes only untouched tasks, for 7 days (FR-55)", async () => {
  const s = await setup();
  const done = await run(s.admin, s.ws, markdown({ "Guide/A.md": "a", "Guide/B.md": "b", "Top.md": "t" }));
  const guide = await prisma.page.findFirst({ where: { importJobId: done.id, title: "Guide" } });
  const added = await api(s.ada.id).page.create({ workspaceId: s.ws.id, parentId: guide.id, title: "Added later" });
  const undone = await api(s.admin.id).importer.undo({ jobId: done.id });
  assert.deepEqual([undone.status, undone.canUndo], ["UNDONE", false]);
  assert.equal((await api(s.admin.id).importer.undo({ jobId: done.id })).status, "UNDONE");
  assert.equal(await prisma.page.count({ where: { importJobId: done.id, archivedAt: null } }), 0);
  const child = await prisma.page.findUnique({ where: { id: added.id } });
  assert.equal(child.archiveRootId, guide.id, "what was added under it goes with it");
  await api(s.admin.id).page.restore({ pageId: guide.id });
  assert.equal(await prisma.page.count({ where: { id: { in: [guide.id, added.id] }, archivedAt: null } }), 2);
  assert.equal((await activities(s.ws, "IMPORT_UNDONE")).length, 1);
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: s.ws.id, action: "IMPORT_UNDONE" } }), 1);

  const table = parseCsv("Title\nOne\nTwo\nThree");
  const tasks = await run(s.admin, s.ws, planTasks("t.csv", table, guessTaskMapping(table)));
  const [one, two] = await prisma.task.findMany({ where: { importJobId: tasks.id }, orderBy: { number: "asc" } });
  await api(s.ada.id).task.update({ workspaceId: s.ws.id, taskId: one.id, status: "DONE" });
  await api(s.ada.id).taskComment.create({ workspaceId: s.ws.id, taskId: two.id, body: "Keep this" });
  const after7 = await api(s.owner.id).importer.undo({ jobId: tasks.id });
  assert.deepEqual((await prisma.task.findMany({ where: { importJobId: tasks.id }, orderBy: { number: "asc" } })).map((task) => task.title), ["One", "Two"]);
  assert.equal(after7.warnings.filter((warning) => warning.startsWith("Kept ")).length, 2);

  const old = await run(s.admin, s.ws, markdown({ "x.md": "x" }));
  await prisma.importJob.update({ where: { id: old.id }, data: { completedAt: new Date(Date.now() - 8 * 24 * HOUR) } });
  assert.equal((await api(s.admin.id).importer.get({ jobId: old.id })).canUndo, false);
  await assert.rejects(api(s.admin.id).importer.undo({ jobId: old.id }), { code: "CONFLICT" });
});

test("cancelling keeps what was made; only the importer, an owner or an admin may (FR-53)", async () => {
  const s = await setup();
  const plan = markdown({ "a.md": "a" });
  const job = await start(s.admin, s.ws, plan);
  await send(s.admin, job, plan);
  await assert.rejects(api(s.admin.id).importer.undo({ jobId: job.id }), { code: "CONFLICT" });
  const stopped = await api(s.owner.id).importer.cancel({ jobId: job.id });
  assert.deepEqual([stopped.status, stopped.canUndo], ["CANCELLED", true]);
  assert.equal(await prisma.page.count({ where: { importJobId: job.id, archivedAt: null } }), 1);
  await assert.rejects(api(s.admin.id).importer.finish({ jobId: job.id, warnings: [] }), { code: "CONFLICT" });
});

test("an import into a private page stays private: not listed, not in the feed, not in workspace notices (H4 NFR-2)", async () => {
  const s = await setup();
  const mine = await api(s.admin.id).page.create({ workspaceId: s.ws.id, private: true, title: "My notes" });
  const theirs = await api(s.owner.id).page.create({ workspaceId: s.ws.id, private: true, title: "Owner notes" });
  const plan = markdown({ "secret-plan.md": "# Secret plan" });
  await assert.rejects(start(s.admin, s.ws, plan, { parentPageId: theirs.id }), { code: "NOT_FOUND" });
  sent.length = 0;
  const done = await run(s.admin, s.ws, { ...plan, name: "secret-plan.md" }, { parentPageId: mine.id });
  const [page] = await pagesOf(done.id);
  assert.deepEqual([page.access, page.parentId], ["PRIVATE", mine.id]);
  assert.deepEqual(await api(s.owner.id).importer.list({ workspaceId: s.ws.id }), []);
  await assert.rejects(api(s.owner.id).importer.get({ jobId: done.id }), { code: "NOT_FOUND" });
  assert.equal((await api(s.admin.id).importer.list({ workspaceId: s.ws.id })).length, 1);
  assert.equal((await activities(s.ws, "IMPORT_COMPLETED")).length, 0);
  const shared = published().filter((notice) => notice.channel === `ws:${s.ws.id}`);
  assert.deepEqual(shared.filter((notice) => notice.k === "import.changed" || notice.k === "page.changed"), []);
  assert.ok(published().some((notice) => notice.k === "import.changed" && notice.channel === `user:${s.admin.id}`));
  const audit = await prisma.auditEvent.findMany({ where: { workspaceId: s.ws.id, action: "IMPORT_STARTED" } });
  assert.ok(audit.length === 1 && !JSON.stringify(audit).includes("secret-plan"));
});
