import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Public Premises, row A13b (FR-29 to FR-32, FR-57, FR-60 to FR-62, FR-68 to
// FR-70), against a real database: every way in checks the saved text itself,
// an answer is saved with the decision, a linked reason follows its premise
// whatever is sent, nothing is ever blocked, and a draft never matches, links
// or shows.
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
const { env } = jiti("../env.ts");
const { matchEntries } = jiti("../premises/register.ts");
const { setMatcherForTests } = jiti("../premises/writing.ts");
const { createDocFromJson } = jiti("../pages/doc-store.ts");
const { setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { notificationQueue } = jiti("../queue/notification.queue.ts");

setRateLimitStore({ limit: async () => ({ success: true }) });
setDeriveSchedulerForTests(() => undefined);
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });
const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined, publishDoc: async () => undefined });
beforeEach(() => { sent.length = 0; });
const edited = (decisionId) => sent.flatMap((batch) => batch.notices).filter((notice) => notice.k === "decision.edited" && notice.x === decisionId).length;

const suffix = () => randomUUID().replaceAll("-", "");
const userIds = [];
const premiseIds = [];
let number = 900_100 + Math.floor(Math.random() * 90_000);

function api(userId) {
  return appRouter.createCaller({ user: userId ? { id: userId } : null, requestId: `pw-${suffix()}`, headers: new Headers(), requestMethod: "POST", ip: null, responseHeaders: new Headers() });
}
async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pw_${unique.slice(0, 20)}`, name } });
  userIds.push(created.id);
  return created;
}
async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

// A made-up product for each premise, so tests and other files never meet.
async function premise(data = {}) {
  const product = `Zephyr${suffix().slice(0, 10)}`;
  const content = {
    kind: "END_OF_SUPPORT", notice: `${product} no longer gets security fixes`, why: "Nobody fixes it.", holdsWhen: null,
    ifYouReliedOnIt: "Move on.", instead: null, sourceName: "The project", match: { names: [product] },
    repository: null, evidence: [{ type: "NOTICE", quote: "It has ended.", url: "https://example.com/" }], history: [{ on: "2026-04-30", text: "It ended.", sourceUrl: "https://example.com/" }], ...data.content,
  };
  const { content: _content, ...rest } = data; void _content;
  const created = await prisma.premise.create({
    data: {
      number: number++, status: "PUBLISHED", publishedAt: new Date(), answer: "NO_LONGER", statement: `${product} gets security fixes`, contentHash: suffix(),
      sourceUrl: "https://example.com/", changedOn: new Date("2026-04-30T00:00:00Z"), ...rest, content,
    },
  });
  premiseIds.push(created.id);
  return { ...created, product };
}
const change = (of, data = {}) => prisma.premiseChange.create({ data: { premiseId: of.id, fromAnswer: "HOLDS", toAnswer: "NO_LONGER", changedOn: new Date("2026-04-30"), summary: "It ended.", sourceUrl: "https://example.com/", confirmedAt: new Date(Date.now() - 3_600_000), fanOutAt: new Date(Date.now() - 3_000_000), ...data } });

async function team() {
  const [owner, ada, sam, guest, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Gus Guest", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Premises", slug: `pw-${suffix().slice(0, 20)}` });
  for (const member of [ada, sam]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: member.id, role: "MEMBER" });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: guest.id, role: "GUEST" } });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Runtime", body: "Which one?" } });
  return { ws, owner, ada, sam, guest, outsider, general, discussion };
}
const propose = (t, who, input) => api(who.id).decision.create({ workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, question: "Which runtime?", idempotencyKey: suffix(), ...input });
const at = (t, decision) => ({ workspaceId: t.ws.id, decisionId: decision.id });
const read = (t, decision, who = t.owner) => api(who.id).decision.getById(at(t, decision));
const reasonsOf = (decision) => prisma.decisionAssumption.findMany({ where: { decisionId: decision.id }, orderBy: { position: "asc" } });
const noticesOf = (decision) => prisma.decisionPremiseNotice.findMany({ where: { decisionId: decision.id } });

after(async () => {
  env.PREMISE_CURATORS = undefined;
  setMatcherForTests(null);
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.premise.deleteMany({ where: { id: { in: premiseIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("every way in checks the text it saves: form, comment, message, poll, page, /decide and meeting lines (FR-57, FR-68)", async () => {
  const t = await team();
  const p = await premise();
  const outcome = `We use ${p.product} everywhere.`;
  const made = {};
  made.form = await propose(t, t.ada, { outcome });
  const comment = await prisma.comment.create({ data: { workspaceId: t.ws.id, discussionId: t.discussion.id, authorId: t.sam.id, body: "Let us decide." } });
  made.comment = await propose(t, t.ada, { outcome, sourceCommentId: comment.id });
  const message = await api(t.sam.id).message.send({ workspaceId: t.ws.id, conversationId: t.general.id, body: "Let us decide.", clientNonce: `pw-${suffix().slice(0, 20)}` });
  made.message = await propose(t, t.ada, { outcome, sourceDiscussionId: undefined, sourceMessageId: message.id });
  const poll = await api(t.ada.id).poll.create({ workspaceId: t.ws.id, conversationId: t.general.id, question: "Which?", options: ["One", "Two"], clientNonce: `pw-${suffix().slice(0, 20)}` });
  made.poll = await propose(t, t.ada, { outcome, sourceDiscussionId: undefined, sourcePollId: poll.id });

  const line = (blockId, type, value) => ({ type, attrs: { blockId }, content: [{ type: "text", text: value }] });
  const page = (title, content) => prisma.page.create({ data: { workspaceId: t.ws.id, position: String(number++), title, createdById: t.ada.id, createdByLabel: "Ada", ownerId: t.ada.id, docState: Buffer.from(createDocFromJson({ type: "doc", content })) } });
  const plain = await page("Notes", [line("b1", "paragraph", "Let us decide.")]);
  made.page = await propose(t, t.ada, { outcome, sourceDiscussionId: undefined, sourcePageId: plain.id, sourcePageBlockId: "b1", sourceQuote: "Let us decide." });
  const meeting = await page("Weekly sync", [line("d1", "decisionDraft", `Use ${p.product} for the runtime`)]);
  const { created } = await api(t.ada.id).meeting.propose({ pageId: meeting.id, blockIds: ["d1"], reviewerIds: [], idempotencyKey: `notes-${suffix()}` });
  assert.equal(created.length, 1);
  made.meeting = await prisma.decision.findFirstOrThrow({ where: { workspaceId: t.ws.id, sourcePageId: meeting.id } });
  await api(t.ada.id).slash.decide({ workspaceId: t.ws.id, conversationId: t.general.id, question: `Use ${p.product} for search`, clientNonce: `pw-${suffix().slice(0, 20)}` });
  made.slash = await prisma.decision.findFirstOrThrow({ where: { workspaceId: t.ws.id, question: `Use ${p.product} for search` } });

  for (const [way, decision] of Object.entries(made)) {
    const { premiseNotices } = await read(t, decision, t.sam);
    assert.deepEqual(premiseNotices.map((notice) => [notice.premise.number, notice.matched, notice.answer]), [[p.number, p.product, null]], way);
    assert.equal(premiseNotices[0].field, ["meeting", "slash"].includes(way) ? "question" : "outcome", way);
    assert.equal(premiseNotices[0].premise.match, undefined, "the words it matches are not sent with a record");
  }
});

test("a draft, a premise with matching off, one under review and one in its hold never match, link or show", async () => {
  const t = await team();
  const hidden = {
    draft: await premise({ status: "DRAFT", publishedAt: null }),
    off: await premise({ matchingOn: false }),
    review: await premise(),
    held: await premise(),
    holds: await premise({ answer: "HOLDS", changedOn: null }),
  };
  await prisma.premiseFinding.create({ data: { premiseId: hidden.review.id, before: { sha: "a" }, observed: { sha: "b" } } });
  await change(hidden.held, { confirmedAt: new Date(), fanOutAt: new Date(Date.now() + 600_000) });
  const shown = await premise();
  const numbers = (await matchEntries()).map((entry) => entry.number);
  assert.ok(numbers.includes(shown.number));
  for (const [name, item] of Object.entries(hidden)) assert.ok(!numbers.includes(item.number), name);

  const decision = await propose(t, t.ada, { outcome: Object.values(hidden).map((item) => `We use ${item.product}.`).join(" ") });
  assert.deepEqual(await noticesOf(decision), []);

  // A draft answers exactly as a number that does not exist, everywhere.
  const errors = [];
  const keep = (promise) => assert.rejects(promise, (error) => { errors.push(`${error.code} ${error.message}`); return true; });
  for (const missing of [hidden.draft.number, 999_999]) {
    await keep(api(t.ada.id).decision.linkPremise({ ...at(t, decision), expectedVersion: 1, number: missing, text: "A reason" }));
    await keep(propose(t, t.ada, { reasons: [{ text: "A reason", premise: missing }] }));
    await keep(api(t.ada.id).decisionDetails.setAssumptions({ ...at(t, decision), expectedVersion: 1, assumptions: [{ text: "A reason", premise: missing }] }));
    await keep(api(t.ada.id).decision.edit({ ...at(t, decision), expectedVersion: 1, question: "Which runtime?", reasons: [{ text: "A reason", premise: missing }] }));
  }
  assert.equal(new Set(errors).size, 1, errors.join("\n"));
  const found = await api(null).premise.search({ query: hidden.draft.product });
  assert.deepEqual([found.items, found.total], [[], 0]);
  assert.equal((await api(null).premise.search({ query: `P-${hidden.draft.number}` })).total, 0);
  // Before the change is settled, a linked reason still holds.
  await api(t.ada.id).decision.linkPremise({ ...at(t, decision), expectedVersion: 1, number: hidden.held.number, text: "Held" });
  assert.equal((await reasonsOf(decision))[0].state, "HOLDING");
  assert.equal((await read(t, decision)).assumptions[0].premise.answer, "HOLDS");
});

test("one unreadable premise takes neither the others nor a record with it", async () => {
  const t = await team();
  const [broken, fine] = [await premise({ content: { match: null } }), await premise()];
  const numbers = (await matchEntries()).map((entry) => entry.number);
  assert.deepEqual([numbers.includes(broken.number), numbers.includes(fine.number)], [false, true]);
  assert.equal((await api(null).premise.search({ query: broken.product })).items.length, 0);
  const decision = await propose(t, t.ada, { outcome: `We use ${fine.product}.`, reasons: [{ text: "Linked", premise: broken.number }] });
  const record = await read(t, decision);
  assert.deepEqual([record.assumptions[0].premise.sourceName, record.premiseNotices.length], ["example.com", 1]);
});

test("search finds published premises by words or number, in pages", async () => {
  const p = await premise({ content: { knownBy: "2026-05-01" } });
  const byWords = await api(null).premise.search({ query: p.product.toLowerCase() });
  assert.deepEqual(byWords.items, [{ number: p.number, statement: p.statement, answer: "NO_LONGER", changedOn: p.changedOn, kind: "END_OF_SUPPORT", seenOn: "2026-05-01" }]);
  assert.equal((await api(null).premise.search({ query: `p-${p.number}` })).items[0].number, p.number);
  assert.equal((await api(null).premise.search({ query: p.product, answer: "HOLDS" })).total, 0);
  await premise();
  const first = await api(null).premise.search({ query: "Zephyr", take: 1 });
  assert.equal(first.nextCursor, first.items[0].number);
  const next = await api(null).premise.search({ query: "Zephyr", take: 1, cursor: first.nextCursor });
  assert.ok(next.items[0].number > first.items[0].number);
});

test("an answer is saved with the decision; the server believes only what the text shows (FR-60, FR-62)", async () => {
  const t = await team();
  const [relied, elsewhere, notAbout, unrelated] = [await premise(), await premise(), await premise(), await premise()];
  const input = {
    idempotencyKey: suffix(),
    outcome: `We use ${elsewhere.product}. We also use ${notAbout.product}.`,
    reasons: [{ text: `${relied.product} is what we know`, premise: relied.number, relyNote: "Until March." }, { text: "We know it well" }],
    premiseAnswers: [
      { number: elsewhere.number, answer: "RELIED", note: "The customer runs it." },
      { number: notAbout.number, answer: "NOT_ABOUT" },
      { number: unrelated.number, answer: "RELIED", note: "Not in the text at all." },
    ],
  };
  const decision = await propose(t, t.ada, input);
  const reasons = await reasonsOf(decision);
  assert.deepEqual(reasons.map((reason) => [reason.text, reason.premiseId, reason.state, Boolean(reason.acknowledgedAt), reason.note]), [
    [`${relied.product} is what we know`, relied.id, "FAILED", true, "Until March."],
    ["We know it well", null, "HOLDING", false, null],
    [elsewhere.statement, elsewhere.id, "FAILED", true, "The customer runs it."],
  ]);
  const notices = await noticesOf(decision);
  assert.equal(notices.length, 3, "nothing for a premise that the text does not rely on");
  const answers = new Map(notices.map((notice) => [notice.premiseId, notice]));
  assert.deepEqual([answers.get(notAbout.id).answer, answers.get(notAbout.id).note, answers.get(notAbout.id).answeredByLabel], ["NOT_ABOUT", null, "Ada Lovelace"]);
  const record = await read(t, decision, t.sam);
  assert.equal(record.premiseNotices.find((notice) => notice.premise.number === relied.number).answeredBy, "Ada Lovelace");

  // The same request again is the same decision, not a second set of reasons.
  assert.equal((await propose(t, t.ada, input)).id, decision.id);
  assert.equal((await reasonsOf(decision)).length, 3);

  // Someone else saves the same answer: it stays Ada's.
  await api(t.owner.id).decision.edit({ ...at(t, decision), expectedVersion: 1, question: "Which runtime?", outcome: input.outcome, premiseAnswers: [{ number: notAbout.number, answer: "NOT_ABOUT" }] });
  const after = (await noticesOf(decision)).find((notice) => notice.premiseId === notAbout.id);
  assert.deepEqual([after.answeredByLabel, after.answeredAt], ["Ada Lovelace", answers.get(notAbout.id).answeredAt]);
  // The premise this decision relied on with a reason that says the same links that reason.
  const same = await propose(t, t.ada, { outcome: `We use ${elsewhere.product}.`, reasons: [{ text: `${elsewhere.product} gets fixes` }], premiseAnswers: [{ number: elsewhere.number, answer: "RELIED", note: "Yes." }] });
  assert.deepEqual((await reasonsOf(same)).map((reason) => reason.premiseId), [elsewhere.id]);
});

test("nothing is blocked: unanswered notices, a matcher that fails, and finalizing with open ones (FR-61, FR-69, FR-70)", async (context) => {
  const t = await team();
  const p = await premise();
  setMatcherForTests(() => { throw new Error(`secret text`); });
  context.after(() => setMatcherForTests(null));
  const quiet = await propose(t, t.ada, { outcome: `We use ${p.product}.`, rationale: "It works.", reasons: [{ text: "We know it" }] });
  assert.deepEqual([await noticesOf(quiet), (await reasonsOf(quiet)).length], [[], 1]);
  setMatcherForTests(null);

  // The fact was not matched when this was proposed: the dialog finds it, and saves nothing.
  const fresh = await api(t.sam.id).decision.recheck(at(t, quiet));
  assert.deepEqual(fresh.map((notice) => [notice.id, notice.premise.number, notice.answer]), [[null, p.number, null]]);
  assert.deepEqual(await noticesOf(quiet), []);
  const decided = await api(t.owner.id).decision.finalize({ ...at(t, quiet), expectedVersion: 1 });
  assert.equal(decided.status, "DECIDED");
  assert.deepEqual((await read(t, quiet)).premiseNotices.map((notice) => notice.answer), [null]);
});

test("a notice goes with its words, and an answer comes back with them", async () => {
  const t = await team();
  const [open, answered] = [await premise(), await premise()];
  const outcome = `We use ${open.product}. We use ${answered.product}.`;
  const decision = await propose(t, t.ada, { outcome, premiseAnswers: [{ number: answered.number, answer: "NOT_ABOUT" }] });
  const edit = (version, text) => api(t.ada.id).decision.edit({ ...at(t, decision), expectedVersion: version, question: "Which runtime?", outcome: text });
  await edit(1, "Something else.");
  assert.deepEqual((await noticesOf(decision)).map((notice) => [notice.premiseId, notice.matched]), [[answered.id, ""]]);
  assert.deepEqual((await read(t, decision)).premiseNotices, []);
  await edit(2, outcome);
  assert.deepEqual((await read(t, decision)).premiseNotices.map((notice) => [notice.premise.number, notice.answer]).sort(), [[open.number, null], [answered.number, "NOT_ABOUT"]].sort());
});

test("a linked reason follows its premise: a state that differs is refused, and unlinking keeps the last one (FR-30)", async () => {
  const t = await team();
  const [gone, holds] = [await premise(), await premise({ answer: "HOLDS", changedOn: null })];
  const moved = await change(gone);
  const decision = await propose(t, t.ada, { reasons: [{ text: "First", premise: gone.number }, { text: "Second", premise: holds.number }, { text: "Third" }] });
  const [first, second, third] = await reasonsOf(decision);
  assert.deepEqual([[first.state, first.failedByChangeId, first.acknowledgedAt], [second.state, second.failedByChangeId]], [["FAILED", moved.id, null], ["HOLDING", null]]);

  const set = (expectedVersion, assumptions) => api(t.ada.id).decisionDetails.setAssumptions({ ...at(t, decision), expectedVersion, assumptions });
  const keep = (reason, extra = {}) => ({ id: reason.id, text: reason.text, ...extra });
  await expectCode(set(1, [keep(first, { state: "HOLDING" }), keep(second), keep(third)]), "BAD_REQUEST", /follows P-\d+/);
  await expectCode(set(1, [keep(first), keep(second, { state: "FAILED" }), keep(third)]), "BAD_REQUEST", /follows P-\d+/);
  // Left out: linked ones follow, a private one keeps what it has.
  await set(1, [keep(first), keep(second), keep(third, { state: "FAILED" })]);
  await set(2, [keep(first), keep(second, { state: "HOLDING" }), keep(third)]);
  assert.deepEqual((await reasonsOf(decision)).map((reason) => reason.state), ["FAILED", "HOLDING", "FAILED"]);
  // Two links trade places in one save.
  await set(3, [keep(first, { premise: holds.number }), keep(second, { premise: gone.number }), keep(third)]);
  assert.deepEqual((await reasonsOf(decision)).map((reason) => [reason.premiseId, reason.state, reason.failedByChangeId]), [[holds.id, "HOLDING", null], [gone.id, "FAILED", moved.id], [null, "FAILED", null]]);

  await api(t.ada.id).decision.unlinkPremise({ ...at(t, decision), expectedVersion: 4, assumptionId: second.id });
  const unlinked = (await reasonsOf(decision))[1];
  assert.deepEqual([unlinked.premiseId, unlinked.state, unlinked.failedByChangeId, unlinked.acknowledgedAt], [null, "FAILED", null, null]);
  // Its own again: it can be set by hand.
  await set(5, [keep(first), keep(second, { state: "HOLDING" }), keep(third)]);
  assert.equal((await reasonsOf(decision))[1].state, "HOLDING");
});

test("a reason that holds again is no longer acknowledged or failed by a change: in the form and in a revisit", async () => {
  const t = await team();
  const p = await premise();
  const moved = await change(p);
  const decision = await propose(t, t.ada, { reasons: [{ text: "Linked", premise: p.number, relyNote: "For now." }, { text: "Own" }] });
  const [linked, own] = await reasonsOf(decision);
  assert.deepEqual([linked.failedByChangeId, Boolean(linked.acknowledgedAt)], [moved.id, true]);
  // As an earlier link or a later sweep can leave them on a reason that failed.
  const mark = () => prisma.decisionAssumption.update({ where: { id: own.id }, data: { state: "FAILED", acknowledgedAt: new Date(), failedByChangeId: moved.id } });
  const ownNow = async () => { const row = await prisma.decisionAssumption.findUniqueOrThrow({ where: { id: own.id } }); return [row.state, row.acknowledgedAt, row.failedByChangeId]; };
  await mark();
  await api(t.ada.id).decisionDetails.setAssumptions({ ...at(t, decision), expectedVersion: 1, assumptions: [{ id: linked.id, text: "Linked", note: "For now." }, { id: own.id, text: "Own", state: "HOLDING" }] });
  assert.deepEqual(await ownNow(), ["HOLDING", null, null]);

  await mark();
  const revisit = (expectedVersion, state) => api(t.ada.id).followThrough.recordRevisit({ ...at(t, decision), expectedVersion, choice: "KEEP_DONE", assumptions: [{ id: linked.id, state, note: null }, { id: own.id, state: "HOLDING", note: null }] });
  await expectCode(revisit(2, "HOLDING"), "BAD_REQUEST", /follows P-\d+/);
  await revisit(2, "FAILED");
  assert.deepEqual(await ownNow(), ["HOLDING", null, null]);
  const still = (await reasonsOf(decision))[0];
  assert.deepEqual([still.state, still.note, Boolean(still.acknowledgedAt), still.failedByChangeId], ["FAILED", "For now.", true, moved.id]);

  // The premise is true again: the next save follows it, and the database accepts it.
  await change(p, { fromAnswer: "NO_LONGER", toAnswer: "HOLDS", confirmedAt: new Date(Date.now() - 1_800_000), fanOutAt: new Date(Date.now() - 1_200_000) });
  await prisma.premise.update({ where: { id: p.id }, data: { answer: "HOLDS" } });
  const { version } = await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } });
  await api(t.ada.id).decisionDetails.setAssumptions({ ...at(t, decision), expectedVersion: version, assumptions: [{ id: linked.id, text: "Linked" }, { id: own.id, text: "Own" }] });
  const back = (await reasonsOf(decision))[0];
  assert.deepEqual([back.state, back.acknowledgedAt, back.failedByChangeId], ["HOLDING", null, null]);
});

test("linking on a record: once for each premise, and a decided decision stands (FR-29, FR-31)", async () => {
  const t = await team();
  const [one, two] = [await premise(), await premise()];
  const decision = await propose(t, t.ada, { outcome: "Ours.", rationale: "It works.", reasons: [{ text: "Ours" }] });
  const [ours] = await reasonsOf(decision);
  const link = (expectedVersion, input, who = t.ada) => api(who.id).decision.linkPremise({ ...at(t, decision), expectedVersion, ...input });
  assert.deepEqual(await link(1, { number: one.number, assumptionId: ours.id }), { version: 2 });
  await expectCode(link(1, { number: two.number, text: "Late" }), "CONFLICT");
  await expectCode(link(2, { number: one.number, text: "Again" }), "BAD_REQUEST", /linked once/);
  await expectCode(link(2, { number: two.number, text: "Reopen it", reopen: true }), "SERVICE_UNAVAILABLE");
  // On a proposal nobody has acknowledged anything: the notice asks.
  assert.deepEqual([(await reasonsOf(decision))[0].acknowledgedAt, (await read(t, decision)).premiseNotices.length], [null, 1]);

  await api(t.owner.id).decision.finalize({ ...at(t, decision), expectedVersion: 2 });
  await link(3, { number: two.number, text: "From a premise" });
  const added = (await reasonsOf(decision))[1];
  assert.deepEqual([added.text, added.premiseId, added.state, Boolean(added.acknowledgedAt)], ["From a premise", two.id, "FAILED", true]);
  const record = await read(t, decision);
  assert.deepEqual([record.status, record.version, record.premiseNotices.length], ["DECIDED", 4, 1]);
  assert.equal(await prisma.decisionReopening.count({ where: { decisionId: decision.id } }), 0);
});

test("answering on the record: whoever can edit the reasons, and other sessions hear of it (FR-60, FR-68)", async () => {
  const t = await team();
  const p = await premise();
  const decision = await propose(t, t.ada, { outcome: `We use ${p.product}.` });
  const answer = (who, input, expectedVersion = 1) => api(who.id).decision.answerNotice({ ...at(t, decision), expectedVersion, number: p.number, ...input });
  await expectCode(answer(t.sam, { answer: "NOT_ABOUT" }), "FORBIDDEN");

  sent.length = 0;
  // Only the notice changes: an edit that someone has open is not turned away.
  assert.deepEqual(await answer(t.ada, { answer: "NOT_ABOUT" }), { version: 1 });
  assert.equal(edited(decision.id) > 0, true, "live");
  sent.length = 0;
  assert.deepEqual(await answer(t.owner, { answer: "RELIED", note: "They run it." }), { version: 2 });
  assert.equal(edited(decision.id) > 0, true, "live");
  const [reason] = await reasonsOf(decision);
  assert.deepEqual([reason.text, reason.state, reason.note], [p.statement, "FAILED", "They run it."]);
  assert.equal((await read(t, decision)).premiseNotices[0].answeredBy, "Olu Owner");
  // Taken back: the reason it added goes too.
  await answer(t.ada, { answer: "NOT_ABOUT" }, 2);
  assert.deepEqual(await reasonsOf(decision), []);
  await expectCode(api(t.ada.id).decision.answerNotice({ ...at(t, decision), expectedVersion: 3, number: 999_999, answer: "NOT_ABOUT" }), "CONFLICT");

  sent.length = 0;
  await api(t.ada.id).decision.linkPremise({ ...at(t, decision), expectedVersion: 3, number: p.number, text: "Linked" });
  assert.equal(edited(decision.id) > 0, true, "live");
  sent.length = 0;
  const [linked] = await reasonsOf(decision);
  await api(t.ada.id).decision.unlinkPremise({ ...at(t, decision), expectedVersion: 4, assumptionId: linked.id });
  assert.equal(edited(decision.id) > 0, true, "live");
});

test("every answer moves the curator's counts, live and without saying who or where (FR-72)", async (context) => {
  const t = await team();
  const [curator, p] = [await user("Cleo Curator"), await premise()];
  await prisma.user.update({ where: { id: curator.id }, data: { totpSecret: "sealed", totpEnabledAt: new Date() } });
  env.PREMISE_CURATORS = curator.id;
  context.after(() => { env.PREMISE_CURATORS = undefined; });
  const told = () => sent.splice(0).flatMap((batch) => batch.notices).filter((notice) => notice.k === "premise.curator").map(({ at: _at, ...notice }) => { void _at; return notice; });
  const change = [{ k: "premise.curator", u: curator.id, s: "p" }];
  const outcome = `We use ${p.product}.`;
  const decision = await propose(t, t.ada, { outcome });
  assert.deepEqual(told(), [], "a notice that nobody has answered is not counted");
  await api(t.ada.id).decision.answerNotice({ ...at(t, decision), expectedVersion: 1, number: p.number, answer: "NOT_ABOUT" });
  assert.deepEqual(told(), change, "on the record");
  await propose(t, t.ada, { outcome, premiseAnswers: [{ number: p.number, answer: "RELIED", note: "For now." }] });
  assert.deepEqual(told(), change, "in the form");
  // Switched off by the curator: the next save and the list leave it out at once.
  await api(curator.id).premiseCurator.setMatching({ number: p.number, on: false });
  assert.ok(!(await matchEntries()).some((entry) => entry.number === p.number));
  assert.deepEqual(await noticesOf(await propose(t, t.ada, { outcome })), []);
});

test("a guest, an outsider and nobody get the same answer from every procedure; a member reads, a former one does not", async () => {
  const t = await team();
  const p = await premise();
  const decision = await propose(t, t.ada, { outcome: `We use ${p.product}.`, reasons: [{ text: "Ours" }] });
  const [reason] = await reasonsOf(decision);
  const base = { ...at(t, decision), expectedVersion: 1 };
  const calls = {
    linkPremise: { ...base, number: p.number, text: "x" },
    unlinkPremise: { ...base, assumptionId: reason.id },
    answerNotice: { ...base, number: p.number, answer: "NOT_ABOUT" },
    recheck: at(t, decision),
  };
  for (const [name, input] of Object.entries(calls)) {
    await expectCode(api(null).decision[name](input), "UNAUTHORIZED");
    for (const who of [t.guest, t.outsider]) await expectCode(api(who.id).decision[name](input), "NOT_FOUND", /^Decision not found\.$/);
  }
  // With the decision itself shared with them, a guest reads it without its
  // notices and still reaches none of these.
  await prisma.guestGrant.create({ data: { workspaceId: t.ws.id, userId: t.guest.id, kind: "DECISION", decisionId: decision.id, access: "PARTICIPATE" } });
  assert.deepEqual((await read(t, decision, t.guest)).premiseNotices, []);
  for (const [name, input] of Object.entries(calls)) await expectCode(api(t.guest.id).decision[name](input), "NOT_FOUND", /^Decision not found\.$/);
  // A plain member reads, and changes nothing.
  assert.equal((await api(t.sam.id).decision.recheck(at(t, decision))).length, 1);
  for (const name of ["linkPremise", "unlinkPremise", "answerNotice"]) await expectCode(api(t.sam.id).decision[name](calls[name]), "FORBIDDEN");
  // The right goes with the membership, at once.
  await prisma.workspaceMember.deleteMany({ where: { workspaceId: t.ws.id, userId: t.ada.id } });
  for (const [name, input] of Object.entries(calls)) await expectCode(api(t.ada.id).decision[name](input), "NOT_FOUND");
  assert.equal((await noticesOf(decision))[0].answer, null);
});
