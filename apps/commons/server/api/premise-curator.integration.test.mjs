import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test, { after } from "node:test";

import createJiti from "jiti";

// Public Premises, row A6, against a real database: what the curator's actions
// do and refuse (FR-17 to FR-28, FR-72). Who reaches the procedures at all is
// in premises.integration.test.mjs.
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
const { env } = jiti("../env.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const { premiseCuratorService: service } = jiti("../premises/curator.service.ts");
const { fromFile } = jiti("../premises/content.ts");
const { CHECKS_LIVE } = jiti("../../lib/premises/release.ts");
const { premiseFileSchema } = jiti("../../lib/premises/schema.ts");
const { UNDO_REASON } = jiti("../../../../packages/validators/src/premise.ts");

setRateLimitStore({ limit: async () => ({ success: true }) });
const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined, publishDoc: async () => undefined });

const folder = new URL("../../premises/", import.meta.url);
const files = readdirSync(folder).filter((name) => /^P-\d+\.json$/.test(name)).map((name) => JSON.parse(readFileSync(new URL(name, folder), "utf8")));
const suffix = () => randomUUID().replaceAll("-", "");
const userIds = [];
const numbers = new Set(files.map((file) => file.number));
let number = 700_000 + Math.floor(Math.random() * 200_000);

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `cur-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}
async function user(name, data = {}) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `cu_${unique.slice(0, 20)}`, name, ...data } });
  userIds.push(created.id);
  return created;
}
const twoStep = { totpSecret: "sealed", totpEnabledAt: new Date("2027-01-01T00:00:00Z") };
let cleo;
async function curator() {
  cleo ??= await user("Cleo Curator", twoStep);
  env.PREMISE_CURATORS = cleo.id;
  return { id: cleo.id, premiseCurator: api(cleo.id).premiseCurator };
}

// A file with a number of its own, made from P-0031 (no longer true) or P-0052 (still true).
function file(data = {}, from = 31) {
  const next = number++;
  numbers.add(next);
  return { ...structuredClone(files.find((item) => item.number === from)), number: next, ...data };
}
const filesOf = (...items) => new Map(items.map((item) => [item.number, fromFile(premiseFileSchema.parse(item))]));
const premise = (at) => prisma.premise.findUniqueOrThrow({ where: { number: at } });
const events = async (at) => prisma.premiseEvent.findMany({ where: { premise: { number: at } }, orderBy: { createdAt: "asc" } });
const kinds = async (at) => (await events(at)).map((event) => event.kind);

// A published premise that holds, as the second release will have them.
async function holding(data = {}) {
  const source = file({}, 52);
  const { content, checkTarget, ...columns } = fromFile(premiseFileSchema.parse(source));
  return prisma.premise.create({ data: { ...columns, content, checkTarget, baseline: { endsOn: "2028-04-30" }, status: "PUBLISHED", publishedAt: new Date(), ...data } });
}
async function decisionsOn(premiseId, statuses, workspaces = 1) {
  const owner = await user("Maya Okafor");
  for (let index = 0; index < workspaces; index += 1) {
    const workspace = await prisma.workspace.create({ data: { name: "Acme", slug: `cu-${suffix().slice(0, 20)}`, ownerId: owner.id, members: { create: { userId: owner.id, role: "OWNER" } } } });
    for (const [status, state, data] of statuses) {
      const decision = await prisma.decision.create({ data: { workspaceId: workspace.id, sourceDiscussionTitle: "Runtime", createdById: owner.id, createdByLabel: "Maya Okafor", question: "Which runtime?", status, idempotencyKey: suffix(), ...data } });
      await prisma.decisionAssumption.create({ data: { workspaceId: workspace.id, decisionId: decision.id, position: 0, text: "A secret reason", state, premiseId } });
    }
  }
}

const cleanup = async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.premise.deleteMany({ where: { number: { in: [...numbers] } } });
};
after(async () => {
  env.PREMISE_CURATORS = undefined;
  await cleanup();
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  setLiveDriverForTests(undefined);
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("importing brings every file in as a draft and publishes nothing (FR-27)", async () => {
  await cleanup();
  const { id, premiseCurator } = await curator();
  const first = await premiseCurator.importDrafts();
  assert.deepEqual(first, { added: files.length, updated: 0, skipped: [] });
  const rows = await prisma.premise.findMany({ where: { number: { in: files.map((item) => item.number) } } });
  assert.equal(rows.length, files.length);
  for (const row of rows) assert.deepEqual([row.status, row.publishedAt], ["DRAFT", null], String(row.number));
  const [event] = await events(31);
  assert.deepEqual([event.kind, event.actorId, event.actorLabel], ["IMPORTED", id, "Cleo Curator"]);

  // Again, and twice at once: nothing new, and no second event.
  const again = await Promise.all([premiseCurator.importDrafts(), premiseCurator.importDrafts()]);
  for (const result of again) assert.deepEqual(result, { added: 0, updated: 0, skipped: [] });
  assert.deepEqual(await kinds(31), ["IMPORTED"]);

  const drafts = await premiseCurator.drafts();
  const draft = drafts.find((item) => item.number === 31);
  const source = files.find((item) => item.number === 31);
  assert.equal(draft.statement, source.statement);
  assert.deepEqual(draft.evidence, source.evidence.map(({ quote, url }) => ({ quote, url })));
  assert.deepEqual([draft.why, draft.notice, draft.holdsWhen, draft.ifYouReliedOnIt, draft.published, draft.blocked], [source.why, source.notice, source.holdsWhen, source.ifYouReliedOnIt, false, null]);
});

test("while the daily checks are off, no premise that is still true can be published, by any way in", async () => {
  assert.equal(CHECKS_LIVE, false, "A5 turns this on, and then this test must change with it");
  const { premiseCurator } = await curator();
  await premiseCurator.importDrafts();
  const holds = (await premiseCurator.drafts()).filter((draft) => draft.answer === "HOLDS");
  assert.ok(holds.length >= 3);
  for (const draft of holds) {
    assert.match(draft.blocked, /nobody is watching it yet/);
    await assert.rejects(premiseCurator.publish({ number: draft.number, contentHash: draft.contentHash }), { code: "PRECONDITION_FAILED", message: /nobody is watching/ });
    assert.equal((await premise(draft.number)).status, "DRAFT");
    assert.deepEqual(await kinds(draft.number), ["IMPORTED"]);
  }

  // Publishing one that is no longer true and turning it back is the same thing.
  const draft = (await premiseCurator.drafts()).find((item) => item.number === 31);
  await premiseCurator.publish({ number: 31, contentHash: draft.contentHash });
  await assert.rejects(premiseCurator.changeByHand({ number: 31, answer: "HOLDS", changedOn: "2026-12-01", summary: "It is true again.", sourceUrl: "https://redis.io/" }), { code: "PRECONDITION_FAILED" });
  assert.equal((await premise(31)).answer, "NO_LONGER");

  // And so is a new text for one that holds, had one become public.
  const public_ = await holding();
  const again = { ...file({}, 52), number: public_.number, statement: public_.statement, why: "Another reason." };
  const list = filesOf(again);
  await assert.rejects(service.publish(cleo.id, { number: public_.number, contentHash: list.get(public_.number).contentHash }, list), { code: "PRECONDITION_FAILED" });
  assert.equal((await premise(public_.number)).content.why, public_.content.why);
  await prisma.premise.delete({ where: { id: public_.id } });
  assert.equal(await prisma.premise.count({ where: { number: { in: [...numbers] }, status: "PUBLISHED", answer: "HOLDS" } }), 0);
});

test("publishing: one at a time, only the text that was read, and once (FR-27, FR-28)", async () => {
  const { id, premiseCurator } = await curator();
  const draft = file();
  await service.importDrafts(id, [draft]);
  const read = (await premiseCurator.drafts()).find((item) => item.number === draft.number);

  // The file changed after the curator opened it.
  const edited = { ...draft, why: "Another reason entirely." };
  assert.deepEqual(await service.importDrafts(id, [edited]), { added: 0, updated: 1, skipped: [] });
  await assert.rejects(premiseCurator.publish({ number: draft.number, contentHash: read.contentHash }), { code: "CONFLICT", message: /changed after you opened it/ });
  assert.equal((await premise(draft.number)).status, "DRAFT");
  const edit = (await events(draft.number)).at(-1);
  assert.deepEqual([edit.kind, edit.detail.before.content.why, edit.detail.after.content.why], ["EDITED", draft.why, edited.why]);

  await assert.rejects(premiseCurator.publish([{ number: draft.number, contentHash: read.contentHash }]), { code: "BAD_REQUEST" });
  const now = (await premiseCurator.drafts()).find((item) => item.number === draft.number);
  sent.length = 0;
  const presses = await Promise.allSettled([1, 2, 3].map(() => premiseCurator.publish({ number: draft.number, contentHash: now.contentHash })));
  assert.equal(presses.filter((press) => press.status === "fulfilled").length, 1);
  for (const press of presses) if (press.status === "rejected") assert.match(press.reason.message, /already published/);
  const row = await premise(draft.number);
  assert.equal(row.status, "PUBLISHED");
  assert.ok(row.publishedAt);
  const published = (await events(draft.number)).filter((event) => event.kind === "PUBLISHED");
  assert.equal(published.length, 1);
  assert.deepEqual([published[0].actorId, published[0].detail.before.status, published[0].detail.after.contentHash], [id, "DRAFT", now.contentHash]);
  // Other open tabs hear of it, and nobody else.
  assert.deepEqual([...new Set(sent.map((batch) => batch.channel))], [`user:${id}`]);
  assert.ok(sent.flatMap((batch) => batch.notices).every((notice) => notice.k === "premise.curator"));
  await assert.rejects(premiseCurator.publish({ number: 999_999, contentHash: "x" }), { code: "NOT_FOUND" });
});

test("a new text for a published premise waits for the curator, and never moves the answer", async () => {
  const { id, premiseCurator } = await curator();
  const first = file();
  await service.importDrafts(id, [first]);
  await premiseCurator.publish({ number: first.number, contentHash: (await premise(first.number)).contentHash });
  const before = await premise(first.number);

  const second = { ...first, why: "Said better." };
  assert.deepEqual(await service.importDrafts(id, [second]), { added: 0, updated: 0, skipped: [] });
  assert.deepEqual(await premise(first.number), before, "importing changes nothing that is public");

  const list = filesOf(second);
  const waiting = (await service.drafts(list)).find((item) => item.number === first.number);
  assert.deepEqual([waiting.published, waiting.changed, waiting.why], [true, ["why it matters"], "Said better."]);
  await assert.rejects(service.publish(id, { number: first.number, contentHash: before.contentHash }, list), { code: "CONFLICT" });
  await service.publish(id, { number: first.number, contentHash: waiting.contentHash }, list);
  const after = await premise(first.number);
  assert.deepEqual([after.content.why, after.answer, after.status, after.changedOn], ["Said better.", before.answer, "PUBLISHED", before.changedOn]);
  assert.equal((await service.drafts(list)).some((item) => item.number === first.number), false);
  assert.deepEqual(await kinds(first.number), ["IMPORTED", "PUBLISHED", "EDITED"]);

  // Another answer in the file changes nothing, and another statement is left out.
  const flipped = { ...file({}, 52), number: first.number, statement: first.statement };
  await service.importDrafts(id, [flipped]);
  assert.equal((await premise(first.number)).answer, "NO_LONGER");
  assert.deepEqual(await service.importDrafts(id, [{ ...second, statement: "Redis is free" }]), { added: 0, updated: 0, skipped: [first.number] });
  assert.equal((await premise(first.number)).statement, first.statement);
});

test("sending back keeps the draft private and shows the note until the text changes", async () => {
  const { id, premiseCurator } = await curator();
  const draft = file();
  await service.importDrafts(id, [draft]);
  await premiseCurator.sendBack({ number: draft.number, note: "The quote is not on that page." });
  const get = async () => (await premiseCurator.drafts()).find((item) => item.number === draft.number);
  assert.equal((await get()).sentBack.note, "The quote is not on that page.");
  assert.equal((await premise(draft.number)).status, "DRAFT");
  await service.importDrafts(id, [{ ...draft, why: "Corrected." }]);
  assert.equal((await get()).sentBack, null);
});

const change = (row, extra = {}) => ({ number: row.number, answer: "NO_LONGER", changedOn: "2026-12-30", summary: "It ended early.", sourceUrl: "https://nodejs.org/en/about", ...extra });

test("changing by hand holds for 10 minutes, and Undo puts everything back (FR-23, FR-26, FR-28)", async () => {
  const { id, premiseCurator } = await curator();
  const row = await holding({ changedOn: new Date("2025-10-28") });
  const presses = await Promise.allSettled([1, 2].map(() => premiseCurator.changeByHand(change(row))));
  const done = presses.find((press) => press.status === "fulfilled").value;
  assert.match(presses.find((press) => press.status === "rejected").reason.message, /already says/);
  const saved = await prisma.premiseChange.findUniqueOrThrow({ where: { id: done.changeId } });
  assert.equal(saved.fanOutAt.getTime() - saved.confirmedAt.getTime(), 600_000);
  assert.deepEqual([done.undoable, saved.confirmedById, saved.findingId], [true, id, null]);
  const moved = await premise(row.number);
  assert.deepEqual([moved.answer, moved.changedOn.toISOString().slice(0, 10)], ["NO_LONGER", "2026-12-30"]);

  const undo = await premiseCurator.correct({ changeId: done.changeId, reason: UNDO_REASON });
  assert.deepEqual(undo, { number: row.number, answer: "HOLDS" });
  const back = await premise(row.number);
  assert.deepEqual([back.answer, back.changedOn, back.baseline], ["HOLDS", row.changedOn, row.baseline]);
  const undone = await prisma.premiseChange.findUniqueOrThrow({ where: { id: done.changeId } });
  // Nothing is left for the sweep to do.
  assert.ok(undone.correctedAt && undone.fanOutDoneAt && undone.correctionDoneAt);
  const [confirmed, corrected] = await events(row.number);
  assert.deepEqual([confirmed.kind, confirmed.detail.byHand, confirmed.detail.before.answer, confirmed.detail.after.answer], ["CONFIRMED", true, "HOLDS", "NO_LONGER"]);
  assert.deepEqual([corrected.kind, corrected.detail.undone, corrected.detail.after.answer, corrected.actorId], ["CORRECTED", true, "HOLDS", id]);
  await assert.rejects(premiseCurator.correct({ changeId: done.changeId, reason: UNDO_REASON }), { code: "CONFLICT", message: /already corrected/ });
});

test("after the hold, Undo is refused and a correction needs its reason; only the latest change can be corrected (FR-25)", async () => {
  const { id, premiseCurator } = await curator();
  const row = await holding();
  const early = new Date(Date.now() - 3_600_000);
  const first = await service.changeByHand(id, change(row), early);
  await assert.rejects(premiseCurator.correct({ changeId: first.changeId, reason: UNDO_REASON }), { code: "CONFLICT", message: /10 minutes have passed/ });
  await assert.rejects(premiseCurator.correct({ changeId: first.changeId, reason: "Too short" }), { code: "BAD_REQUEST" });
  const listed = async () => (await premiseCurator.published()).find((item) => item.number === row.number);
  assert.deepEqual([(await listed()).lastChange.changeId, (await listed()).lastChange.undoable], [first.changeId, false]);

  // A later change, as the second release allows, written directly.
  const later = await prisma.premiseChange.create({ data: { premiseId: row.id, fromAnswer: "NO_LONGER", toAnswer: "HOLDS", changedOn: new Date("2026-12-31"), summary: "Back.", sourceUrl: "https://nodejs.org/", fanOutAt: new Date(Date.now() + 600_000) } });
  await assert.rejects(premiseCurator.correct({ changeId: first.changeId, reason: "The page was about another version." }), { code: "CONFLICT", message: /Only the latest/ });
  await prisma.premiseChange.delete({ where: { id: later.id } });

  await premiseCurator.correct({ changeId: first.changeId, reason: "The page was about another version." });
  const kept = await prisma.premiseChange.findUniqueOrThrow({ where: { id: first.changeId } });
  assert.deepEqual([kept.correction, kept.correctedById, kept.fanOutDoneAt, kept.correctionDoneAt], ["The page was about another version.", id, null, null]);
  assert.equal((await premise(row.number)).answer, "HOLDS");
  assert.equal((await listed()).lastChange, null);
});

test("the day, the sentence and the source are required, and a draft has no answer to change (FR-21)", async () => {
  const { id, premiseCurator } = await curator();
  const row = await holding();
  const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  for (const extra of [{ changedOn: tomorrow }, { changedOn: "" }, { summary: " " }, { sourceUrl: "http://nodejs.org" }]) await assert.rejects(premiseCurator.changeByHand(change(row, extra)), { code: "BAD_REQUEST" }, JSON.stringify(extra));
  const draft = file();
  await service.importDrafts(id, [draft]);
  await assert.rejects(premiseCurator.changeByHand(change(draft, { answer: "HOLDS" })), { code: "CONFLICT", message: /not published/ });
});

test("impact is two numbers about decided decisions, and nothing else (FR-20)", async () => {
  const { premiseCurator } = await curator();
  const row = await holding();
  assert.deepEqual(await premiseCurator.impact({ number: row.number }), { decisions: 0, workspaces: 0 });
  await decisionsOn(row.id, [["DECIDED", "HOLDING"], ["DECIDED", "HOLDING"], ["DECIDED", "FAILED"], ["PROPOSED", "HOLDING"], ["DECIDED", "HOLDING", { deletedAt: new Date() }]], 2);
  assert.deepEqual(await premiseCurator.impact({ number: row.number }), { decisions: 4, workspaces: 2 });
});

test("the counts of answered notices hold no text, name or workspace, and matching can be switched off (FR-72)", async () => {
  const { premiseCurator } = await curator();
  const row = await holding();
  await decisionsOn(row.id, Array.from({ length: 12 }, () => ["PROPOSED", "HOLDING"]));
  const decisions = await prisma.decision.findMany({ where: { assumptions: { some: { premiseId: row.id } } }, select: { id: true, workspaceId: true } });
  const notice = (decision, answer) => prisma.decisionPremiseNotice.create({ data: { workspaceId: decision.workspaceId, decisionId: decision.id, premiseId: row.id, field: "outcome", matched: "secret words", ...(answer ? { answer, answeredAt: new Date(), answeredByLabel: "Maya Okafor", note: answer === "RELIED" ? "A secret note" : null } : {}) } });
  const get = async () => (await premiseCurator.published()).find((item) => item.number === row.number);
  for (const decision of decisions.slice(0, 9)) await notice(decision, "RELIED");
  await notice(decisions[9]);
  assert.equal((await get()).notices, null, "fewer than 10 answers");
  for (const decision of decisions.slice(10)) await notice(decision, "NOT_ABOUT");
  const listed = await get();
  assert.deepEqual(listed.notices, { answered: 11, notAbout: 2 });
  assert.doesNotMatch(JSON.stringify(await premiseCurator.published()), /secret|Maya|Acme/i);

  assert.deepEqual(await premiseCurator.setMatching({ number: row.number, on: false }), { number: row.number, on: false });
  const off = await premise(row.number);
  assert.deepEqual([off.matchingOn, off.status], [false, "PUBLISHED"]);
  await premiseCurator.setMatching({ number: row.number, on: false });
  assert.equal((await kinds(row.number)).filter((kind) => kind === "MATCHING").length, 1);
});

// Findings are made by the daily checks (A5). Here they are written directly.
const findingOn = (row, data = {}) => prisma.premiseFinding.create({ data: { premiseId: row.id, before: { endsOn: "2028-04-30" }, observed: { endsOn: "2026-10-01" }, ...data } });

test("a finding says what changed in words, and settles once (FR-19, FR-24)", async () => {
  const { id, premiseCurator } = await curator();
  const row = await holding();
  const found = await findingOn(row);
  assert.ok((await premiseCurator.queue()).findings.some((item) => item.id === found.id && item.number === row.number));
  const view = await premiseCurator.finding({ findingId: found.id });
  assert.equal(view.whatChanged, "Its end date moved from 30 April 2028 to 1 October 2026.");
  assert.deepEqual([view.answer, view.answerIfConfirmed, view.status, view.suggestion.changedOn], ["HOLDS", "NO_LONGER", "OPEN", "2026-10-01"]);
  // By hand would pass the finding by.
  await assert.rejects(premiseCurator.changeByHand(change(row)), { code: "CONFLICT", message: /Settle that first/ });

  const presses = await Promise.allSettled([premiseCurator.confirm({ findingId: found.id, ...view.suggestion }), premiseCurator.reject({ findingId: found.id, reason: "MISREAD" }), premiseCurator.confirm({ findingId: found.id, ...view.suggestion })]);
  assert.equal(presses.filter((press) => press.status === "fulfilled").length, 1);
  for (const press of presses) if (press.status === "rejected") assert.match(press.reason.message, /already settled/);
  const settled = await premiseCurator.finding({ findingId: found.id });
  assert.notEqual(settled.status, "OPEN");
  assert.equal((await prisma.premiseFinding.findUniqueOrThrow({ where: { id: found.id } })).settledById, id);
  await assert.rejects(premiseCurator.finding({ findingId: cleo.id }), { code: "NOT_FOUND" });
});

test("confirming accepts what was found, and undoing it puts the old baseline back", async () => {
  const { premiseCurator } = await curator();
  const row = await holding();
  const found = await findingOn(row);
  const done = await premiseCurator.confirm({ findingId: found.id, changedOn: "2026-10-01", summary: "It ended early.", sourceUrl: "https://nodejs.org/" });
  assert.deepEqual((await premise(row.number)).baseline, { endsOn: "2026-10-01" });
  await premiseCurator.correct({ changeId: done.changeId, reason: UNDO_REASON });
  const back = await premise(row.number);
  assert.deepEqual([back.answer, back.baseline], ["HOLDS", { endsOn: "2028-04-30" }]);
  const view = await premiseCurator.finding({ findingId: found.id });
  assert.deepEqual([view.status, view.corrected], ["CONFIRMED", true]);
});

test("not a real change: the answer stays; a wording change is the new baseline, a misread waits a week (FR-22)", async () => {
  const { premiseCurator } = await curator();
  for (const reason of ["WORDING", "STILL_TRUE", "MISREAD"]) {
    const row = await holding();
    const found = await findingOn(row);
    await premiseCurator.reject({ findingId: found.id, reason, note: "Looked at it." });
    const now = await premise(row.number);
    assert.equal(now.answer, "HOLDS", reason);
    assert.deepEqual(now.baseline, reason === "MISREAD" ? { endsOn: "2028-04-30" } : { endsOn: "2026-10-01" }, reason);
    assert.equal(now.snoozedUntil === null, reason !== "MISREAD");
    if (now.snoozedUntil) assert.ok(Math.abs(now.snoozedUntil.getTime() - Date.now() - 7 * 86_400_000) < 60_000);
    assert.equal(await prisma.premiseChange.count({ where: { premiseId: row.id } }), 0);
    assert.deepEqual(await kinds(row.number), ["REJECTED"]);
  }
});

test("findings stand on a curator's Home and on nobody else's (FR-18)", async () => {
  const { id } = await curator();
  const row = await holding();
  const found = await findingOn(row);
  const member = await user("Mia Member", twoStep);
  const home = (who) => api(who).home.needsYou({ all: false });
  assert.ok((await home(id)).premiseFindings.some((item) => item.id === found.id));
  assert.equal("premiseFindings" in await home(member.id), false);
  await prisma.user.update({ where: { id }, data: { totpSecret: null, totpEnabledAt: null } });
  assert.equal("premiseFindings" in await home(id), false, "without two-step sign-in");
  await prisma.user.update({ where: { id }, data: twoStep });
});
