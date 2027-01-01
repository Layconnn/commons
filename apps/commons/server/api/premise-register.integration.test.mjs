import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// The public side of the register against a real database (Public Premises FR-2
// to FR-5, FR-7, FR-9): only published premises can be read, in any way, and
// nothing says who confirmed one or what rests on it.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const { findPremise, premisesLive, publishedPremises, searchFacts } = jiti("../premises/public.ts");
const { fromFile } = jiti("../premises/content.ts");
const { premiseFiles } = jiti("../../premises/index.ts");

// Every check, as [route, whose], and the real limits per pair.
const limited = [];
let counts = new Map();
setRateLimitStore({ limit: async (options, identifier) => {
  limited.push([options.routeKey, identifier]);
  const key = `${options.routeKey}:${identifier}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
  return { success: counts.get(key) <= options.limit };
} });

const suffix = () => randomUUID().replaceAll("-", "");
const userIds = [];
const premiseIds = [];
// Numbers no premise file uses, different in each run.
let number = 100_000 + Math.floor(Math.random() * 300_000);
// A word no other row in the database has.
const mark = `zq${suffix().slice(0, 12)}`;

const api = (userId, ip = "203.0.113.9") => appRouter.createCaller({
  user: userId ? { id: userId } : null, requestId: `reg-${suffix()}`, headers: new Headers(),
  requestMethod: "POST", ip, responseHeaders: new Headers(),
});
const visitor = api(null);
async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `rg_${unique.slice(0, 20)}`, name } });
  userIds.push(created.id);
  return created;
}
const workspaceOf = (owner, name) => prisma.workspace.create({ data: { name, slug: `rg-${suffix().slice(0, 20)}`, ownerId: owner.id, members: { create: { userId: owner.id, role: "OWNER" } } } });
const decisionOf = (workspace, creator, data = {}) => prisma.decision.create({ data: { workspaceId: workspace.id, sourceDiscussionTitle: "Runtime", createdById: creator.id, createdByLabel: creator.name, ownerId: creator.id, question: "Which runtime?", status: "DECIDED", idempotencyKey: suffix(), ...data } });

// A real file's text, under a number of its own.
const text = fromFile(premiseFiles.find((file) => file.number === 31));
async function premise(data = {}) {
  const created = await prisma.premise.create({ data: { ...text, checkTarget: undefined, statement: `Redis is BSD licensed ${mark}`, number: number++, status: "PUBLISHED", publishedAt: new Date("2027-01-02T10:00:00Z"), ...data } });
  premiseIds.push(created.id);
  return created;
}
const draft = (data = {}) => premise({ status: "DRAFT", publishedAt: null, ...data });
const answerOf = (promise) => promise.then(() => "OK", (error) => `${error.code}: ${error.message}`);

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.premise.deleteMany({ where: { id: { in: premiseIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("with drafts only, the register is empty and not live", async () => {
  const before = await prisma.premise.count({ where: { status: "PUBLISHED" } });
  assert.equal(before, 0, "this suite starts before anything is published");
  await draft();
  assert.equal(await premisesLive(), false);
  assert.deepEqual(await visitor.premise.search({}), { items: [], total: 0, nextCursor: null });
});

test("a draft cannot be told from a number nobody has used (FR-4)", async () => {
  const secret = await draft({ statement: `An unpublished fact ${mark}` });
  const shown = await premise();
  const unused = number + 500_000;
  assert.equal(await findPremise(secret.number), null);
  assert.equal(await findPremise(unused), null);
  const answers = await Promise.all([secret.number, unused].map((n) => answerOf(visitor.premise.byNumber({ number: n }))));
  assert.deepEqual(answers, ["NOT_FOUND: There is no premise with this number.", "NOT_FOUND: There is no premise with this number."]);
  // Signed in, it is the same.
  assert.equal(await answerOf(api((await user("Maya")).id).premise.byNumber({ number: secret.number })), answers[0]);

  // Not by its words, its number or the filters, and not in the count.
  for (const query of ["unpublished", `unpublished ${mark}`, String(secret.number), `P-${secret.number}`]) {
    for (const search of [visitor.premise.search, (input) => searchFacts({ take: 30, ...input })]) assert.deepEqual(await search({ query }), { items: [], total: 0, nextCursor: null }, query);
  }
  for (const answer of [undefined, "HOLDS", "NO_LONGER"]) {
    assert.ok(!JSON.stringify(await visitor.premise.search({ answer, take: 100 })).includes("unpublished"), String(answer));
  }
  const all = await visitor.premise.search({ take: 100 });
  assert.equal(all.total, await prisma.premise.count({ where: { status: "PUBLISHED" } }));
  // What the sitemap, the pages and their structured data are made from.
  const listed = (await publishedPremises()).map((row) => row.number);
  assert.ok(listed.includes(shown.number) && !listed.includes(secret.number));
  assert.equal(await premisesLive(), true);
});

const ROW_KEYS = ["answer", "changedOn", "kind", "number", "seenOn", "statement"];
const FACT_KEYS = [...ROW_KEYS, "confirmedOn", "sourceName", "sourceUrl"].sort();
const DETAIL_KEYS = [...FACT_KEYS, "checkKind", "findingSince", "history", "holdsWhen", "ifYouReliedOnIt", "instead", "lastCheckedAt", "until", "why"].sort();

test("nothing says who confirmed it, what a check found, or what rests on it (FR-9)", async () => {
  const curator = await user(`Cleo Curator ${mark}`);
  const owner = await user("Maya Okafor");
  const workspace = await workspaceOf(owner, `Secret Workspace ${mark}`);
  const row = await premise({ baseline: { sha: "baseline-secret" } });
  const unused = await visitor.premise.byNumber({ number: row.number });
  const decision = await decisionOf(workspace, owner, { question: `Secret question ${mark}` });
  const at = { workspaceId: workspace.id, decisionId: decision.id };
  await prisma.decisionAssumption.create({ data: { ...at, position: 0, text: `Secret reason ${mark}`, premiseId: row.id, state: "FAILED" } });
  await prisma.decisionPremiseNotice.create({ data: { ...at, premiseId: row.id, field: "outcome", matched: `secret words ${mark}`, answer: "RELIED", note: `secret note ${mark}`, answeredAt: new Date() } });
  // The same answer, byte for byte, with a decision resting on it and without.
  assert.deepEqual(await visitor.premise.byNumber({ number: row.number }), unused);

  await prisma.premiseFinding.create({ data: { premiseId: row.id, before: { sha: "before-secret" }, observed: { sha: "observed-secret" } } });
  await prisma.premiseChange.create({ data: { premiseId: row.id, fromAnswer: "HOLDS", toAnswer: "NO_LONGER", changedOn: new Date("2026-05-01"), summary: "It changed.", sourceUrl: "https://redis.io/", confirmedById: curator.id, confirmedAt: new Date("2027-01-03T10:00:00Z"), fanOutAt: new Date("2027-01-03T10:10:00Z") } });
  await prisma.premiseEvent.create({ data: { premiseId: row.id, kind: "CONFIRMED", actorId: curator.id, actorLabel: curator.name, detail: { summary: "event-secret" } } });

  const detail = await visitor.premise.byNumber({ number: row.number });
  const found = (await visitor.premise.search({ query: String(row.number) })).items;
  assert.deepEqual(Object.keys(detail).sort(), DETAIL_KEYS);
  assert.deepEqual(Object.keys(found[0]).sort(), ROW_KEYS);
  const fact = (await searchFacts({ query: String(row.number), take: 30 })).items[0];
  assert.deepEqual(Object.keys(fact).sort(), FACT_KEYS);
  for (const entry of detail.history) assert.deepEqual(Object.keys(entry).sort(), ["answer", "corrected", "on", "sourceUrl", "text"]);
  const sent = JSON.stringify([detail, found, fact]);
  for (const hidden of [curator.id, "Cleo", owner.id, workspace.id, decision.id, row.id, "ecret", "contentHash", "evidence", "match"]) assert.ok(!sent.includes(hidden), hidden);
  assert.ok(detail.findingSince instanceof Date);
});

test("answer, dates and history: what the file says, then every change, corrected ones included (FR-3, FR-25)", async () => {
  const row = await premise({ changedOn: new Date("2026-05-01") });
  const change = (data) => prisma.premiseChange.create({ data: { premiseId: row.id, fromAnswer: "NO_LONGER", toAnswer: "HOLDS", changedOn: new Date("2026-04-01"), summary: "The BSD license is back.", sourceUrl: "https://redis.io/back", confirmedAt: new Date("2027-01-03T10:00:00Z"), fanOutAt: new Date("2027-01-03T10:10:00Z"), ...data } });
  const read = () => visitor.premise.byNumber({ number: row.number });
  assert.equal((await read()).confirmedOn.toISOString(), "2027-01-02T10:00:00.000Z");
  const made = await change({});
  const shown = await read();
  assert.equal(shown.confirmedOn.toISOString(), "2027-01-03T10:00:00.000Z");
  assert.deepEqual(shown.history.map((entry) => entry.on), ["2024-03-20", "2025-05-01", "2026-04-01"]);
  assert.deepEqual(shown.history.at(-1), { on: "2026-04-01", text: "The BSD license is back.", sourceUrl: "https://redis.io/back", answer: "HOLDS", corrected: null });
  await prisma.premiseChange.update({ where: { id: made.id }, data: { correctedAt: new Date("2027-01-04T10:00:00Z"), correction: "It was another license." } });
  const corrected = await read();
  assert.deepEqual(corrected.history.at(-1).corrected, { on: new Date("2027-01-04T10:00:00Z"), reason: "It was another license." });
  assert.equal(corrected.confirmedOn.toISOString(), "2027-01-04T10:00:00.000Z");
  assert.deepEqual([corrected.changedOn.toISOString().slice(0, 10), corrected.seenOn], ["2026-05-01", null]);

  // No source gives the day: the day we saw it.
  const seen = await premise({ changedOn: null, content: { ...text.content, knownBy: "2027-01-01" } });
  const { changedOn, seenOn } = await visitor.premise.byNumber({ number: seen.number });
  assert.deepEqual([changedOn, seenOn], [null, "2027-01-01"]);
});

test("search: every word, in the statement, the number or a name it is known by; filters and pages (FR-2)", async () => {
  const word = `qz${suffix().slice(0, 10)}`;
  const rows = [
    await premise({ statement: `Alpha ${word} is maintained` }),
    await premise({ statement: `Beta ${word} is maintained`, answer: "HOLDS", checkKind: "END_DATE", checkTarget: { endsOn: "2028-04-30" } }),
    await premise({ statement: `Gamma ${word} is maintained`, content: { ...text.content, match: { names: ["nickname-gamma"] } } }),
  ];
  // What the page shows. The procedure is tested with its own row (A13b).
  const numbers = async (input) => (await searchFacts({ take: 30, ...input })).items.map((row) => row.number);
  assert.deepEqual(await numbers({ query: word }), rows.map((row) => row.number));
  assert.deepEqual(await numbers({ query: ` ALPHA   ${word} ` }), [rows[0].number]);
  assert.deepEqual(await numbers({ query: `nickname-GAMMA ${word}` }), [rows[2].number]);
  assert.deepEqual(await numbers({ query: `p-${rows[1].number}` }), [rows[1].number]);
  assert.deepEqual(await numbers({ query: word, answer: "HOLDS" }), [rows[1].number]);
  // Text is text: nothing in it is a pattern.
  for (const query of ["%", "_", ".*", "(", "'; DROP TABLE"]) assert.deepEqual(await numbers({ query: `${query}${word}` }), [], query);

  const first = await searchFacts({ query: word, take: 2 });
  assert.deepEqual([first.items.length, first.total, first.nextCursor], [2, 3, rows[1].number]);
  const second = await searchFacts({ query: word, take: 2, cursor: first.nextCursor });
  assert.deepEqual([second.items.map((row) => row.number), second.total, second.nextCursor], [[rows[2].number], 3, null]);
  assert.equal((await visitor.premise.byNumber({ number: rows[1].number })).until, "2028-04-30");
});

test("one unreadable text does not take the register down", async () => {
  const broken = await premise({ content: {} });
  const good = await premise();
  const listed = (await publishedPremises()).map((row) => row.number);
  assert.ok(listed.includes(good.number) && !listed.includes(broken.number));
  assert.equal(await findPremise(broken.number), null);
});

test("without an account, reads are limited by address", async () => {
  limited.length = 0;
  counts = new Map();
  await visitor.premise.search({});
  await answerOf(visitor.premise.byNumber({ number: 1 }));
  assert.deepEqual(limited, [["premise.search", "key:203.0.113.9"], ["premise.byNumber", "key:203.0.113.9"]]);

  // The 61st read in a minute is refused, for that address only.
  for (const read of [(caller) => caller.premise.search({}), (caller) => caller.premise.byNumber({ number: 1 })]) {
    for (let count = 2; count <= 60; count += 1) assert.doesNotMatch(await answerOf(read(visitor)), /^TOO_MANY_REQUESTS/);
    assert.match(await answerOf(read(visitor)), /^TOO_MANY_REQUESTS/);
    assert.doesNotMatch(await answerOf(read(api(null, "203.0.113.10"))), /^TOO_MANY_REQUESTS/);
  }
  counts = new Map();
});

test("Use in a decision lists my open decisions, in workspaces where I can edit (FR-7)", async () => {
  const [maya, ada] = [await user("Maya Okafor"), await user("Ada")];
  const [acme, other] = [await workspaceOf(maya, "Acme"), await workspaceOf(ada, "Other")];
  await prisma.workspaceMember.create({ data: { workspaceId: acme.id, userId: ada.id, role: "MEMBER" } });
  const mine = await decisionOf(acme, maya, { question: "Where do sessions live?" });
  const proposed = await decisionOf(acme, maya, { question: "Which queue?", status: "PROPOSED", ownerId: null });
  const owned = await decisionOf(acme, ada, { question: "Ada wrote it, Maya owns it", ownerId: maya.id });
  await decisionOf(acme, ada, { question: "Ada's own" });
  await decisionOf(acme, maya, { question: "Replaced", status: "SUPERSEDED" });
  await decisionOf(acme, maya, { question: "Deleted", deletedAt: new Date() });
  // Maya left this workspace, and is a guest in the next: neither can be edited.
  await decisionOf(other, maya, { question: "From before I left" });
  const guesting = await workspaceOf(ada, "Guesting");
  await prisma.workspaceMember.create({ data: { workspaceId: guesting.id, userId: maya.id, role: "GUEST" } });
  await decisionOf(guesting, maya, { question: "As a guest" });

  const me = api(maya.id).premise;
  const page = await me.useTargets({});
  assert.deepEqual(page.items.map((item) => item.decisionId).sort(), [mine.id, proposed.id, owned.id].sort());
  assert.deepEqual(page.items.find((item) => item.decisionId === mine.id), { workspaceId: acme.id, workspaceName: "Acme", decisionId: mine.id, question: "Where do sessions live?", status: "DECIDED" });
  assert.deepEqual((await me.useTargets({ query: "SESSIONS" })).items.map((item) => item.decisionId), [mine.id]);
  const first = await me.useTargets({ take: 2 });
  const second = await me.useTargets({ take: 2, cursor: first.nextCursor });
  assert.deepEqual([...first.items, ...second.items], page.items);
  assert.equal(second.nextCursor, null);
  await assert.rejects(visitor.premise.useTargets({}), { code: "UNAUTHORIZED" });
});
