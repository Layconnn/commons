import assert from "node:assert/strict";
import test, { after } from "node:test";

import createJiti from "jiti";

// Public Premises, row A4, without a database: who is a curator, what the
// inputs accept, and the live kinds (FR-17, FR-21, FR-25, FR-29, FR-30, FR-60).
process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://unused:unused@localhost:5432/unused";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { env } = jiti("../env.ts");
const { curatorIds, curatorState, emitCuratorChange, parseCurators } = jiti("./curator.ts");
const { refusePremiseFields } = jiti("./writing.ts");
const { redis } = jiti("../cache/redis.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { noticeFromActivity } = jiti("../live/fromActivity.ts");
const { ABOUT_YOU } = jiti("../services/notification.preferences.ts");
const { LIVE_RULES } = jiti("../../lib/live/rules.ts");
const validators = "../../../../packages/validators/src";
const { LIVE_KINDS, liveNoticeSchema } = jiti(`${validators}/live.ts`);
const { NOTIFICATION_KINDS } = jiti(`${validators}/preferences.ts`);
const { createDecisionInputSchema, editDecisionInputSchema, setAssumptionsInputSchema } = jiti(`${validators}/decision.ts`);
const premise = jiti(`${validators}/premise.ts`);

const A = `c${"a".repeat(24)}`;
const B = `c${"b".repeat(24)}`;
after(() => { setLiveDriverForTests(undefined); redis.disconnect(); });

test("PREMISE_CURATORS: unset, empty or malformed means nobody", (t) => {
  t.mock.method(console, "error", () => undefined);
  for (const value of [undefined, "", "  ", ",", " , ,"]) assert.equal(parseCurators(value).size, 0, String(value));
  // One bad entry makes the whole list untrusted, wherever it stands.
  for (const bad of ["*", "all", "true", "owner@example.com", "creator@example.com", `${A};${B}`, `${A} ${B}`, `"${A}"`, A.toUpperCase(), A.slice(0, -1), `${A}x`]) {
    assert.equal(parseCurators(bad).size, 0, bad);
    assert.equal(parseCurators(`${B},${bad}`).size, 0, `${B},${bad}`);
  }
  assert.deepEqual([...parseCurators(A)], [A]);
  assert.deepEqual([...parseCurators(` ${A} ,\n${B},`)], [A, B]);
});

test("the list follows the environment, and an account that is not in it is never looked up", async () => {
  env.PREMISE_CURATORS = undefined;
  assert.equal(curatorIds().size, 0);
  // No database is reachable here, so an answer means that none was asked.
  assert.equal(await curatorState(A), "none");
  env.PREMISE_CURATORS = A;
  assert.ok(curatorIds().has(A));
  assert.equal(await curatorState(B), "none");
  env.PREMISE_CURATORS = undefined;
  assert.equal(curatorIds().size, 0);
});

test("a curator's notice goes to each curator alone and names no workspace", async () => {
  const sent = [];
  setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined, publishDoc: async () => undefined });
  env.PREMISE_CURATORS = `${A},${B}`;
  await withLiveChanges(async () => { emitCuratorChange({ findingId: "f1", by: A }); });
  env.PREMISE_CURATORS = undefined;
  await withLiveChanges(async () => { emitCuratorChange(); });
  assert.deepEqual(sent.map((batch) => batch.channel).sort(), [`user:${A}`, `user:${B}`]);
  for (const notice of sent.flatMap((batch) => batch.notices)) {
    assert.equal(notice.k, "premise.curator");
    assert.equal(notice.w, undefined);
    assert.equal(notice.x, "f1");
  }
});

test("new kinds: notices validate, have rules, and reach the person concerned", () => {
  for (const k of ["decision.reopened", "decision.kept", "premise.curator"]) {
    assert.ok(LIVE_KINDS.includes(k), k);
    assert.ok(LIVE_RULES[k].length, k);
  }
  assert.ok(liveNoticeSchema.safeParse({ k: "premise.curator", u: A, s: "p", x: "f1", at: 1 }).success);
  const activity = (kind) => noticeFromActivity({ workspaceId: "w", actorUserId: null, kind, subjectType: "DECISION", subjectId: "d" });
  assert.deepEqual([activity("DECISION_REOPENED").k, activity("DECISION_KEPT").k], ["decision.reopened", "decision.kept"]);
  // Commons reopens: no `by`, so every open tab announces it.
  assert.equal(activity("DECISION_REOPENED").by, undefined);
  for (const kind of ["DECISION_REOPENED", "DECISION_REOPENING_CORRECTED"]) {
    assert.ok(NOTIFICATION_KINDS.includes(kind) && ABOUT_YOU.has(kind), kind);
  }
});

const create = (extra) => createDecisionInputSchema.safeParse({ workspaceId: A, sourceDiscussionId: B, question: "Which runtime?", idempotencyKey: "12345678", ...extra });

test("reasons and answers on a proposal (FR-57, FR-60, FR-62)", () => {
  assert.ok(create({}).success);
  assert.ok(create({ reasons: [], premiseAnswers: [] }).success);
  const sent = create({ reasons: [{ text: " Node 20 gets security fixes ", premise: 60, relyNote: "They only run Node 20." }, { text: "We know it" }], premiseAnswers: [{ number: 31, answer: "NOT_ABOUT" }, { number: 47, answer: "RELIED", note: "Until March." }] });
  assert.ok(sent.success);
  assert.equal(sent.data.reasons[0].text, "Node 20 gets security fixes");

  const reasons = (list) => create({ reasons: list }).success;
  assert.ok(!reasons([{ text: "x".repeat(301) }]));
  assert.ok(!reasons([{ text: "  " }]));
  assert.ok(!reasons(Array.from({ length: 11 }, () => ({ text: "x" }))));
  assert.ok(!reasons([{ text: "a", premise: 60 }, { text: "b", premise: 60 }]), "a premise is linked once");
  assert.ok(!reasons([{ text: "a", relyNote: "why" }]), "a note needs its premise");
  assert.ok(!reasons([{ text: "a", state: "HOLDING" }]), "a state is never sent");
  for (const number of [0, -1, 1.5, "60"]) assert.ok(!reasons([{ text: "a", premise: number }]), String(number));

  const answers = (list) => create({ premiseAnswers: list }).success;
  assert.ok(!answers([{ number: 60, answer: "RELIED" }]), "relying needs a note");
  assert.ok(!answers([{ number: 60, answer: "RELIED", note: " " }]));
  assert.ok(!answers([{ number: 60, answer: "RELIED", note: "x".repeat(501) }]));
  assert.ok(answers([{ number: 60, answer: "RELIED", note: "x".repeat(500) }]));
  assert.ok(!answers([{ number: 60, answer: "NOT_ABOUT", note: "x" }]));
  assert.ok(!answers([{ number: 60, answer: "NOT_ABOUT" }, { number: 60, answer: "NOT_ABOUT" }]));
});

test("reasons on an edit keep their ids; a linked assumption is listed once", () => {
  const target = { workspaceId: A, decisionId: B, expectedVersion: 1 };
  assert.ok(editDecisionInputSchema.safeParse({ ...target, reasons: [{ id: A, text: "Kept" }, { text: "New", premise: 60 }] }).success);
  assert.ok(editDecisionInputSchema.safeParse({ ...target, premiseAnswers: [{ number: 60, answer: "NOT_ABOUT" }] }).success);
  const set = (assumptions) => setAssumptionsInputSchema.safeParse({ ...target, assumptions });
  assert.equal(set([{ text: "a", premise: null }]).data.assumptions[0].premise, null);
  assert.ok(!set([{ text: "a", premise: 60 }, { text: "b", premise: 60 }]).success);
});

test("until they are saved, reasons and answers are refused, never dropped", () => {
  refusePremiseFields({});
  refusePremiseFields({ reasons: [], premiseAnswers: [] });
  refusePremiseFields({ assumptions: [{ premise: null }, {}] });
  for (const input of [{ reasons: [{ text: "a" }] }, { premiseAnswers: [{ number: 1, answer: "NOT_ABOUT" }] }, { assumptions: [{ premise: 60 }] }]) {
    assert.throws(() => refusePremiseFields(input), { code: "SERVICE_UNAVAILABLE" });
  }
});

test("the curator's inputs (FR-21, FR-25, FR-27)", () => {
  const change = { findingId: A, changedOn: "2026-04-30", summary: "Node 20 reached its end of life.", sourceUrl: "https://nodejs.org/" };
  const confirm = (extra) => premise.confirmFindingInputSchema.safeParse({ ...change, ...extra }).success;
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  assert.ok(confirm({}));
  assert.ok(confirm({ changedOn: day(0) }));
  for (const extra of [{ changedOn: day(2) }, { changedOn: "2026-02-30" }, { changedOn: "" }, { summary: " " }, { sourceUrl: "http://nodejs.org/" }, { sourceUrl: "javascript:alert(1)" }, { sourceUrl: "" }]) {
    assert.ok(!confirm(extra), JSON.stringify(extra));
  }
  const correct = (reason) => premise.correctChangeInputSchema.safeParse({ changeId: A, reason }).success;
  assert.ok(!correct("Too short"));
  assert.ok(correct(premise.UNDO_REASON));
  assert.ok(!premise.publishPremiseInputSchema.safeParse({ number: 31 }).success, "publishing names the text that was read");
  const link = (extra) => premise.linkPremiseInputSchema.safeParse({ workspaceId: A, decisionId: B, expectedVersion: 1, number: 31, ...extra }).success;
  assert.ok(link({ text: "Redis is BSD licensed" }) && link({ assumptionId: A, reopen: false }));
  assert.ok(!link({}) && !link({ text: "x", assumptionId: A }));
});
