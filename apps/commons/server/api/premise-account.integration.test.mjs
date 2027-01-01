import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Public Premises and a person's own data (FRD FR-28, FR-60; TDD, "Who reads
// the new fields") against a real database: what the account export holds, and
// what is left of someone in the register and on decisions once their account
// is erased.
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
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const { accountService } = jiti("../services/account.service.ts");
const { premiseCuratorService: curate } = jiti("../premises/curator.service.ts");
const { premiseNumber } = jiti("../../lib/premises/name.ts");

setRateLimitStore({ limit: async () => ({ success: true }) });
setLiveDriverForTests({ name: "local", publish: async () => undefined, revokeUser: async () => undefined, publishDoc: async () => undefined });

const DAY = 86_400_000;
const suffix = () => randomUUID().replaceAll("-", "");
const userIds = [];
const premiseIds = [];
let number = 800_100 + Math.floor(Math.random() * 90_000);

const api = (userId) => appRouter.createCaller({ user: userId ? { id: userId } : null, requestId: `pa-${suffix()}`, headers: new Headers(), requestMethod: "POST", ip: null, responseHeaders: new Headers() });
async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pa_${unique.slice(0, 20)}`, name } });
  userIds.push(created.id);
  return created;
}
async function premise(data = {}) {
  const product = `Zephyr${suffix().slice(0, 10)}`;
  const created = await prisma.premise.create({
    data: {
      number: number++, status: "PUBLISHED", publishedAt: new Date("2027-01-01T09:00:00Z"), answer: "NO_LONGER", statement: `${product} gets security fixes`, contentHash: suffix(),
      sourceUrl: "https://example.com/", changedOn: new Date("2026-04-30T00:00:00Z"), ...data,
      content: {
        kind: "END_OF_SUPPORT", notice: `${product} no longer gets security fixes`, why: "Nobody fixes it.", holdsWhen: null, ifYouReliedOnIt: "Move on.", instead: null,
        sourceName: "The project", match: { names: [product] }, repository: null, evidence: [{ type: "NOTICE", quote: "It has ended.", url: "https://example.com/" }],
        history: [{ on: "2026-04-30", text: "It ended.", sourceUrl: "https://example.com/" }],
      },
    },
  });
  premiseIds.push(created.id);
  return created;
}

// Two people who did the same things: Sam, whose account is exported or
// erased, and Maya, whose part must stay as it was. Each answered a notice on a
// decision of Maya's, and each settled a finding, changed an answer and
// corrected it. Sam also answered one in a workspace they have since left.
async function seed() {
  const [maya, sam] = [await user("Maya Okafor"), await user("Sam Okoro")];
  const workspace = async (members) => prisma.workspace.create({ data: { name: "Acme", slug: `pa-${suffix().slice(0, 20)}`, ownerId: maya.id, members: { create: [{ userId: maya.id, role: "OWNER" }, ...members.map(({ id }) => ({ userId: id, role: "MEMBER" }))] } } });
  const [here, left] = [await workspace([sam]), await workspace([])];
  const notice = async (at, who, answer, note) => {
    const about = await premise();
    const decision = await prisma.decision.create({ data: { workspaceId: at.id, sourceDiscussionTitle: "Runtime", createdById: maya.id, createdByLabel: "Maya Okafor", question: "A private question", outcome: `We use ${about.statement}.`, status: "PROPOSED", idempotencyKey: suffix() } });
    const row = await prisma.decisionPremiseNotice.create({ data: { workspaceId: at.id, decisionId: decision.id, premiseId: about.id, field: "outcome", matched: "the private words", answer, note, answeredById: who.id, answeredByLabel: who.name, answeredAt: new Date("2027-01-02T10:00:00Z") } });
    return { ...row, number: about.number };
  };
  const notices = {
    relied: await notice(here, sam, "RELIED", "The customer runs it until March."),
    left: await notice(left, sam, "NOT_ABOUT", null),
    maya: await notice(here, maya, "RELIED", "We patch it ourselves."),
  };

  const curated = async (who) => {
    const fact = await premise({ answer: "HOLDS", changedOn: null, checkKind: "END_DATE", checkTarget: { endsOn: "2028-04-30" }, baseline: { endsOn: "2028-04-30" } });
    const finding = await prisma.premiseFinding.create({ data: { premiseId: fact.id, before: { endsOn: "2028-04-30" }, observed: { endsOn: "2027-02-01" } } });
    await curate.reject(who.id, { findingId: finding.id, reason: "MISREAD", note: "I looked twice." });
    const move = { number: fact.number, answer: "NO_LONGER", changedOn: "2027-01-01", summary: "Support ended early.", sourceUrl: "https://example.com/end" };
    const first = await curate.changeByHand(who.id, move);
    await curate.correct(who.id, { changeId: first.changeId, reason: "The notice was about another version." });
    const second = await curate.changeByHand(who.id, { ...move, summary: "Support ended." });
    return { ...fact, findingId: finding.id, changeIds: [first.changeId, second.changeId] };
  };
  return { maya, sam, here, left, notices, facts: { sam: await curated(sam), maya: await curated(maya) } };
}
const eventsOf = (fact) => prisma.premiseEvent.findMany({ where: { premiseId: fact.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const changesOf = (fact) => prisma.premiseChange.findMany({ where: { premiseId: fact.id }, orderBy: [{ confirmedAt: "asc" }, { id: "asc" }] });
const without = (rows, ...keys) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key))));

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.premise.deleteMany({ where: { id: { in: premiseIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  setLiveDriverForTests(undefined);
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("the export holds a person's answers to notices and what they did as a curator, and nobody else's", async () => {
  const { sam, here, left, notices, facts } = await seed();
  const data = await accountService.exportData(sam.id);

  const answered = (row, workspace, answer, note) => ({ workspaceId: workspace.id, decisionId: row.decisionId, answer, note, answeredAt: new Date("2027-01-02T10:00:00Z"), premise: premiseNumber(row.number) });
  const byNumber = (a, b) => a.premise.localeCompare(b.premise);
  assert.deepEqual([...data.premiseAnswers].sort(byNumber), [
    answered(notices.relied, here, "RELIED", "The customer runs it until March."),
    answered(notices.left, left, "NOT_ABOUT", null),
  ].sort(byNumber));

  const code = premiseNumber(facts.sam.number);
  assert.deepEqual(data.curatorActions.map(({ at, ...row }) => { assert.ok(at instanceof Date); return row; }), [
    { premise: code, action: "REJECTED", reason: "MISREAD", note: "I looked twice." },
    { premise: code, action: "CONFIRMED", reason: null, note: null },
    { premise: code, action: "CORRECTED", reason: "The notice was about another version.", note: null },
    { premise: code, action: "CONFIRMED", reason: null, note: null },
  ]);
  assert.deepEqual(data.curatorChanges.map((row) => [row.premise, row.from, row.to, row.summary, row.confirmedByYou, row.correctedByYou, row.correction]), [
    [code, "HOLDS", "NO_LONGER", "Support ended early.", true, true, "The notice was about another version."],
    [code, "HOLDS", "NO_LONGER", "Support ended.", true, false, null],
  ]);

  // Not someone else's answer, nor the words of a decision that may be theirs.
  const text = JSON.stringify({ premiseAnswers: data.premiseAnswers, curatorActions: data.curatorActions, curatorChanges: data.curatorChanges });
  for (const other of ["We patch it ourselves.", "Maya", "the private words", "A private question", premiseNumber(facts.maya.number)]) assert.ok(!text.includes(other), other);

  const fresh = await accountService.exportData((await user("Lee")).id);
  assert.deepEqual([fresh.premiseAnswers, fresh.curatorActions, fresh.curatorChanges], [[], [], []]);
});

test("a change that another curator corrected is exported without their words", async () => {
  const { maya, sam, facts } = await seed();
  await curate.correct(maya.id, { changeId: facts.sam.changeIds[1], reason: "Maya saw a later notice." });
  const mine = (await accountService.exportData(sam.id)).curatorChanges.at(-1);
  assert.deepEqual([mine.confirmedByYou, mine.correctedByYou, mine.correctedAt, mine.correction], [true, false, null, null]);
  const theirs = (await accountService.exportData(maya.id)).curatorChanges.find((row) => row.premise === premiseNumber(facts.sam.number));
  assert.deepEqual([theirs.confirmedByYou, theirs.correctedByYou, theirs.correction], [false, true, "Maya saw a later notice."]);
});

test("erasing an account takes the person out of notices, events, changes and findings, and leaves the public record of a fact as it was", async () => {
  const { maya, sam, here, notices, facts } = await seed();
  const read = () => api(null).premise.byNumber({ number: facts.sam.number });
  const before = { page: await read(), fact: await prisma.premise.findUniqueOrThrow({ where: { id: facts.sam.id } }), events: await eventsOf(facts.sam), changes: await changesOf(facts.sam), maya: [await eventsOf(facts.maya), await changesOf(facts.maya)] };
  assert.ok(before.events.every((row) => row.actorId === sam.id && row.actorLabel === "Sam Okoro"), "Sam is in the events first");

  await prisma.user.update({ where: { id: sam.id }, data: { closedAt: new Date(Date.now() - 31 * DAY) } });
  // Accounts closed by other tests may be due as well.
  for (let run = 0; run < 5 && !(await prisma.user.findUniqueOrThrow({ where: { id: sam.id } })).erasedAt; run += 1) await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 60_000 });
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: sam.id } })).erasedAt, "the account is erased");

  // On decisions: the answer and its note stay, in both workspaces.
  for (const [row, answer, note] of [[notices.relied, "RELIED", "The customer runs it until March."], [notices.left, "NOT_ABOUT", null]]) {
    const kept = await prisma.decisionPremiseNotice.findUniqueOrThrow({ where: { id: row.id } });
    assert.deepEqual([kept.answeredById, kept.answeredByLabel, kept.answer, kept.note, kept.answeredAt], [null, "Former member", answer, note, row.answeredAt]);
  }
  const record = await api(maya.id).decision.getById({ workspaceId: here.id, decisionId: notices.relied.decisionId });
  assert.deepEqual(record.premiseNotices.map((row) => [row.answeredBy, row.answeredById, row.note]), [["Former member", null, "The customer runs it until March."]]);

  // In the register: every row is there, the same but for who did it.
  const [events, changes] = [await eventsOf(facts.sam), await changesOf(facts.sam)];
  assert.deepEqual(without(events, "actorId", "actorLabel"), without(before.events, "actorId", "actorLabel"));
  assert.ok(events.every((row) => row.actorId === null && row.actorLabel === "A curator"));
  assert.deepEqual(without(changes, "confirmedById", "correctedById"), without(before.changes, "confirmedById", "correctedById"));
  assert.ok(changes.every((row) => row.confirmedById === null && row.correctedById === null));
  const finding = await prisma.premiseFinding.findUniqueOrThrow({ where: { id: facts.sam.findingId } });
  assert.deepEqual([finding.status, finding.settledById, finding.note], ["REJECTED", null, "I looked twice."]);
  assert.deepEqual(await prisma.premise.findUniqueOrThrow({ where: { id: facts.sam.id } }), before.fact);
  assert.deepEqual(await read(), before.page);

  // Maya's part is untouched, and Sam is nowhere.
  assert.deepEqual([await eventsOf(facts.maya), await changesOf(facts.maya)], before.maya);
  const mayas = await prisma.decisionPremiseNotice.findUniqueOrThrow({ where: { id: notices.maya.id } });
  assert.deepEqual([mayas.answeredById, mayas.answeredByLabel], [maya.id, "Maya Okafor"]);
  const all = JSON.stringify([events, changes, finding, await prisma.decisionPremiseNotice.findMany({ where: { id: { in: [notices.relied.id, notices.left.id] } } })]);
  for (const trace of [sam.id, "Sam Okoro", sam.username]) assert.ok(!all.includes(trace), trace);
});
