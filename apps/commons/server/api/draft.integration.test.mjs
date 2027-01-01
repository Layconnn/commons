import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Draft a decision, row 5 (H6 TDD, test plan; FRD FR-32 to FR-35) against a
// real database, with the deterministic fake model (never Google): the
// sources per kind and their limits (a discussion's body and 200 replies
// oldest first; a message, its thread and 50 messages around it; a page's
// blocks; a selection's blocks); readers only, and private sources refused
// on free terms with the FR-30 message and never put in a prompt; every field
// cited, empty when unsupported; the draft token, and decision.create
// marking the proposal AI-assisted only with it (discussion, H3 promote and
// H4 propose-from-page paths); the cache; and the AI state refusal.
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
const { verifyDraftToken } = jiti("../ai/draft-token.ts");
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

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `draft-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `dr_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Draft Co", slug: `dr-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  return { ws, owner, ada, sam, outsider };
}

// A manager turned AI on and accepted the server's current (free) terms.
const aiOn = (t) => prisma.workspace.update({ where: { id: t.ws.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: t.owner.id, aiChangedAt: new Date() } });

const draft = (who, t, source) => api(who.id).draft.create({ workspaceId: t.ws.id, source });

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

// A discussion with replies written a second apart, oldest first.
async function discussionWithReplies(t, count, text = (index) => `Reply ${index}: we should use Postgres.`) {
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Search backend", body: "Which search backend should we use?" } });
  const start = Date.now() - count * 1000 - 60_000;
  await prisma.comment.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      discussionId: discussion.id, workspaceId: t.ws.id, authorId: index % 2 ? t.sam.id : t.owner.id, body: text(index), createdAt: new Date(start + index * 1000),
    })),
  });
  return discussion;
}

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
// with the derived content and text the document store would set.
async function page(t, who, { title, blocks, access = "WORKSPACE" }) {
  const [position] = positionsBetween(null, null, 1);
  const contentJson = { type: "doc", content: blocks.map(([blockId, text]) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text }] })) };
  return prisma.page.create({
    data: {
      workspaceId: t.ws.id, position, title, access, contentJson, plainText: blocks.map(([, text]) => text).join("\n"),
      createdById: who.id, createdByLabel: who.name, ownerId: who.id, lastEditedAt: new Date(), lastEditedById: who.id, lastEditedLabel: who.name,
    },
  });
}

const usageRows = (t) => prisma.aiUsage.findMany({ where: { workspaceId: t.ws.id, feature: "DRAFT" }, orderBy: { id: "asc" } });

test("a discussion drafts from its body and replies, oldest first, every field cited, with a token that marks the proposal AI-assisted (FR-32 to FR-35)", async () => {
  const t = await team();
  await aiOn(t);
  const discussion = await discussionWithReplies(t, 3);

  const result = await draft(t.ada, t, { kind: "discussion", id: discussion.id });
  assert.equal(result.sourceCount, 4);
  assert.equal(result.cached, false);
  // The fake model cites the first two sources: the discussion, then the oldest reply.
  assert.match(result.draft.question.text, /Search backend/);
  assert.deepEqual(result.draft.question.cites, [1]);
  assert.deepEqual(result.draft.rationale.cites, [2]);
  assert.match(result.draft.rationale.text, /Reply 0/);
  assert.equal(result.draft.type, "GENERAL");
  assert.deepEqual(result.draft.alternatives, []);
  assert.deepEqual(result.draft.disagreement, []);
  // Only cited sources are shown, with Commons-built links.
  assert.deepEqual(result.sources.map((source) => [source.n, source.type]), [[1, "discussion"], [2, "comment"]]);
  assert.ok(result.sources[1].href.startsWith(`/workspace/${t.ws.id}/discussions/${discussion.id}#comment-`));
  // The create form's fields for the type, and where Use this draft opens.
  assert.match(result.fields.rationale, /Reply 0/);
  assert.deepEqual(result.target, { kind: "discussion", discussionId: discussion.id });
  // The prompt holds the replies in order, as data, with the draft's rules.
  const prompt = lastFakePrompt();
  assert.ok(prompt.user.indexOf("Reply 0") < prompt.user.indexOf("Reply 2"));
  assert.match(prompt.system, /Never invent agreement/);
  // One usage row.
  assert.deepEqual((await usageRows(t)).map((row) => [row.outcome, row.sourceCount]), [["OK", 4]]);

  // The token is Ada's, for this discussion.
  assert.equal(verifyDraftToken(result.aiDraftToken, t.ada.id, "discussion", discussion.id), true);
  assert.equal(verifyDraftToken(result.aiDraftToken, t.sam.id, "discussion", discussion.id), false);
  const propose = (who, token) => api(who.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: discussion.id, idempotencyKey: randomUUID(), question: `${result.draft.question.text.slice(0, 180)} ${suffix().slice(0, 6)}`,
    outcome: result.draft.outcome.text, rationale: result.fields.rationale, ...(token ? { aiDraftToken: token } : {}),
  });
  const assisted = await propose(t.ada, result.aiDraftToken);
  assert.equal(assisted.aiAssisted, true);
  assert.equal((await api(t.sam.id).decision.getById({ workspaceId: t.ws.id, decisionId: assisted.id })).aiAssisted, true);
  // Someone else with Ada's token, or no token: proposed as usual, not AI-assisted.
  assert.equal((await propose(t.sam, result.aiDraftToken)).aiAssisted, false);
  assert.equal((await propose(t.ada, null)).aiAssisted, false);

  // The same source and version reuse the draft without a new request (FR-16).
  const again = await draft(t.ada, t, { kind: "discussion", id: discussion.id });
  assert.equal(again.cached, true);
  assert.equal(again.draft.question.text, result.draft.question.text);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["OK", "CACHED"]);
});

test("a discussion sends at most 200 replies, the oldest ones (FR-32)", async () => {
  const t = await team();
  await aiOn(t);
  const discussion = await discussionWithReplies(t, 205, (index) => `R${index}`);
  const result = await draft(t.sam, t, { kind: "discussion", id: discussion.id });
  assert.equal(result.sourceCount, 201);
  const prompt = lastFakePrompt().user;
  assert.ok(prompt.includes("\nR199\n"));
  assert.ok(!prompt.includes("\nR200\n"));
});

test("a message drafts from itself, its thread replies and at most 50 messages around it (FR-32)", async () => {
  const t = await team();
  await aiOn(t);
  const channel = await conversation(t, "PUBLIC_CHANNEL", [t.owner, t.ada, t.sam]);
  const base = Date.now() - 600_000;
  const row = (index, body) => ({ workspaceId: t.ws.id, conversationId: channel.id, authorId: t.sam.id, authorLabel: "Sam Okoro", body, createdAt: new Date(base + index * 1000) });
  await prisma.message.createMany({ data: Array.from({ length: 40 }, (_, index) => row(index, `Before ${index}`)) });
  const anchor = await prisma.message.create({ data: row(100, "Proposal: move search to Postgres") });
  await prisma.message.createMany({ data: Array.from({ length: 40 }, (_, index) => row(200 + index, `After ${index}`)) });
  await prisma.message.createMany({ data: [1, 2].map((n) => ({ ...row(300 + n, `Thread reply ${n}`), replyToId: anchor.id, authorId: t.owner.id, authorLabel: "Olu Owner" })) });

  const result = await draft(t.ada, t, { kind: "message", id: anchor.id });
  // The message, its 2 replies, the 25 before and the 25 after it.
  assert.equal(result.sourceCount, 53);
  assert.deepEqual(result.target, { kind: "message", conversationId: channel.id, messageId: anchor.id });
  const prompt = lastFakePrompt().user;
  for (const text of ["Proposal: move search to Postgres", "Thread reply 1", "Thread reply 2", "Before 15", "Before 39", "After 0", "After 24"]) assert.ok(prompt.includes(`\n${text}\n`), text);
  for (const text of ["Before 14", "After 25"]) assert.ok(!prompt.includes(`\n${text}\n`), text);
  // In time order.
  assert.ok(prompt.indexOf("\nBefore 39\n") < prompt.indexOf("Proposal: move search"));
  assert.ok(prompt.indexOf("Proposal: move search") < prompt.indexOf("\nAfter 0\n"));
  assert.ok(result.sources[0].href.startsWith(`/workspace/${t.ws.id}/c/${channel.id}?m=`));

  // Proposing from the message with its token marks it AI-assisted (H3 promote path).
  const decision = await api(t.ada.id).decision.create({
    workspaceId: t.ws.id, sourceMessageId: anchor.id, idempotencyKey: randomUUID(), question: "Move search to Postgres?", aiDraftToken: result.aiDraftToken,
  });
  assert.equal(decision.aiAssisted, true);
});

test("private sources are refused on free terms with the FR-30 message and never reach a prompt; non-readers get not found (FR-32, NFR-13)", async () => {
  const t = await team();
  await aiOn(t);
  const secret = `privatemarker${suffix().slice(0, 8)}`;
  const priv = await conversation(t, "PRIVATE_CHANNEL", [t.owner, t.ada]);
  const message = await send(t.ada, priv, `${secret} plan`);
  await expectCode(draft(t.ada, t, { kind: "message", id: message.id }), "FORBIDDEN", /can't read private channels, direct messages or private pages/);
  await expectCode(draft(t.sam, t, { kind: "message", id: message.id }), "NOT_FOUND");
  const dm = await conversation(t, "DIRECT", [t.ada, t.owner]);
  const direct = await send(t.ada, dm, `${secret} direct`);
  await expectCode(draft(t.ada, t, { kind: "message", id: direct.id }), "FORBIDDEN");

  const privatePage = await page(t, t.ada, { title: "Salaries", access: "PRIVATE", blocks: [["bsalary0001", `${secret} salaries`]] });
  await expectCode(draft(t.ada, t, { kind: "page", id: privatePage.id }), "FORBIDDEN", /private pages/);
  await expectCode(draft(t.sam, t, { kind: "page", id: privatePage.id }), "NOT_FOUND");
  await expectCode(draft(t.ada, t, { kind: "selection", id: privatePage.id, blockIds: ["bsalary0001"] }), "FORBIDDEN");

  // Outsiders, and items of another workspace than the one named.
  const discussion = await discussionWithReplies(t, 1);
  await expectCode(draft(t.outsider, t, { kind: "discussion", id: discussion.id }), "NOT_FOUND");
  const other = await api(t.ada.id).workspace.create({ name: "Elsewhere", slug: `dr-${suffix().slice(0, 20)}` });
  await prisma.workspace.update({ where: { id: other.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12" } });
  await expectCode(api(t.ada.id).draft.create({ workspaceId: other.id, source: { kind: "discussion", id: discussion.id } }), "NOT_FOUND");

  assert.equal(lastFakePrompt(), null);
  assert.equal((await usageRows(t)).length, 0);
});

test("a page drafts from its blocks and a selection from the selected blocks, with the block and quote the proposal keeps (FR-32, FR-34)", async () => {
  const t = await team();
  await aiOn(t);
  const doc = await page(t, t.owner, {
    title: "Search plan",
    blocks: [["bintro00001", "We compared Elasticsearch and Postgres."], ["bchoice0001", "Postgres full-text search is enough."], ["bother00001", "Unrelated note about lunch."]],
  });

  const whole = await draft(t.sam, t, { kind: "page", id: doc.id });
  assert.equal(whole.sourceCount, 3);
  assert.equal(whole.sources[0].type, "page");
  assert.equal(whole.sources[0].href, `/workspace/${t.ws.id}/pages/${doc.id}#b-bintro00001`);
  // The question and outcome cite the first block: the proposal keeps it.
  assert.deepEqual(whole.target, { kind: "page", pageId: doc.id, blockId: "bintro00001", quote: "We compared Elasticsearch and Postgres." });

  const selected = await draft(t.sam, t, { kind: "selection", id: doc.id, blockIds: ["bchoice0001", "bother00001"] });
  assert.equal(selected.sourceCount, 2);
  const prompt = lastFakePrompt().user;
  assert.ok(prompt.includes("Postgres full-text search is enough."));
  assert.ok(!prompt.includes("We compared Elasticsearch"));
  assert.deepEqual(selected.target, { kind: "page", pageId: doc.id, blockId: "bchoice0001", quote: "Postgres full-text search is enough.\nUnrelated note about lunch." });
  assert.equal(verifyDraftToken(selected.aiDraftToken, t.sam.id, "selection", doc.id), true);

  // Blocks the saved page does not have yet (the editor saves a moment later).
  await expectCode(draft(t.sam, t, { kind: "selection", id: doc.id, blockIds: ["bmissing001"] }), "BAD_REQUEST", /isn't saved yet/);

  // Proposing from the page with the selection's token (H4 propose-from-page path).
  const decision = await api(t.sam.id).decision.create({
    workspaceId: t.ws.id, sourcePageId: doc.id, sourcePageBlockId: selected.target.blockId, sourceQuote: selected.target.quote,
    idempotencyKey: randomUUID(), question: "Use Postgres full-text search?", aiDraftToken: selected.aiDraftToken,
  });
  assert.equal(decision.aiAssisted, true);
});

test("unsupported or uncited drafts come back empty; AI not ready is refused before any request (FR-1, FR-11, FR-33)", async () => {
  const t = await team();
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Lunch", body: "__ai_not_found__ where should we eat?" } });
  // AI off: refused with the state and one usage row, without calling the model.
  await expectCode(draft(t.ada, t, { kind: "discussion", id: discussion.id }), "PRECONDITION_FAILED", /AI is off in Draft Co/);
  assert.equal(lastFakePrompt(), null);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["UNAVAILABLE"]);

  await aiOn(t);
  const empty = await draft(t.ada, t, { kind: "discussion", id: discussion.id });
  assert.equal(empty.draft.question, null);
  assert.equal(empty.draft.outcome, null);
  assert.deepEqual(empty.fields, {});
  assert.deepEqual(empty.sources, []);
  assert.equal(empty.sourceCount, 1);

  const uncited = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Pricing", body: "__ai_uncited__ raise prices?" } });
  const dropped = await draft(t.ada, t, { kind: "discussion", id: uncited.id });
  assert.equal(dropped.draft.question, null);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["UNAVAILABLE", "NOT_FOUND", "NOT_FOUND"]);
});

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
