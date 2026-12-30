import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Signature depth, row 3 (H2 TDD, Test plan): open questions and promotion
// from a comment against a real database. Covers marking (FR-4), answering
// with a reply (FR-5), a promotion answering the question (FR-6), reopening
// (FR-7), the counts and pulse (FR-8), permissions per role (NFR-7), one
// activity event per change in the same transaction (FR-39, NFR-2) and the
// QUESTION_ANSWERED notification (FR-40).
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
const { planNotificationDeliveries } = jiti("../services/notification.service.ts");
const { workspacePulse } = jiti("../services/home.service.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notifications are captured instead of queued.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options.jobId }; };
const answeredNotices = (commentId) => queued.filter((event) => event.kind === "question_answered" && event.commentId === commentId);

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `question-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `question_${unique}`, name } });
  createdUserIds.push(created.id);
  return created;
}

// Owner (manager), Admin (manager), Starter (the discussion's author),
// Asker and Other (members), Outsider (not a member).
async function fixture() {
  const [owner, admin, starter, asker, other, outsider] = await Promise.all([user("Owner"), user("Admin"), user("Starter"), user("Asker"), user("Other"), user("Outsider")]);
  const workspace = await prisma.workspace.create({ data: { name: "Questions", slug: `question-${suffix()}`, ownerId: owner.id } });
  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: "OWNER" },
      { workspaceId: workspace.id, userId: admin.id, role: "ADMIN" },
      { workspaceId: workspace.id, userId: starter.id, role: "MEMBER" },
      { workspaceId: workspace.id, userId: asker.id, role: "MEMBER" },
      { workspaceId: workspace.id, userId: other.id, role: "MEMBER" },
    ],
  });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: starter.id, title: "Release plan", body: "How do we ship?" } });
  const comment = (author, body, parentCommentId = null) => prisma.comment.create({
    data: { workspaceId: workspace.id, discussionId: discussion.id, authorId: author.id, body, parentCommentId, depth: parentCommentId ? 1 : 0 },
  });
  const question = await comment(asker, "Should we ship on Friday?\nI worry about weekend support.");
  const reply = await comment(other, "Ship on Tuesday instead.", question.id);
  return { owner, admin, starter, asker, other, outsider, workspace, discussion, question, reply, comment };
}

const ws = (f) => ({ workspaceId: f.workspace.id });
const list = (f, viewer, state = "all") => api(viewer.id).question.listByDiscussion({ ...ws(f), discussionId: f.discussion.id, state });
const openCount = async (f, viewer = f.owner) => (await api(viewer.id).question.openCount(ws(f))).count;

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => error.code === code);
}

async function activityKinds(subjectId) {
  return (await prisma.activityEvent.findMany({ where: { subjectId }, orderBy: { createdAt: "asc" }, select: { kind: true } })).map((row) => row.kind);
}

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("the author or a manager marks a question; others and outsiders cannot (FR-4, NFR-7)", async () => {
  const f = await fixture();
  await expectCode(api(f.other.id).question.mark({ ...ws(f), commentId: f.question.id }), "FORBIDDEN");
  await expectCode(api(f.starter.id).question.mark({ ...ws(f), commentId: f.question.id }), "FORBIDDEN");
  await expectCode(api(f.outsider.id).question.mark({ ...ws(f), commentId: f.question.id }), "NOT_FOUND");

  const marked = await api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id });
  assert.equal(marked.commentId, f.question.id);
  assert.equal(marked.askerId, f.asker.id);
  assert.equal(marked.answer, null);
  assert.equal(marked.canAnswer, true);
  // Marking again changes nothing and writes no second event.
  await api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id });
  assert.deepEqual(await activityKinds(f.question.id), ["QUESTION_ASKED"]);
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { subjectId: f.question.id } });
  assert.equal(event.subjectType, "QUESTION");
  assert.equal(event.summary.discussionId, f.discussion.id);
  assert.equal(event.summary.excerpt, "Should we ship on Friday?");

  // A manager may mark anyone's comment; the asker stays its author.
  const managed = await api(f.admin.id).question.mark({ ...ws(f), commentId: f.reply.id });
  assert.equal(managed.askerId, f.other.id);

  // A comment in another workspace is not found.
  const g = await fixture();
  await expectCode(api(f.owner.id).question.mark({ ...ws(f), commentId: g.question.id }), "NOT_FOUND");
});

test("the strip lists open questions with what the viewer may do, and counts follow (FR-4, FR-5, FR-8)", async () => {
  const f = await fixture();
  await api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id });
  const second = await f.comment(f.other, "Who owns the rollback?");
  await api(f.other.id).question.mark({ ...ws(f), commentId: second.id });

  const asOther = await list(f, f.other);
  assert.deepEqual(asOther.questions.map((q) => [q.commentId, q.excerpt, q.askerLabel]), [
    [f.question.id, "Should we ship on Friday?", "Asker"],
    [second.id, "Who owns the rollback?", "Other"],
  ]);
  // Other may answer only their own question; the discussion's author both.
  assert.deepEqual(asOther.questions.map((q) => q.canAnswer), [false, true]);
  assert.deepEqual((await list(f, f.starter)).questions.map((q) => q.canAnswer), [true, true]);
  assert.deepEqual((await list(f, f.owner)).questions.map((q) => q.canAnswer), [true, true]);
  assert.equal(await openCount(f), 2);
  assert.equal(await openCount(f, f.other), 2);
  await expectCode(api(f.outsider.id).question.openCount(ws(f)), "NOT_FOUND");
  await expectCode(list(f, f.outsider), "NOT_FOUND");

  const pulse = (await workspacePulse(f.owner.id)).find((row) => row.id === f.workspace.id);
  assert.equal(pulse.openQuestions, 2);

  // A deleted comment's question is not counted (FR-8).
  await prisma.comment.delete({ where: { id: second.id } });
  assert.equal(await openCount(f), 1);
  assert.deepEqual((await list(f, f.owner)).questions.map((q) => q.commentId), [f.question.id]);
});

test("answering with a reply: who may, which reply, the asker hears, counts drop (FR-5, FR-40)", async () => {
  const f = await fixture();
  await api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id });
  const input = { ...ws(f), questionCommentId: f.question.id, answerCommentId: f.reply.id };
  await expectCode(api(f.other.id).question.answer(input), "FORBIDDEN");
  await expectCode(api(f.outsider.id).question.answer(input), "NOT_FOUND");
  await expectCode(api(f.starter.id).question.answer({ ...input, answerCommentId: f.question.id }), "BAD_REQUEST");
  const elsewhere = await prisma.discussion.create({ data: { workspaceId: f.workspace.id, authorId: f.owner.id, title: "Other", body: "Other topic" } });
  const foreignReply = await prisma.comment.create({ data: { workspaceId: f.workspace.id, discussionId: elsewhere.id, authorId: f.other.id, body: "Unrelated" } });
  await expectCode(api(f.starter.id).question.answer({ ...input, answerCommentId: foreignReply.id }), "BAD_REQUEST");
  // A reply that is not a question has nothing to answer.
  await expectCode(api(f.starter.id).question.answer({ ...input, questionCommentId: f.reply.id, answerCommentId: f.question.id }), "NOT_FOUND");

  // The discussion's author answers it.
  const answered = await api(f.starter.id).question.answer(input);
  assert.ok(answered.answeredAt);
  assert.deepEqual(answered.answer, { kind: "comment", commentId: f.reply.id });
  assert.equal(await openCount(f), 0);
  assert.deepEqual((await list(f, f.owner, "open")).questions, []);
  assert.deepEqual((await list(f, f.owner, "answered")).questions.map((q) => q.commentId), [f.question.id]);
  assert.deepEqual(await activityKinds(f.question.id), ["QUESTION_ASKED", "QUESTION_ANSWERED"]);

  const notices = answeredNotices(f.question.id);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].recipientUserId, f.asker.id);
  assert.equal(notices[0].message, "Starter answered your question in “Release plan”.");
  const deliveries = await planNotificationDeliveries(notices[0]);
  assert.deepEqual(deliveries.map((d) => [d.type, d.recipientUserId, d.discussionId, d.commentId]), [["QUESTION_ANSWERED", f.asker.id, f.discussion.id, f.question.id]]);

  // The same answer again is a no-op; another needs a reopen first.
  await api(f.starter.id).question.answer(input);
  assert.equal(answeredNotices(f.question.id).length, 1);
  const other = await f.comment(f.owner, "Or Wednesday.", f.question.id);
  await expectCode(api(f.owner.id).question.answer({ ...input, answerCommentId: other.id }), "CONFLICT");

  // Deleting the answering reply keeps the question answered and says so.
  await prisma.comment.delete({ where: { id: f.reply.id } });
  const [kept] = (await list(f, f.owner)).questions;
  assert.ok(kept.answeredAt);
  assert.deepEqual(kept.answer, { kind: "removed" });
  assert.equal(kept.canReopen, true);
  assert.equal(await openCount(f), 0);
});

test("the asker answering their own question is not notified; a removed asker gets nothing", async () => {
  const f = await fixture();
  await api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id });
  await api(f.asker.id).question.answer({ ...ws(f), questionCommentId: f.question.id, answerCommentId: f.reply.id });
  assert.equal(answeredNotices(f.question.id).length, 0);

  const later = await f.comment(f.other, "Is the changelog ready?");
  await api(f.other.id).question.mark({ ...ws(f), commentId: later.id });
  await prisma.workspaceMember.deleteMany({ where: { workspaceId: f.workspace.id, userId: f.other.id } });
  await api(f.owner.id).question.answer({ ...ws(f), questionCommentId: later.id, answerCommentId: f.reply.id });
  const [notice] = answeredNotices(later.id);
  assert.deepEqual(await planNotificationDeliveries(notice), []);
});

test("reopening: the asker or a manager, counted again (FR-7, NFR-7)", async () => {
  const f = await fixture();
  await api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id });
  await api(f.starter.id).question.answer({ ...ws(f), questionCommentId: f.question.id, answerCommentId: f.reply.id });
  assert.equal((await list(f, f.asker)).questions[0].canReopen, true);
  assert.equal((await list(f, f.starter)).questions[0].canReopen, false);

  // The discussion's author may answer but not reopen.
  await expectCode(api(f.starter.id).question.reopen({ ...ws(f), commentId: f.question.id }), "FORBIDDEN");
  await expectCode(api(f.other.id).question.reopen({ ...ws(f), commentId: f.question.id }), "FORBIDDEN");
  const reopened = await api(f.asker.id).question.reopen({ ...ws(f), commentId: f.question.id });
  assert.equal(reopened.answer, null);
  assert.equal(reopened.answeredAt, null);
  assert.equal(await openCount(f), 1);
  // Reopening an open question is a no-op.
  await api(f.owner.id).question.reopen({ ...ws(f), commentId: f.question.id });
  assert.deepEqual(await activityKinds(f.question.id), ["QUESTION_ASKED", "QUESTION_ANSWERED", "QUESTION_REOPENED"]);

  await api(f.starter.id).question.answer({ ...ws(f), questionCommentId: f.question.id, answerCommentId: f.reply.id });
  await api(f.owner.id).question.reopen({ ...ws(f), commentId: f.question.id });
  assert.equal(await openCount(f), 1);
});

test("promoting a question answers it with the decision and tells the asker (FR-1, FR-6)", async () => {
  const f = await fixture();
  await api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id });
  const decision = await api(f.other.id).decision.create({
    ...ws(f), sourceDiscussionId: f.discussion.id, question: "Ship on Tuesday", idempotencyKey: randomUUID(),
    sourceCommentId: f.question.id, sourceQuote: "ship on Friday",
  });
  const [question] = (await list(f, f.owner)).questions;
  assert.deepEqual(question.answer, { kind: "decision", decision: { id: decision.id, question: "Ship on Tuesday" } });
  assert.equal(await openCount(f), 0);

  // The reply shows "Promoted to a decision".
  const { promotions } = await list(f, f.other);
  assert.deepEqual(promotions, [{ commentId: f.question.id, decisionId: decision.id, question: "Ship on Tuesday", status: "PROPOSED" }]);

  const notices = answeredNotices(f.question.id);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].decisionId, decision.id);
  assert.equal(notices[0].message, "Other answered your question in “Release plan” with a proposal: “Ship on Tuesday”.");

  // A deleted proposal drops its badge; the answer says the proposal is gone.
  await prisma.decision.update({ where: { id: decision.id }, data: { deletedAt: new Date() } });
  const after = await list(f, f.owner);
  assert.deepEqual(after.promotions, []);
  assert.deepEqual(after.questions[0].answer, { kind: "decision", decision: null });
});

test("a failed write leaves neither the change nor its event (NFR-2)", async () => {
  const f = await fixture();
  await api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id });
  const original = prisma.$transaction.bind(prisma);
  // Fail inside the transaction right after the event is written.
  prisma.$transaction = (fn, options) => original(async (tx) => {
    const result = await fn(new Proxy(tx, {
      get(target, key) {
        // The event is written, then the transaction fails before commit.
        if (key === "activityEvent") return { create: async (args) => { await target.activityEvent.create(args); throw new Error("forced failure"); } };
        const value = target[key];
        return typeof value === "function" ? value.bind(target) : value;
      },
    }));
    return result;
  }, options);
  try {
    await assert.rejects(api(f.starter.id).question.answer({ ...ws(f), questionCommentId: f.question.id, answerCommentId: f.reply.id }));
  } finally {
    prisma.$transaction = original;
  }
  assert.equal(await openCount(f), 1);
  assert.deepEqual(await activityKinds(f.question.id), ["QUESTION_ASKED"]);
});

test("concurrent marks make one question and one event", async () => {
  const f = await fixture();
  await Promise.all([
    api(f.asker.id).question.mark({ ...ws(f), commentId: f.question.id }),
    api(f.owner.id).question.mark({ ...ws(f), commentId: f.question.id }),
    api(f.admin.id).question.mark({ ...ws(f), commentId: f.question.id }),
  ]);
  assert.equal(await prisma.commentQuestion.count({ where: { commentId: f.question.id } }), 1);
  assert.deepEqual(await activityKinds(f.question.id), ["QUESTION_ASKED"]);
});
