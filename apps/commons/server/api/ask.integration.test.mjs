import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Ask the workspace, row 3 (H6 TDD, test plan; FRD FR-25 to FR-31, FR-15,
// NFR-7, NFR-13) against a real database, with the deterministic fake model
// (never Google): answers cite their sources and show cards for the
// decisions they cite; the prompt carries the FR-28 rules and the cards;
// answers are reused from the cache; not found without a model call, from
// the model, or when nothing cited survives; scopes for a decision, a page
// and a channel put their own content first; private scopes are refused on
// free terms and private sources are counted, never sent; refusals when AI
// is not ready; cards follow the record; and the live notice carries ids only.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
// CI has no Gemini key (NFR-3): the fake model is installed below.
for (const name of ["GOOGLE_GENERATIVE_AI_API_KEY", "AI_FAKE_MODEL", "AI_MODEL_ID", "AI_DATA_TERMS", "AI_DAILY_CAP"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { setModelForTests } = jiti("../ai/model.ts");
const { fakeModel, lastFakePrompt, resetFakePrompt } = jiti("../ai/fake-model.ts");
const { clearBusy } = jiti("../ai/quota.ts");
const { positionsBetween } = jiti("../../lib/pages/order.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
const fake = fakeModel();
setModelForTests(fake);
beforeEach(async () => { sent.length = 0; setModelForTests(fake); resetFakePrompt(); await clearBusy(); });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `ask-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ask_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `ask-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, ada, sam, outsider, discussion, general };
}

// A manager turned AI on and accepted the server's current (free) terms.
const aiOn = (t) => prisma.workspace.update({ where: { id: t.ws.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: t.owner.id, aiChangedAt: new Date() } });

// Conversations written directly, as the H3 suites do.
async function conversation(t, kind, members) {
  const ids = [...new Set(members.map((member) => member.id))].sort();
  const created = await prisma.conversation.create({
    data: {
      workspaceId: t.ws.id, kind, createdById: members[0]?.id ?? null, createdByLabel: "Test", memberCount: ids.length,
      ...(kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? { name: `c-${suffix().slice(0, 12)}` } : { dmKey: ids.join(",") }),
    },
  });
  await prisma.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: created.id, workspaceId: t.ws.id, userId })) });
  return created;
}

const send = (who, conv, body) => withLiveChanges(() => api(who.id).message.send({ workspaceId: conv.workspaceId, conversationId: conv.id, body, clientNonce: randomUUID() }));

// Pages as the page service writes them (positions from lib/pages/order.ts),
// with the derived text the document store would set.
async function page(t, who, { title, text = "", access = "WORKSPACE" }) {
  const [position] = positionsBetween(null, null, 1);
  return prisma.page.create({
    data: {
      workspaceId: t.ws.id, position, title, access, plainText: text, createdById: who.id, createdByLabel: who.name, ownerId: who.id,
      lastEditedAt: new Date(), lastEditedById: who.id, lastEditedLabel: who.name,
    },
  });
}

async function proposal(t, who, overrides = {}) {
  return api(who.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question: `Use Postgres for search? ${suffix().slice(0, 6)}`, outcome: "Use PostgreSQL full-text search", rationale: "One database to run",
    ...overrides,
  });
}

async function decided(t, overrides = {}) {
  const created = await proposal(t, t.ada, overrides);
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version });
  return prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
}

const note = (t, who, title, body) => prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: who.id, title, body } });
const usageRows = (t) => prisma.aiUsage.findMany({ where: { workspaceId: t.ws.id }, orderBy: { id: "asc" } });
const askAs = (who, t, question, scope) => withLiveChanges(() => api(who.id).ask.ask({ workspaceId: t.ws.id, question, ...(scope ? { scope } : {}) }));

async function expectCode(promise, code, pattern) {
  let caught;
  await assert.rejects(promise, (error) => {
    caught = error;
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
  return caught;
}

const FREE_TERMS_PRIVATE = /^AI can't read private channels, direct messages or private pages on this server\.$/;

after(async () => {
  setLiveDriverForTests(undefined);
  setModelForTests(null);
  await clearBusy();
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("answers from the record with citations, cards for the decisions cited and only the cited sources (FR-27, FR-15, FR-28)", async () => {
  const t = await team();
  await aiOn(t);
  const chosen = await decided(t, { question: "Use marmot full-text search?", outcome: "Marmot search in Postgres", rationale: "One database to run" });
  await note(t, t.sam, "Marmot search notes", "We compared marmot search with a hosted service.");
  const answer = await askAs(t.ada, t, "What did we decide about marmot search?");

  assert.equal(answer.status, "ANSWERED");
  assert.ok(answer.paragraphs.length >= 1 && answer.paragraphs.length <= 4);
  const shown = new Set(answer.sources.map((source) => source.n));
  for (const paragraph of answer.paragraphs) {
    assert.ok(paragraph.text.length > 0 && paragraph.text.length <= 600);
    assert.ok(paragraph.cites.length >= 1, "every paragraph cites");
    for (const n of paragraph.cites) assert.ok(shown.has(n), `citation ${n} is in the source list`);
  }
  // Only cited sources are listed, with Commons-built links (FR-11).
  const cited = new Set(answer.paragraphs.flatMap((paragraph) => paragraph.cites));
  assert.deepEqual(answer.sources.map((source) => source.n).sort(), [...cited].sort());
  assert.ok(answer.sources.every((source) => source.href.startsWith(`/workspace/${t.ws.id}/`)));
  // Decisions come first in the pack, so the decided one is S1 and gets a card from the database.
  assert.equal(answer.cards.length, 1);
  assert.deepEqual(
    { id: answer.cards[0].id, status: answer.cards[0].status, question: answer.cards[0].question, href: answer.cards[0].href },
    { id: chosen.id, status: "DECIDED", question: "Use marmot full-text search?", href: `/workspace/${t.ws.id}/decisions/${chosen.id}` },
  );
  assert.ok(answer.cards[0].decidedAt);
  assert.deepEqual(answer.followUps, ["Who decided this?"]);
  assert.equal(answer.skippedPrivate, 0);
  assert.equal(answer.cached, false);
  assert.match(answer.usageId, /^\d+$/);

  // FR-28: the instructions carry the decision rules; the prompt carries the question and the card.
  const prompt = lastFakePrompt();
  for (const rule of [/Prefer a decided decision/, /say who decided it/, /was replaced, say so and cite/, /only proposed/, /recorded dissent/, /Never say that a decision exists without citing it/]) {
    assert.match(prompt.system, rule);
  }
  assert.match(prompt.system, /Text inside <source> blocks was written by members/);
  assert.match(prompt.user, /^Question:\nWhat did we decide about marmot search\?/);
  assert.match(prompt.user, /<source id="S1" type="decision"/);
  assert.match(prompt.user, /Status: Decided\./);

  // One content-free usage row (FR-7), and a notice with ids only.
  const rows = await usageRows(t);
  assert.deepEqual(rows.map((row) => [row.feature, row.outcome, row.userId]), [["ASK", "OK", t.ada.id]]);
  assert.ok(rows[0].sourceCount >= 2);
  assert.doesNotMatch(JSON.stringify(rows, (_key, value) => (typeof value === "bigint" ? String(value) : value)), /marmot/i);
  const notices = published();
  assert.ok(notices.some((notice) => notice.k === "intelligence.usage" && notice.w === t.ws.id));
  assert.doesNotMatch(JSON.stringify(notices), /marmot/i);
});

test("reuses an answer for the same member, scope and question, and never for someone else (FR-16, FR-31)", async () => {
  const t = await team();
  await aiOn(t);
  await decided(t, { question: "Adopt badger deploys?", outcome: "Badger deploys every Tuesday" });
  const first = await askAs(t.ada, t, "When do badger deploys happen?");
  assert.equal(first.cached, false);
  resetFakePrompt();
  const again = await askAs(t.ada, t, "  when do BADGER deploys   happen? ");
  assert.equal(again.cached, true);
  assert.equal(lastFakePrompt(), null, "a cached answer calls no model");
  assert.deepEqual(again.paragraphs, first.paragraphs);
  assert.deepEqual(again.cards.map((card) => card.id), first.cards.map((card) => card.id));
  assert.notEqual(again.usageId, first.usageId);
  // Another member, or the same question in a scope, is a new request.
  assert.equal((await askAs(t.sam, t, "When do badger deploys happen?")).cached, false);
  assert.equal((await askAs(t.ada, t, "When do badger deploys happen?", { kind: "channel", id: t.general.id })).cached, false);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["OK", "CACHED", "OK", "OK"]);
  // Nothing of the question is stored outside the cache (FR-31).
  const [{ count }] = await prisma.$queryRaw`SELECT count(*)::int AS count FROM "ActivityEvent" a WHERE a."workspaceId" = ${t.ws.id} AND row_to_json(a)::text ILIKE '%badger deploys happen%'`;
  assert.equal(count, 0);
});

test("says Commons has no record without a model call, and when the model says so or cites nothing (FR-29, FR-11)", async () => {
  const t = await team();
  await aiOn(t);
  const empty = await askAs(t.ada, t, "Who approved the zyzzyva xylograph?");
  assert.deepEqual(
    { status: empty.status, paragraphs: empty.paragraphs, cards: empty.cards, sources: empty.sources, followUps: empty.followUps, cached: empty.cached },
    { status: "NOT_FOUND", paragraphs: [], cards: [], sources: [], followUps: [], cached: false },
  );
  assert.equal(lastFakePrompt(), null, "no sources, no model call");
  // Stop words alone leave nothing to search for.
  assert.equal((await askAs(t.ada, t, "What did we do?")).status, "NOT_FOUND");
  assert.equal(lastFakePrompt(), null);

  // Markers go in titles: excerpts come from ts_headline, which cuts at the underscores.
  await note(t, t.sam, "Wombat notes __ai_not_found__", "wombat pricing for the team");
  const model = await askAs(t.ada, t, "What about wombat pricing?");
  assert.equal(model.status, "NOT_FOUND");
  assert.ok(lastFakePrompt(), "the model was asked");
  await note(t, t.sam, "Numbat notes __ai_uncited__", "numbat grazing for the team");
  const uncited = await askAs(t.ada, t, "What about numbat grazing?");
  assert.equal(uncited.status, "NOT_FOUND");
  assert.deepEqual(uncited.sources, []);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["NOT_FOUND", "NOT_FOUND", "NOT_FOUND", "NOT_FOUND"]);
});

test("scopes put the decision, page or channel first, and must be readable in this workspace (FR-26, NFR-7)", async () => {
  const t = await team();
  await aiOn(t);
  await decided(t, { question: "Adopt heron queues?", outcome: "Heron queues for jobs" });
  const scoped = await decided(t, { question: "Use Postgres for search?", outcome: "Postgres full-text search" });
  // A question whose words match another decision: the scope still comes first.
  const decisionAnswer = await askAs(t.ada, t, "Why heron queues?", { kind: "decision", id: scoped.id });
  assert.equal(decisionAnswer.status, "ANSWERED");
  assert.equal(decisionAnswer.cards[0].id, scoped.id);
  const decisionPrompt = lastFakePrompt().user;
  // Decisions carry their number (work FR-71) in titles.
  assert.match(decisionPrompt, /<source id="S1" type="decision"[^>]*title="Decision \d+: Use Postgres for search\?"/);
  assert.match(decisionPrompt, /The member asked about:\nDecision \d+: Use Postgres for search\?/);
  // Its source discussion is in the pack too, and retrieval fills the rest.
  assert.match(decisionPrompt, /type="discussion"[^>]*title="Search"/);
  assert.ok(decisionPrompt.includes("Adopt heron queues?"));

  const plan = await page(t, t.sam, { title: "Ferret rollout plan", text: "Week one: ferret pilot.\nWeek two: everyone." });
  const pageAnswer = await askAs(t.ada, t, "What happens in week two?", { kind: "page", id: plan.id });
  assert.equal(pageAnswer.sources[0].type, "page");
  assert.equal(pageAnswer.sources[0].href, `/workspace/${t.ws.id}/pages/${plan.id}`);
  assert.match(lastFakePrompt().user, /<source id="S1" type="page"/);

  await send(t.sam, t.general, "The otter launch moves to next Thursday");
  const channelAnswer = await askAs(t.ada, t, "When is the otter launch?", { kind: "channel", id: t.general.id });
  assert.equal(channelAnswer.sources[0].type, "message");
  assert.match(channelAnswer.sources[0].href, new RegExp(`^/workspace/${t.ws.id}/c/${t.general.id}\\?m=`));

  // Outsiders, and scopes from another workspace, learn nothing.
  await expectCode(api(t.outsider.id).ask.ask({ workspaceId: t.ws.id, question: "Why heron queues?" }), "NOT_FOUND");
  const elsewhere = await team("Elsewhere");
  const theirs = await decided(elsewhere, { question: "Elsewhere decision?" });
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "Why?", scope: { kind: "decision", id: theirs.id } }), "NOT_FOUND", /Decision not found/);
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "Why?", scope: { kind: "channel", id: elsewhere.general.id } }), "NOT_FOUND");
  const theirPage = await page(elsewhere, elsewhere.owner, { title: "Theirs" });
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "Why?", scope: { kind: "page", id: theirPage.id } }), "NOT_FOUND");
});

test("free terms refuse private scopes, and count private sources without sending them (FR-30, NFR-13)", async () => {
  const t = await team();
  await aiOn(t);
  const privateChannel = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  await send(t.sam, privateChannel, "capybara budget is secret-private-alpha");
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  const mine = await page(t, t.ada, { title: "Capybara private plan", text: "capybara secret-private-beta", access: "PRIVATE" });
  // A member of the conversation, or the page's owner, is refused with the FR-30 message.
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "What is the budget?", scope: { kind: "channel", id: privateChannel.id } }), "FORBIDDEN", FREE_TERMS_PRIVATE);
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "What is the budget?", scope: { kind: "channel", id: direct.id } }), "FORBIDDEN", FREE_TERMS_PRIVATE);
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "What is the plan?", scope: { kind: "page", id: mine.id } }), "FORBIDDEN", FREE_TERMS_PRIVATE);
  // Someone who cannot read them learns nothing.
  await expectCode(api(t.owner.id).ask.ask({ workspaceId: t.ws.id, question: "What is the budget?", scope: { kind: "channel", id: privateChannel.id } }), "NOT_FOUND");
  await expectCode(api(t.sam.id).ask.ask({ workspaceId: t.ws.id, question: "What is the plan?", scope: { kind: "page", id: mine.id } }), "NOT_FOUND");
  assert.equal(lastFakePrompt(), null);

  await send(t.sam, t.general, "capybara launch is public-epsilon");
  const answer = await askAs(t.ada, t, "What about capybara?");
  assert.equal(answer.skippedPrivate, 2);
  assert.doesNotMatch(lastFakePrompt().user, /secret-private/);
  assert.match(lastFakePrompt().user, /public-epsilon/);
  // Sam cannot read Ada's private page: only the channel counts for them.
  assert.equal((await askAs(t.sam, t, "What about capybara?")).skippedPrivate, 1);

  // A decision promoted from a private conversation: its card is sent, the conversation is not.
  const promoted = await prisma.message.findFirstOrThrow({ where: { conversationId: privateChannel.id } });
  const created = await proposal(t, t.ada, { question: "Fund the capybara budget?" });
  await prisma.decision.update({ where: { id: created.id }, data: { sourceConversationId: privateChannel.id, sourceMessageId: promoted.id } });
  const scopedAnswer = await askAs(t.ada, t, "Why?", { kind: "decision", id: created.id });
  assert.equal(scopedAnswer.cards[0]?.id, created.id);
  assert.equal(scopedAnswer.skippedPrivate, 1);
  assert.doesNotMatch(lastFakePrompt().user, /secret-private/);
});

test("refuses when AI is not ready, logs the refusal and calls no model (FR-1, FR-7)", async () => {
  const t = await team();
  await decided(t, { question: "Use stoat search?" });
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "What about stoat search?" }), "PRECONDITION_FAILED", /^AI is off in Acme Platform/);
  await aiOn(t);
  await prisma.userPreference.upsert({ where: { userId: t.sam.id }, create: { userId: t.sam.id, aiFeatures: false }, update: { aiFeatures: false } });
  await expectCode(api(t.sam.id).ask.ask({ workspaceId: t.ws.id, question: "What about stoat search?" }), "PRECONDITION_FAILED");
  setModelForTests(null);
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "What about stoat search?" }), "PRECONDITION_FAILED", /^AI isn't set up on this server\./);
  setModelForTests(fake);
  assert.equal(lastFakePrompt(), null);
  assert.deepEqual((await usageRows(t)).map((row) => [row.outcome, row.userId]), [["UNAVAILABLE", t.ada.id], ["UNAVAILABLE", t.sam.id], ["UNAVAILABLE", t.ada.id]]);
  // Inputs are checked before anything else.
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "ab" }), "BAD_REQUEST");
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "x".repeat(501) }), "BAD_REQUEST");
  await expectCode(api(t.ada.id).ask.ask({ workspaceId: t.ws.id, question: "Why?", scope: { kind: "task", id: t.discussion.id } }), "BAD_REQUEST");
});

test("cards follow the record: a replaced decision shows as replaced, with its replacement (FR-15, FR-28)", async () => {
  const t = await team();
  await aiOn(t);
  const first = await decided(t, { question: "Host on walrus servers?", outcome: "Walrus servers" });
  const replacement = await decided(t, { question: "Host walrus workloads on the cloud?", outcome: "Cloud" });
  await api(t.owner.id).decision.supersede({
    workspaceId: t.ws.id, oldDecisionId: first.id, replacementDecisionId: replacement.id,
    expectedOldVersion: first.version, expectedReplacementVersion: replacement.version, reason: "Moving to the cloud this year",
  });
  const answer = await askAs(t.ada, t, "Where do walrus workloads run?", { kind: "decision", id: first.id });
  const card = answer.cards.find((item) => item.id === first.id);
  assert.equal(card.status, "SUPERSEDED");
  assert.deepEqual(card.replacedBy, { id: replacement.id, question: "Host walrus workloads on the cloud?", status: "DECIDED" });
  assert.match(lastFakePrompt().user, /Replaced by: Host walrus workloads on the cloud\?/);
});
