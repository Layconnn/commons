import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Polls (real time TDD, test plan; FRD F10, FR-35 to FR-40, FR-64, FR-66,
// NFR-6) against a real database: limits and places, single and multiple
// choice, changing and removing a vote, closed polls refusing votes,
// anonymity for everyone (managers included), closing once (by hand, by time
// and concurrently), converting once with the outcome and alternatives,
// discussion polls, and private polls never reaching a workspace channel.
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
const { setQStashPublisherForTests } = jiti("../realtime/qstash.ts");
const { pollService } = jiti("../services/poll.service.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notification events are recorded, not queued.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options.jobId }; };
setQStashPublisherForTests(null);

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
beforeEach(() => { sent.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `poll-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `poll_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, admin, ada, sam, lin, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Lin Chen", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Polls", slug: `poll-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  for (const member of [ada, sam, lin]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: member.id, role: "MEMBER" });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, admin, ada, sam, lin, outsider, general };
}

// Conversations written directly: rows 2 to 4 build the services that create them.
async function conversation(t, kind, members, extra = {}) {
  const ids = [...new Set(members.map((member) => member.id))].sort();
  const created = await prisma.conversation.create({
    data: {
      workspaceId: t.ws.id, kind, createdById: members[0]?.id ?? null, createdByLabel: "Test", memberCount: ids.length,
      ...(kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? { name: `c-${suffix().slice(0, 12)}` } : { dmKey: ids.join(",") }),
      ...extra,
    },
  });
  if (ids.length) await prisma.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: created.id, workspaceId: t.ws.id, userId })) });
  return created;
}

const create = (t, who, place, overrides = {}) => api(who.id).poll.create({
  workspaceId: t.ws.id, ...place, question: "Ship on Friday?", options: ["Yes", "No", "Next week"], clientNonce: randomUUID(), ...overrides,
});

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const optionId = (poll, label) => poll.options.find((option) => option.label === label).id;
const counts = (poll) => poll.options.map((option) => [option.label, option.votes, option.percent]);

after(async () => {
  setLiveDriverForTests(undefined);
  setQStashPublisherForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-35: creating
// ---------------------------------------------------------------------------

test("a participant posts a poll as a message in a channel; its event and notice reach the workspace", async () => {
  const t = await team();
  const poll = await create(t, t.ada, { conversationId: t.general.id });
  assert.equal(poll.question, "Ship on Friday?");
  assert.deepEqual(poll.options.map((option) => [option.position, option.label]), [[0, "Yes"], [1, "No"], [2, "Next week"]]);
  assert.deepEqual(poll.can, { vote: true, close: true, convert: true });
  const card = await prisma.message.findUniqueOrThrow({ where: { id: poll.messageId } });
  assert.equal(card.kind, "POLL");
  assert.equal(card.body, "Ship on Friday?");
  assert.equal(card.conversationId, t.general.id);
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: t.general.id } });
  assert.equal(conv.lastMessageAt.getTime(), card.createdAt.getTime());
  const events = await prisma.activityEvent.findMany({ where: { subjectId: poll.id } });
  assert.deepEqual(events.map((event) => [event.kind, event.summary.conversationId, event.summary.channel]), [["POLL_CREATED", t.general.id, "general"]]);
  const notices = published();
  assert.ok(notices.some((notice) => notice.k === "message.created" && notice.c === card.id && notice.channel === `ws:${t.ws.id}`));
  // The message's notifications are planned off the request.
  assert.ok(queued.some((event) => event.kind === "message_created" && event.messageId === card.id));
  // Another member sees it, with nothing to close or convert.
  const seen = await api(t.sam.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id });
  assert.deepEqual(seen.can, { vote: true, close: false, convert: false });
});

test("limits: options, lengths, closing times, places and who may post", async () => {
  const t = await team();
  const place = { conversationId: t.general.id };
  await expectCode(create(t, t.ada, place, { options: ["Only one"] }), "BAD_REQUEST");
  await expectCode(create(t, t.ada, place, { options: Array.from({ length: 11 }, (_, index) => `Option ${index}`) }), "BAD_REQUEST");
  await expectCode(create(t, t.ada, place, { options: ["Yes", "YES"] }), "BAD_REQUEST");
  await expectCode(create(t, t.ada, place, { options: ["Yes", "x".repeat(121)] }), "BAD_REQUEST");
  await expectCode(create(t, t.ada, place, { question: "x".repeat(301) }), "BAD_REQUEST");
  await expectCode(create(t, t.ada, place, { closesAt: new Date(Date.now() + 60_000) }), "BAD_REQUEST");
  await expectCode(create(t, t.ada, place, { closesAt: new Date(Date.now() + 31 * 24 * 60 * 60 * 1000) }), "BAD_REQUEST");
  // Exactly one place.
  await expectCode(create(t, t.ada, {}), "BAD_REQUEST");
  const ten = await create(t, t.ada, place, { options: Array.from({ length: 10 }, (_, index) => `Option ${index}`), closesAt: new Date(Date.now() + 60 * 60 * 1000) });
  assert.equal(ten.options.length, 10);
  assert.ok(ten.closesAt);

  // A public channel's non-participant reads but cannot post; a private one is not found.
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  await expectCode(create(t, t.sam, { conversationId: open.id }), "FORBIDDEN");
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada]);
  await expectCode(create(t, t.owner, { conversationId: closed.id }), "NOT_FOUND");
  await expectCode(create(t, t.outsider, { conversationId: t.general.id }), "NOT_FOUND");
  // Archived channels refuse polls (FR-7).
  const archived = await conversation(t, "PUBLIC_CHANNEL", [t.ada], { archivedAt: new Date() });
  await expectCode(create(t, t.ada, { conversationId: archived.id }), "FORBIDDEN");
});

test("a retried create with the same nonce posts one poll", async () => {
  const t = await team();
  const clientNonce = randomUUID();
  const first = await create(t, t.ada, { conversationId: t.general.id }, { clientNonce });
  const again = await create(t, t.ada, { conversationId: t.general.id }, { clientNonce });
  assert.equal(again.id, first.id);
  assert.equal(await prisma.poll.count({ where: { conversationId: t.general.id } }), 1);
});

// ---------------------------------------------------------------------------
// FR-36, FR-37: voting and results
// ---------------------------------------------------------------------------

test("single choice: vote, change and remove; counts and shares follow; refused choices", async () => {
  const t = await team();
  const poll = await create(t, t.ada, { conversationId: t.general.id });
  const other = await create(t, t.ada, { conversationId: t.general.id }, { question: "Other?" });
  await api(t.ada.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] });
  await api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] });
  let view = await api(t.lin.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "No")] });
  assert.equal(view.voterCount, 3);
  assert.deepEqual(counts(view), [["Yes", 2, 67], ["No", 1, 33], ["Next week", 0, 0]]);
  assert.deepEqual(view.options.map((option) => option.mine), [false, true, false]);
  assert.deepEqual(view.options[0].voters.map((voter) => voter.label).sort(), ["Ada Lovelace", "Sam Okoro"]);
  // Changing moves the vote; an empty set removes it.
  view = await api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Next week")] });
  assert.deepEqual(counts(view), [["Yes", 1, 33], ["No", 1, 33], ["Next week", 1, 33]]);
  view = await api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [] });
  assert.equal(view.voterCount, 2);
  assert.equal(await prisma.pollVote.count({ where: { pollId: poll.id, userId: t.sam.id } }), 0);
  // One option only, and only this poll's options.
  await expectCode(api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes"), optionId(poll, "No")] }), "BAD_REQUEST");
  await expectCode(api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(other, "Yes")] }), "BAD_REQUEST");
  // A vote is a live change to the card, without an activity event.
  assert.ok(published().some((notice) => notice.k === "poll.changed" && notice.p === poll.id && notice.channel === `ws:${t.ws.id}`));
  assert.deepEqual((await prisma.activityEvent.findMany({ where: { subjectId: poll.id } })).map((event) => event.kind), ["POLL_CREATED"]);
});

test("multiple choice: several options per person, shares of voters", async () => {
  const t = await team();
  const poll = await create(t, t.ada, { conversationId: t.general.id }, { multiple: true });
  await api(t.ada.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes"), optionId(poll, "No")] });
  const view = await api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] });
  assert.equal(view.voterCount, 2);
  assert.deepEqual(counts(view), [["Yes", 2, 100], ["No", 1, 50], ["Next week", 0, 0]]);
  // Replacing the set keeps what stays and drops what goes.
  const changed = await api(t.ada.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "No"), optionId(poll, "Next week")] });
  assert.deepEqual(counts(changed), [["Yes", 1, 50], ["No", 1, 50], ["Next week", 1, 50]]);
});

test("anonymous polls never return who voted, to anyone, managers included", async () => {
  const t = await team();
  const poll = await create(t, t.ada, { conversationId: t.general.id }, { anonymous: true });
  await api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "No")] });
  for (const viewer of [t.ada, t.owner, t.admin, t.lin]) {
    const view = await api(viewer.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id });
    assert.ok(view.options.every((option) => option.voters.length === 0), `${viewer.name} must not see voters`);
    assert.equal(view.options[1].votes, 1);
    assert.equal(JSON.stringify(view).includes(t.sam.id), false);
  }
  // The voter still sees their own choice.
  assert.equal((await api(t.sam.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id })).options[1].mine, true);
});

test("readers of a public channel see results; only participants vote; private polls stay hidden", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const poll = await create(t, t.ada, { conversationId: open.id });
  const seen = await api(t.sam.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id });
  assert.equal(seen.can.vote, false);
  await expectCode(api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] }), "FORBIDDEN");
  const secret = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const hidden = await create(t, t.ada, { conversationId: secret.id });
  await expectCode(api(t.owner.id).poll.get({ workspaceId: t.ws.id, pollId: hidden.id }), "NOT_FOUND");
  await expectCode(api(t.owner.id).poll.vote({ workspaceId: t.ws.id, pollId: hidden.id, optionIds: [] }), "NOT_FOUND");
  await expectCode(api(t.owner.id).poll.close({ workspaceId: t.ws.id, pollId: hidden.id }), "NOT_FOUND");
  await expectCode(api(t.owner.id).poll.convertDraft({ workspaceId: t.ws.id, pollId: hidden.id }), "NOT_FOUND");
  // Another workspace's id is not found either.
  const elsewhere = await team();
  await expectCode(api(elsewhere.owner.id).poll.get({ workspaceId: elsewhere.ws.id, pollId: poll.id }), "NOT_FOUND");
});

test("private polls: no activity, and every notice goes only to participants' own channels", async () => {
  const t = await team();
  const group = await conversation(t, "GROUP", [t.ada, t.sam, t.lin]);
  sent.length = 0;
  const poll = await create(t, t.ada, { conversationId: group.id });
  await api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] });
  await api(t.ada.id).poll.close({ workspaceId: t.ws.id, pollId: poll.id });
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: poll.id } }), 0);
  const notices = published().filter((notice) => notice.t === group.id || notice.p === poll.id);
  assert.ok(notices.some((notice) => notice.k === "message.created"));
  assert.ok(notices.filter((notice) => notice.k === "poll.changed").length >= 2);
  assert.ok(notices.every((notice) => notice.channel.startsWith("user:") && notice.s === "p"), "never on a ws: channel");
  assert.deepEqual([...new Set(notices.map((notice) => notice.channel))].sort(), [t.ada.id, t.sam.id, t.lin.id].map((id) => `user:${id}`).sort());
});

// ---------------------------------------------------------------------------
// FR-38: closing
// ---------------------------------------------------------------------------

test("the creator or a manager closes a poll, once; closed polls refuse votes", async () => {
  const t = await team();
  const poll = await create(t, t.ada, { conversationId: t.general.id });
  await expectCode(api(t.sam.id).poll.close({ workspaceId: t.ws.id, pollId: poll.id }), "FORBIDDEN");
  const closed = await api(t.admin.id).poll.close({ workspaceId: t.ws.id, pollId: poll.id });
  assert.ok(closed.closedAt);
  assert.equal(closed.closedByLabel, "Ade Admin");
  assert.deepEqual(closed.can, { vote: false, close: false, convert: true });
  await expectCode(api(t.ada.id).poll.close({ workspaceId: t.ws.id, pollId: poll.id }), "CONFLICT");
  await expectCode(api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] }), "CONFLICT");
  assert.deepEqual((await prisma.activityEvent.findMany({ where: { subjectId: poll.id }, orderBy: { createdAt: "asc" } })).map((event) => event.kind), ["POLL_CREATED", "POLL_CLOSED"]);
  // A hand close notifies nobody.
  assert.equal(queued.filter((event) => event.kind === "direct").length, 0);
});

test("closing by time: once when the due runner and a reader race, with one notification to the creator", async () => {
  const t = await team();
  const poll = await create(t, t.ada, { conversationId: t.general.id }, { closesAt: new Date(Date.now() + 60 * 60 * 1000) });
  // Not due yet: nothing happens.
  assert.equal(await prisma.$transaction((tx) => pollService.closeDue(tx, poll.id, new Date())), false);
  const past = new Date(Date.now() - 1000);
  await prisma.poll.update({ where: { id: poll.id }, data: { closesAt: past } });
  queued.length = 0;
  const results = await Promise.allSettled(Array.from({ length: 4 }, () => prisma.$transaction((tx) => pollService.closeDue(tx, poll.id, new Date()))));
  assert.equal(results.filter((result) => result.status === "fulfilled" && result.value === true).length, 1);
  const row = await prisma.poll.findUniqueOrThrow({ where: { id: poll.id } });
  assert.equal(row.closedAt.getTime(), past.getTime());
  assert.equal(row.closedById, null);
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: poll.id, kind: "POLL_CLOSED" } }), 1);
  const notified = queued.filter((event) => event.kind === "direct" && event.type === "POLL_CLOSED");
  assert.equal(notified.length, 1);
  assert.deepEqual(notified[0].recipientUserIds, [t.ada.id]);
  assert.equal(notified[0].dedupeKey, `poll-closed:${poll.id}`);
  assert.equal(notified[0].messageId, poll.messageId);
  // Running again changes nothing.
  assert.equal(await prisma.$transaction((tx) => pollService.closeDue(tx, poll.id, new Date())), false);
});

test("a poll read after its closing time is closed then, before the runner arrives", async () => {
  const t = await team();
  const poll = await create(t, t.ada, { conversationId: t.general.id }, { closesAt: new Date(Date.now() + 60 * 60 * 1000) });
  await prisma.poll.update({ where: { id: poll.id }, data: { closesAt: new Date(Date.now() - 5000) } });
  await expectCode(api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] }), "CONFLICT");
  const view = await api(t.sam.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id });
  assert.ok(view.closedAt);
  assert.equal(view.can.vote, false);
  assert.ok((await prisma.poll.findUniqueOrThrow({ where: { id: poll.id } })).closedAt);
});

// ---------------------------------------------------------------------------
// FR-39: converting
// ---------------------------------------------------------------------------

test("convertDraft suggests the leader and the alternatives; converting closes the poll and links it, once", async () => {
  const t = await team();
  const poll = await create(t, t.ada, { conversationId: t.general.id });
  await api(t.ada.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "No")] });
  await api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] });
  let draft = await api(t.ada.id).poll.convertDraft({ workspaceId: t.ws.id, pollId: poll.id });
  assert.deepEqual(draft, { pollId: poll.id, question: "Ship on Friday?", outcome: "Tied: Yes and No", alternatives: "- Next week (0 votes)" });
  await api(t.lin.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Yes")] });
  draft = await api(t.owner.id).poll.convertDraft({ workspaceId: t.ws.id, pollId: poll.id });
  assert.equal(draft.outcome, "Yes");
  assert.equal(draft.alternatives, "- No (1 vote)\n- Next week (0 votes)");
  await expectCode(api(t.sam.id).poll.convertDraft({ workspaceId: t.ws.id, pollId: poll.id }), "FORBIDDEN");

  const decision = await api(t.ada.id).decision.create({ workspaceId: t.ws.id, sourcePollId: poll.id, question: draft.question, outcome: draft.outcome, alternatives: draft.alternatives, idempotencyKey: randomUUID() });
  assert.equal(decision.status, "PROPOSED");
  assert.equal(decision.sourcePollId, poll.id);
  assert.equal(decision.alternatives, draft.alternatives);
  const view = await api(t.sam.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id });
  assert.ok(view.closedAt);
  assert.deepEqual(view.convertedTo, { id: decision.id, question: "Ship on Friday?" });
  assert.equal((await api(t.ada.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id })).can.convert, false);
  await expectCode(api(t.ada.id).poll.convertDraft({ workspaceId: t.ws.id, pollId: poll.id }), "CONFLICT");
  await expectCode(api(t.ada.id).decision.create({ workspaceId: t.ws.id, sourcePollId: poll.id, question: "Again", idempotencyKey: randomUUID() }), "CONFLICT");
});

// ---------------------------------------------------------------------------
// FR-40: discussion polls
// ---------------------------------------------------------------------------

test("a poll in a discussion is a reply whose text is the question, live for the thread, convertible on its form", async () => {
  const t = await team();
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.sam.id, title: "Offsite", body: "Where?" } });
  // Warm the thread cache, so the new reply must invalidate it.
  await api(t.sam.id).comment.listByDiscussion({ discussionId: discussion.id });
  sent.length = 0;
  const poll = await create(t, t.ada, { discussionId: discussion.id }, { question: "Lagos or Abuja?", options: ["Lagos", "Abuja"] });
  assert.equal(poll.discussionId, discussion.id);
  assert.equal(poll.conversationId, null);
  const reply = await prisma.comment.findUniqueOrThrow({ where: { id: poll.commentId } });
  assert.equal(reply.body, "Lagos or Abuja?");
  assert.equal(reply.discussionId, discussion.id);
  const thread = await api(t.sam.id).comment.listByDiscussion({ discussionId: discussion.id });
  assert.deepEqual(thread.items.map((item) => [item.id, item.pollId]), [[reply.id, poll.id]]);
  // The event names the discussion, so the thread refreshes for everyone viewing it.
  const events = await prisma.activityEvent.findMany({ where: { subjectId: poll.id } });
  assert.deepEqual(events.map((event) => [event.kind, event.summary.discussionId]), [["POLL_CREATED", discussion.id]]);
  assert.ok(published().some((notice) => notice.k === "poll.changed" && notice.p === poll.id && notice.d === discussion.id && notice.channel === `ws:${t.ws.id}`));
  // Replying notifies like any reply.
  assert.ok(queued.some((event) => event.kind === "comment_created" && event.commentId === reply.id));

  // A nested poll reply.
  const nested = await create(t, t.lin, { discussionId: discussion.id, parentCommentId: reply.id }, { question: "Which week?", options: ["First", "Second"] });
  assert.equal((await prisma.comment.findUniqueOrThrow({ where: { id: nested.commentId } })).parentCommentId, reply.id);

  // Every member votes; someone outside the workspace cannot see it or post one.
  const voted = await api(t.sam.id).poll.vote({ workspaceId: t.ws.id, pollId: poll.id, optionIds: [optionId(poll, "Abuja")] });
  assert.equal(voted.voterCount, 1);
  await expectCode(api(t.outsider.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id }), "NOT_FOUND");
  await expectCode(create(t, t.outsider, { discussionId: discussion.id }), "NOT_FOUND");

  // Converted from the discussion's form: the decision keeps the discussion as its home.
  const decision = await api(t.ada.id).decision.create({ workspaceId: t.ws.id, sourcePollId: poll.id, question: "Lagos or Abuja?", outcome: "Abuja", idempotencyKey: randomUUID() });
  assert.equal(decision.sourceDiscussionId, discussion.id);
  assert.equal((await api(t.sam.id).poll.get({ workspaceId: t.ws.id, pollId: poll.id })).convertedTo.id, decision.id);
  assert.deepEqual((await prisma.activityEvent.findMany({ where: { subjectId: poll.id }, orderBy: { createdAt: "asc" } })).map((event) => event.kind), ["POLL_CREATED", "POLL_CONVERTED"]);
  // Deleting the reply deletes its poll.
  await prisma.comment.delete({ where: { id: nested.commentId } });
  assert.equal(await prisma.poll.count({ where: { id: nested.id } }), 0);
});
