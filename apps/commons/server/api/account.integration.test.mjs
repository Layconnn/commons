import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Your data (settings PRD, FR-17 to FR-19) against a real database and Redis:
// downloading it, closing the account with a grace period that signing in
// ends, and erasing it after 30 days while its content stays in the workspace
// as "Former member".
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { authRouter } = jiti("./routers/auth.router.ts");
const { securityRouter } = jiti("./routers/security.router.ts");
const { workspaceRouter } = jiti("./routers/workspace.router.ts");
const { accountService } = jiti("../services/account.service.ts");
const { base32Decode, hotp, stepAt } = jiti("../services/totp.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
const noLimits = { limit: async () => ({ success: true }) };
setRateLimitStore(noLimits);

const suffix = () => randomUUID().replaceAll("-", "").slice(0, 12);
const createdUserIds = [];
const DAY = 24 * 60 * 60 * 1000;

const context = (user = null) => ({
  user, requestId: `account-${suffix()}`,
  headers: new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36" }),
  requestMethod: "POST", ip: "10.0.0.7", responseHeaders: new Headers(),
});
const kinds = async (userId) => (await prisma.securityEvent.findMany({ where: { userId }, orderBy: { createdAt: "asc" } })).map((e) => e.kind);

async function signUp(name) {
  const id = suffix();
  const credentials = { email: `${id}@example.test`, password: `pw-${id}-long` };
  await authRouter.createCaller(context()).register({ ...credentials, username: `acc_${id}` });
  const user = await prisma.user.update({ where: { email: credentials.email }, data: { name } });
  createdUserIds.push(user.id);
  const session = await prisma.userSession.findFirstOrThrow({ where: { userId: user.id } });
  const me = { id: user.id, sessionId: session.id };
  return { user, credentials, security: securityRouter.createCaller(context(me)), workspaces: workspaceRouter.createCaller(context(me)) };
}

async function teamWith(member) {
  const owner = await signUp("Maya");
  const ws = await owner.workspaces.create({ name: "Platform", slug: `acc-${suffix()}` });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: member.user.id, role: "MEMBER" } });
  return { owner, ws };
}

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  redis.disconnect();
});

test("downloading your data gives everything you put in, once an hour", async () => {
  const sam = await signUp("Sam");
  const { ws } = await teamWith(sam);
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: sam.user.id, title: "Queues", body: "Hosted or our own?" } });
  await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: discussion.id, authorId: sam.user.id, body: "Hosted." } });
  await prisma.savedItem.create({ data: { userId: sam.user.id, workspaceId: ws.id, discussionId: discussion.id } });

  const data = await sam.security.exportData();
  assert.equal(data.format, "commons-export");
  assert.equal(data.profile.email, sam.credentials.email);
  assert.equal(data.profile.twoStepSignIn, false);
  assert.equal("passwordHash" in data.profile, false);
  assert.deepEqual(data.memberships.map((m) => [m.workspace, m.role]), [["Platform", "MEMBER"]]);
  assert.deepEqual(data.discussions.map((d) => d.title), ["Queues"]);
  assert.deepEqual(data.replies.map((c) => c.body), ["Hosted."]);
  assert.equal(data.savedItems.length, 1);
  assert.equal((await kinds(sam.user.id)).at(-1), "DATA_EXPORTED");
  assert.doesNotThrow(() => JSON.stringify(data));

  // One export an hour (the real limiter this time).
  setRateLimitStore(null);
  try {
    await sam.security.exportData();
    await assert.rejects(sam.security.exportData(), (error) => error.code === "TOO_MANY_REQUESTS");
  } finally {
    setRateLimitStore(noLimits);
  }
});

test("closing needs the password, is refused while you own a workspace, and signs you out everywhere", async () => {
  const sam = await signUp("Sam");
  const { owner, ws } = await teamWith(sam);
  await assert.rejects(sam.security.closeAccount({ password: "wrong-password-1" }), (error) => error.code === "FORBIDDEN");
  await assert.rejects(owner.security.closeAccount({ password: owner.credentials.password }), (error) => error.code === "CONFLICT" && /Platform/.test(error.message));

  const ctx = context({ id: sam.user.id, sessionId: (await prisma.userSession.findFirstOrThrow({ where: { userId: sam.user.id } })).id });
  const result = await securityRouter.createCaller(ctx).closeAccount({ password: sam.credentials.password });
  assert.equal(result.closed, true);
  assert.match(ctx.responseHeaders.get("set-cookie") ?? "", /session_token=;/);
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: sam.user.id } })).closedAt);
  assert.equal(await prisma.userSession.count({ where: { userId: sam.user.id, endedAt: null } }), 0);
  assert.equal((await redis.smembers(`auth:user-sessions:${sam.user.id}`)).length, 0);
  assert.equal((await kinds(sam.user.id)).at(-1), "ACCOUNT_CLOSED");
  // A closed account can't be handed a workspace.
  await assert.rejects(owner.workspaces.transferOwnership({ workspaceId: ws.id, newOwnerUserId: sam.user.id }), (error) => error.code === "CONFLICT");

  // Signing in during the grace period restores it.
  await authRouter.createCaller(context()).login(sam.credentials);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: sam.user.id } })).closedAt, null);
  assert.equal((await kinds(sam.user.id)).at(-1), "ACCOUNT_RESTORED");
});

test("with two-step on, closing also needs a code", async () => {
  const sam = await signUp("Sam");
  const { secret } = await sam.security.beginTwoStep();
  await sam.security.enableTwoStep({ code: hotp(base32Decode(secret), stepAt(Date.now())) });
  await prisma.user.update({ where: { id: sam.user.id }, data: { totpLastStep: stepAt(Date.now()) - 2 } });
  await assert.rejects(sam.security.closeAccount({ password: sam.credentials.password }), (error) => error.code === "BAD_REQUEST");
  await assert.rejects(sam.security.closeAccount({ password: sam.credentials.password, code: "000000" === hotp(base32Decode(secret), stepAt(Date.now())) ? "111111" : "000000" }), (error) => error.code === "FORBIDDEN");
  await sam.security.closeAccount({ password: sam.credentials.password, code: hotp(base32Decode(secret), stepAt(Date.now())) });
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: sam.user.id } })).closedAt);
});

test("after 30 days the account is erased; its content stays as Former member", async () => {
  const sam = await signUp("Sam Okoro");
  const { ws } = await teamWith(sam);
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: sam.user.id, title: "Logo", body: "A or B?" } });
  const reply = await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: discussion.id, authorId: sam.user.id, body: "B." } });
  await prisma.discussionFollow.create({ data: { workspaceId: ws.id, discussionId: discussion.id, userId: sam.user.id } });
  await prisma.activityEvent.create({ data: { workspaceId: ws.id, actorUserId: sam.user.id, actorLabel: "Sam Okoro", kind: "DISCUSSION_CREATED", subjectType: "DISCUSSION", subjectId: discussion.id, summary: { title: "Logo" } } });
  await sam.security.closeAccount({ password: sam.credentials.password });

  // Not yet: 29 days in.
  const early = await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 30_000, now: new Date(Date.now() + 29 * DAY) });
  assert.equal(early.erased, 0);

  const done = await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 30_000, now: new Date(Date.now() + 31 * DAY) });
  assert.ok(done.erased >= 1);
  const erased = await prisma.user.findUniqueOrThrow({ where: { id: sam.user.id } });
  assert.equal(erased.name, "Former member");
  assert.ok(erased.erasedAt);
  assert.equal(erased.passwordHash, null);
  assert.ok(!erased.email.includes("example.test"));
  assert.match(erased.username, /^former_[a-z0-9]+$/);
  for (const [model, where] of [["userSession", { userId: sam.user.id }], ["securityEvent", { userId: sam.user.id }], ["discussionFollow", { userId: sam.user.id }], ["workspaceMember", { userId: sam.user.id }]]) {
    assert.equal(await prisma[model].count({ where }), 0, model);
  }
  // The content stays, with the name gone.
  assert.ok(await prisma.discussion.findUnique({ where: { id: discussion.id } }));
  assert.ok(await prisma.comment.findUnique({ where: { id: reply.id } }));
  const events = await prisma.activityEvent.findMany({ where: { workspaceId: ws.id, actorUserId: sam.user.id } });
  assert.ok(events.every((event) => event.actorLabel === "Former member"));
  assert.ok(events.some((event) => event.kind === "MEMBER_REMOVED" && event.summary.member === "Former member"));
  // Signing in no longer works.
  await assert.rejects(authRouter.createCaller(context()).login(sam.credentials), (error) => error.code === "UNAUTHORIZED");
  // Running again erases nothing more.
  assert.equal((await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 30_000, now: new Date(Date.now() + 31 * DAY) })).erased, 0);
});

// Signature depth (H2 FRD, FR-44): the export carries dissent notes,
// questions asked, assumptions, revisits, outcome reviews, links and saved
// views; erasure keeps the notes and reviews as "Former member" and deletes
// the saved views.
async function signatureDepthFor(sam, ws) {
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: sam.user.id, title: "Queues", body: "Hosted or our own?" } });
  const asked = await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: discussion.id, authorId: sam.user.id, body: "What does hosted cost at our volume?" } });
  const question = await prisma.commentQuestion.create({ data: { workspaceId: ws.id, discussionId: discussion.id, commentId: asked.id, askerId: sam.user.id } });
  const decision = (q) => prisma.decision.create({
    data: {
      workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: sam.user.id, createdByLabel: "Sam Okoro", ownerId: sam.user.id, question: q, idempotencyKey: randomUUID(),
      type: "ADR", confidence: "HIGH", reversibility: "COSTLY", status: "DECIDED", decidedAt: new Date(),
    },
  });
  const queue = await decision("Use a hosted queue");
  const storage = await decision("Keep jobs in Postgres");
  await prisma.decisionAssumption.create({ data: { workspaceId: ws.id, decisionId: queue.id, position: 0, text: "Volume stays under 1M a day" } });
  const dissent = await prisma.decisionDissent.create({
    data: { workspaceId: ws.id, decisionId: queue.id, authorId: sam.user.id, authorLabel: "Sam Okoro", body: "Lock-in worries me.", editCount: 1, revisions: { create: { body: "Lock-in is a risk." } } },
  });
  const revisit = await prisma.decisionRevisit.create({ data: { workspaceId: ws.id, decisionId: queue.id, actorId: sam.user.id, actorLabel: "Sam Okoro", choice: "KEEP_DONE", assumptions: [] } });
  const outcome = await prisma.decisionOutcome.create({ data: { workspaceId: ws.id, decisionId: queue.id, actorId: sam.user.id, actorLabel: "Sam Okoro", result: "WORKED", learning: "Cheaper than we feared.", nextStep: "KEEP" } });
  const link = await prisma.decisionLink.create({ data: { workspaceId: ws.id, fromId: storage.id, toId: queue.id, type: "RELATES_TO", createdById: sam.user.id, createdByLabel: "Sam Okoro" } });
  await prisma.savedView.create({ data: { userId: sam.user.id, workspaceId: ws.id, name: "Costly ADRs", page: "DECISIONS", query: "type=ADR", position: 0 } });
  return { queue, question, dissent, revisit, outcome, link };
}

test("downloading your data includes your signature depth work", async () => {
  const sam = await signUp("Sam Okoro");
  const { ws } = await teamWith(sam);
  const { queue } = await signatureDepthFor(sam, ws);

  const data = await sam.security.exportData();
  const exported = data.decisions.find((d) => d.id === queue.id);
  assert.equal(exported.type, "ADR");
  assert.equal(exported.confidence, "HIGH");
  assert.deepEqual(exported.assumptions.map((a) => [a.text, a.state]), [["Volume stays under 1M a day", "HOLDING"]]);
  assert.deepEqual(data.dissentNotes.map((d) => [d.decisionId, d.body, d.earlierWordings.map((r) => r.body)]), [[queue.id, "Lock-in worries me.", ["Lock-in is a risk."]]]);
  assert.equal(data.questionsAsked.length, 1);
  assert.equal(data.questionsAsked[0].answeredAt, null);
  assert.deepEqual(data.revisits.map((r) => r.choice), ["KEEP_DONE"]);
  assert.deepEqual(data.outcomeReviews.map((o) => [o.result, o.learning]), [["WORKED", "Cheaper than we feared."]]);
  assert.deepEqual(data.decisionLinks.map((l) => [l.toId, l.type]), [[queue.id, "RELATES_TO"]]);
  assert.deepEqual(data.savedViews.map((v) => [v.name, v.page, v.query]), [["Costly ADRs", "DECISIONS", "type=ADR"]]);
  // Nobody else's notes or ids leak in.
  assert.ok(data.dissentNotes.every((d) => !("authorId" in d)));
  assert.doesNotThrow(() => JSON.stringify(data));
});

test("erasure keeps dissent notes and outcome reviews as Former member and deletes saved views", async () => {
  const sam = await signUp("Sam Okoro");
  const { ws } = await teamWith(sam);
  const { queue, question, dissent, revisit, outcome, link } = await signatureDepthFor(sam, ws);
  await prisma.decisionRevision.create({ data: { decisionId: queue.id, version: 1, action: "CREATE", actorUserId: sam.user.id, actorLabel: "Sam Okoro", question: queue.question, status: "DECIDED", ownerId: sam.user.id, ownerLabel: "Sam Okoro" } });
  await prisma.activityEvent.create({
    data: { workspaceId: ws.id, actorUserId: sam.user.id, actorLabel: "Sam Okoro", kind: "DECISION_DETAILS_CHANGED", subjectType: "DECISION", subjectId: queue.id, summary: { question: queue.question, change: "owner", ownerId: sam.user.id, owner: "Sam Okoro" } },
  });
  await sam.security.closeAccount({ password: sam.credentials.password });
  const done = await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 30_000, now: new Date(Date.now() + 31 * DAY) });
  assert.ok(done.erased >= 1);

  const note = await prisma.decisionDissent.findUniqueOrThrow({ where: { id: dissent.id }, include: { revisions: true } });
  assert.equal(note.body, "Lock-in worries me.");
  assert.equal(note.authorLabel, "Former member");
  assert.equal(note.authorId, null);
  assert.equal(note.revisions.length, 1);
  const review = await prisma.decisionOutcome.findUniqueOrThrow({ where: { id: outcome.id } });
  assert.deepEqual([review.learning, review.actorLabel, review.actorId], ["Cheaper than we feared.", "Former member", null]);
  const pass = await prisma.decisionRevisit.findUniqueOrThrow({ where: { id: revisit.id } });
  assert.deepEqual([pass.actorLabel, pass.actorId], ["Former member", null]);
  const edge = await prisma.decisionLink.findUniqueOrThrow({ where: { id: link.id } });
  assert.deepEqual([edge.createdByLabel, edge.createdById], ["Former member", null]);
  // The question stays on its reply, without an asker.
  assert.equal((await prisma.commentQuestion.findUniqueOrThrow({ where: { id: question.id } })).askerId, null);
  // Assumptions belong to the decision and stay; the owner is cleared and the
  // history reads "Former member".
  assert.equal(await prisma.decisionAssumption.count({ where: { decisionId: queue.id } }), 1);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: queue.id } })).ownerId, null);
  assert.equal((await prisma.decisionRevision.findFirstOrThrow({ where: { decisionId: queue.id } })).ownerLabel, "Former member");
  const ownerEvent = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: ws.id, kind: "DECISION_DETAILS_CHANGED" } });
  assert.equal(ownerEvent.summary.owner, "Former member");
  assert.equal(await prisma.savedView.count({ where: { userId: sam.user.id } }), 0);
});

// Real time (H3 FRD, FR-68; NFR-2): the export carries messages (naming only
// conversations the person can still see), conversations, polls, their own
// votes, scheduled messages, reminders, status and push devices (labels
// only); erasure keeps messages and polls as "Former member", keeps votes in
// the counts without the voter, and deletes the rest.
async function realTimeFor(sam, owner, ws) {
  const conversation = (data) => prisma.conversation.create({ data: { workspaceId: ws.id, createdById: owner.user.id, createdByLabel: "Maya", ...data } });
  const launch = await conversation({ kind: "PUBLIC_CHANNEL", name: `launch-${suffix()}`, createdById: sam.user.id, createdByLabel: "Sam Okoro", memberCount: 2 });
  // A private channel Sam wrote in and then left: never named in the export.
  const secret = await conversation({ kind: "PRIVATE_CHANNEL", name: `secret-${suffix()}`, memberCount: 1 });
  const direct = await conversation({ kind: "DIRECT", dmKey: [owner.user.id, sam.user.id].sort().join(","), memberCount: 2 });
  await prisma.conversationMember.createMany({
    data: [
      { conversationId: launch.id, workspaceId: ws.id, userId: sam.user.id, notifyLevel: "ALL" },
      { conversationId: launch.id, workspaceId: ws.id, userId: owner.user.id },
      { conversationId: secret.id, workspaceId: ws.id, userId: owner.user.id },
      { conversationId: direct.id, workspaceId: ws.id, userId: sam.user.id },
      { conversationId: direct.id, workspaceId: ws.id, userId: owner.user.id },
    ],
  });
  const message = (conversationId, body, data = {}) => prisma.message.create({ data: { workspaceId: ws.id, conversationId, authorId: sam.user.id, authorLabel: "Sam Okoro", body, ...data } });
  const hello = await message(launch.id, "Shipping Friday.", { editCount: 1, editedAt: new Date(), revisions: { create: { body: "Shipping Thursday.", editorId: sam.user.id } } });
  await message(secret.id, "Budget is tight.");
  await message(direct.id, "Lunch?");
  await message(launch.id, "", { kind: "SYSTEM", metadata: { action: "joined" } });
  const ownerLine = await prisma.message.create({ data: { workspaceId: ws.id, conversationId: launch.id, authorId: owner.user.id, authorLabel: "Maya", body: "@sam can you check?" } });
  await prisma.messageMention.create({ data: { messageId: ownerLine.id, conversationId: launch.id, userId: sam.user.id } });
  await prisma.reaction.create({ data: { workspaceId: ws.id, messageId: ownerLine.id, userId: sam.user.id, emoji: "\u{1F44D}" } });

  // Sam's poll in the public channel, and Maya's poll in the private channel
  // that Sam voted on before leaving.
  const pollMessage = await message(launch.id, "Which day?", { kind: "POLL" });
  const samPoll = await prisma.poll.create({
    data: {
      workspaceId: ws.id, conversationId: launch.id, messageId: pollMessage.id, question: "Which day?", createdById: sam.user.id, createdByLabel: "Sam Okoro",
      closedAt: new Date(), closedById: sam.user.id, closedByLabel: "Sam Okoro",
      options: { create: [{ position: 0, label: "Thursday" }, { position: 1, label: "Friday" }] },
    },
    include: { options: { orderBy: { position: "asc" } } },
  });
  const secretMessage = await prisma.message.create({ data: { workspaceId: ws.id, conversationId: secret.id, authorId: owner.user.id, authorLabel: "Maya", kind: "POLL", body: "Cut the budget?" } });
  const secretPoll = await prisma.poll.create({
    data: {
      workspaceId: ws.id, conversationId: secret.id, messageId: secretMessage.id, question: "Cut the budget?", createdById: owner.user.id, createdByLabel: "Maya",
      options: { create: [{ position: 0, label: "Yes" }, { position: 1, label: "No" }] },
    },
    include: { options: { orderBy: { position: "asc" } } },
  });
  await prisma.pollVote.createMany({
    data: [
      { pollId: samPoll.id, optionId: samPoll.options[1].id, userId: sam.user.id },
      { pollId: samPoll.id, optionId: samPoll.options[1].id, userId: owner.user.id },
      { pollId: secretPoll.id, optionId: secretPoll.options[0].id, userId: sam.user.id },
    ],
  });

  const scheduled = await prisma.scheduledMessage.create({ data: { workspaceId: ws.id, authorId: sam.user.id, conversationId: launch.id, body: "Reminder: demo at 3.", sendAt: new Date(Date.now() + DAY), timeZone: "Africa/Lagos" } });
  const reminder = await prisma.reminder.create({ data: { workspaceId: ws.id, userId: sam.user.id, messageId: ownerLine.id, remindAt: new Date(Date.now() + DAY) } });
  await prisma.pushSubscription.create({ data: { userId: sam.user.id, endpoint: `https://push.example.test/${suffix()}`, p256dh: "p256dh-key", auth: "auth-secret", deviceLabel: "Chrome on Windows" } });
  const status = { statusEmoji: "\u{1F334}", statusText: "On leave", dndUntil: new Date(Date.now() + DAY), quietStart: 1320, quietEnd: 420 };
  await prisma.userPreference.upsert({ where: { userId: sam.user.id }, create: { userId: sam.user.id, ...status }, update: status });
  return { launch, secret, direct, hello, ownerLine, samPoll, secretPoll, scheduled, reminder };
}

test("downloading your data includes your real-time work, never naming what you can no longer see", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const { launch, secret, direct, hello, ownerLine, samPoll, secretPoll } = await realTimeFor(sam, owner, ws);

  const data = await sam.security.exportData();
  // Conversations Sam is in now.
  assert.deepEqual(
    data.conversations.filter((c) => c.workspaceId === ws.id).map((c) => [c.conversationId, c.kind, c.name, c.notifyLevel]).sort(),
    [[launch.id, "PUBLIC_CHANNEL", launch.name, "ALL"], [direct.id, "DIRECT", null, null]].sort(),
  );
  // Messages: system lines left out, the private channel Sam left unnamed.
  const byBody = new Map(data.messages.map((m) => [m.body, m]));
  assert.equal(byBody.get("Shipping Friday.").conversation, launch.name);
  assert.deepEqual(byBody.get("Shipping Friday.").earlierWordings.map((r) => r.body), ["Shipping Thursday."]);
  assert.equal(byBody.get("Budget is tight.").conversationId, secret.id);
  assert.equal(byBody.get("Budget is tight.").conversation, null);
  assert.equal(byBody.get("Lunch?").conversation, null);
  assert.equal(byBody.get("Lunch?").conversationKind, "DIRECT");
  assert.ok(data.messages.every((m) => m.kind !== "SYSTEM"));
  assert.ok(!data.messages.some((m) => m.id === ownerLine.id));
  assert.ok(data.messages.some((m) => m.id === hello.id));
  assert.ok(!JSON.stringify(data).includes(secret.name));
  // Reactions on messages, polls Sam made, and only Sam's own votes.
  assert.deepEqual(data.reactions.filter((r) => r.messageId).map((r) => [r.messageId, r.emoji]), [[ownerLine.id, "\u{1F44D}"]]);
  assert.deepEqual(data.polls.map((p) => [p.id, p.question, p.options]), [[samPoll.id, "Which day?", ["Thursday", "Friday"]]]);
  const votes = new Map(data.pollVotes.map((v) => [v.pollId, v]));
  assert.equal(data.pollVotes.length, 2);
  assert.deepEqual([votes.get(samPoll.id).question, votes.get(samPoll.id).option], ["Which day?", "Friday"]);
  assert.deepEqual([votes.get(secretPoll.id).question, votes.get(secretPoll.id).option], [null, null]);
  assert.ok(data.pollVotes.every((v) => !("userId" in v)));
  // Scheduled messages, reminders, status and devices (labels only).
  assert.deepEqual(data.scheduledMessages.map((s) => [s.body, s.status, s.timeZone]), [["Reminder: demo at 3.", "PENDING", "Africa/Lagos"]]);
  assert.deepEqual(data.reminders.map((r) => [r.messageId, r.status]), [[ownerLine.id, "PENDING"]]);
  assert.deepEqual([data.settings.status.emoji, data.settings.status.text], ["\u{1F334}", "On leave"]);
  assert.ok(data.settings.status.doNotDisturbUntil);
  assert.deepEqual([data.settings.preferences.quietStart, data.settings.preferences.quietEnd], [1320, 420]);
  assert.equal("statusText" in data.settings.preferences, false);
  assert.deepEqual(data.pushDevices.map((d) => d.device), ["Chrome on Windows"]);
  const text = JSON.stringify(data);
  assert.ok(!text.includes("push.example.test") && !text.includes("auth-secret") && !text.includes("p256dh-key"));
});

test("erasure keeps messages and polls as Former member, keeps vote counts and deletes the rest", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const { launch, secret, hello, ownerLine, samPoll, secretPoll, scheduled, reminder } = await realTimeFor(sam, owner, ws);
  await redis.set(`presence:${sam.user.id}`, JSON.stringify({ state: "active", visible: true, at: Date.now() }), "EX", 300);
  await sam.security.closeAccount({ password: sam.credentials.password });
  // Live notices from the erasure job (H3 TDD, row 10 live rule).
  const sent = [];
  setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
  try {
    const done = await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 30_000, now: new Date(Date.now() + 31 * DAY) });
    assert.ok(done.erased >= 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
  } finally {
    setLiveDriverForTests(undefined);
  }
  const notices = sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "membership.removed" && n.u === sam.user.id), "membership.removed on the workspace");
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "profile.changed" && n.by === sam.user.id), "profile.changed on the workspace");
  // Nothing about the private channel reaches the workspace channel (NFR-2).
  assert.ok(notices.every((n) => !n.channel.startsWith("ws:") || n.t !== secret.id));

  // Messages and their history stay, shown as "Former member".
  const kept = await prisma.message.findUniqueOrThrow({ where: { id: hello.id }, include: { revisions: true } });
  assert.deepEqual([kept.body, kept.authorLabel, kept.revisions.length], ["Shipping Friday.", "Former member", 1]);
  assert.equal(await prisma.message.count({ where: { authorId: sam.user.id, authorLabel: { not: "Former member" } } }), 0);
  assert.equal(await prisma.reaction.count({ where: { messageId: ownerLine.id } }), 1);
  // Polls stay; votes keep their counts but lose the voter.
  const poll = await prisma.poll.findUniqueOrThrow({ where: { id: samPoll.id }, include: { votes: true } });
  assert.deepEqual([poll.createdByLabel, poll.closedByLabel, poll.votes.length], ["Former member", "Former member", 2]);
  assert.equal(poll.votes.filter((v) => v.userId === null).length, 1);
  assert.equal(poll.votes.filter((v) => v.userId === owner.user.id).length, 1);
  assert.equal(await prisma.pollVote.count({ where: { pollId: secretPoll.id } }), 1);
  assert.equal(await prisma.pollVote.count({ where: { userId: sam.user.id } }), 0);
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: launch.id } })).createdByLabel, "Former member");
  // Scheduled messages, reminders, memberships, mentions, devices, status and
  // the presence mirror are gone.
  assert.equal(await prisma.scheduledMessage.count({ where: { id: scheduled.id } }), 0);
  assert.equal(await prisma.reminder.count({ where: { id: reminder.id } }), 0);
  for (const [model, where] of [["conversationMember", { userId: sam.user.id }], ["messageMention", { userId: sam.user.id }], ["pushSubscription", { userId: sam.user.id }], ["userPreference", { userId: sam.user.id }]]) {
    assert.equal(await prisma[model].count({ where }), 0, model);
  }
  assert.equal(await redis.get(`presence:${sam.user.id}`), null);
  // The channel's member count follows (Maya alone in it now).
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: launch.id } })).memberCount, 1);
});

// Knowledge (H4 FRD, FR-74; NFR-2): the export carries the pages the person
// created as Markdown with front matter (their private pages too), their
// page comments, named versions, databases as CSV and their action items,
// naming only what they can still open; erasure keeps their pages and
// comments as "Former member", purges their private pages, rewrites
// mentions of them in page content (and in the page's history) and takes
// them out of version authors, page editors and action-item owners.
const Y = jiti("yjs");
const { createDocFromJson, loadDoc } = jiti("../pages/doc-store.ts");
const { decompressState, compressState } = jiti("../pages/versions.ts");
const { docToJson } = jiti("../../lib/pages/schema/index.ts");
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (name, payload, options) => ({ id: options?.jobId ?? name });

let pagePosition = 1000;
const text = (value) => ({ type: "text", text: value });
const paragraph = (blockId, ...content) => ({ type: "paragraph", attrs: { blockId }, content });
const mentionOf = (who, label) => ({ type: "mention", attrs: { id: who.user.id, label } });
async function knowledgePage(ws, creator, label, data = {}, content = null) {
  pagePosition += 1;
  return prisma.page.create({
    data: {
      workspaceId: ws.id, position: String(pagePosition), title: "Untitled", createdById: creator.user.id, createdByLabel: label, ownerId: creator.user.id,
      ...(content ? { docState: Buffer.from(createDocFromJson({ type: "doc", content })) } : {}),
      ...data,
    },
  });
}

test("downloading your data includes your pages as Markdown, databases as CSV, comments, versions and action items (H4 FR-74)", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const specs = await knowledgePage(ws, owner, "Maya", { title: "Specs" });
  const runbook = await knowledgePage(ws, owner, "Maya", { title: "Runbook" });
  const mayaPrivate = await knowledgePage(ws, owner, "Maya", { title: "Raise for Maya", access: "PRIVATE" });
  const launch = await knowledgePage(ws, sam, "Sam Okoro", { title: "Launch plan", parentId: specs.id, lastEditedAt: new Date("2027-01-02T09:30:00Z") }, [
    { type: "heading", attrs: { blockId: "h1", level: 2 }, content: [text("Why Monday")] },
    paragraph("p1", text("Ask "), mentionOf(owner, "Maya"), text(", see "), { type: "pageLink", attrs: { pageId: runbook.id } }, text(" and "), { type: "pageLink", attrs: { pageId: mayaPrivate.id } }),
  ]);
  const salary = await knowledgePage(ws, sam, "Sam Okoro", { title: "Salary notes", access: "PRIVATE" }, [paragraph("s1", text("Ask for more."))]);
  const vendors = await knowledgePage(ws, sam, "Sam Okoro", {
    title: "Vendors", kind: "DATABASE",
    dbSchema: { properties: [{ id: "title", name: "Vendor", type: "title" }, { id: "p_ok", name: "Signed", type: "checkbox" }] },
  });
  await prisma.page.create({ data: { workspaceId: ws.id, databaseId: vendors.id, position: "a1", title: "Acme, Inc.", createdById: owner.user.id, createdByLabel: "Maya", properties: { p_ok: { type: "checkbox", value: true } } } });
  await prisma.page.create({ data: { workspaceId: ws.id, databaseId: vendors.id, position: "a0", title: "=Globex", createdById: sam.user.id, createdByLabel: "Sam Okoro" } });
  const thread = await prisma.pageCommentThread.create({ data: { workspaceId: ws.id, pageId: runbook.id, quote: "Runbook", createdById: sam.user.id, createdByLabel: "Sam Okoro" } });
  await prisma.pageComment.create({ data: { threadId: thread.id, workspaceId: ws.id, authorId: sam.user.id, authorLabel: "Sam Okoro", body: "Add the pager rota." } });
  await prisma.pageComment.create({ data: { threadId: thread.id, workspaceId: ws.id, authorId: owner.user.id, authorLabel: "Maya", body: "Done." } });
  await prisma.pageVersion.create({
    data: {
      workspaceId: ws.id, pageId: launch.id, kind: "NAMED", name: "Sent for review", seq: 0, title: "Launch plan", state: Buffer.from(compressState(createDocFromJson({ type: "doc", content: [] }))),
      editorIds: [sam.user.id], editorLabels: ["Sam Okoro"], createdById: sam.user.id, createdByLabel: "Sam Okoro",
    },
  });
  await prisma.pageTask.create({ data: { workspaceId: ws.id, pageId: runbook.id, blockId: "t1", text: "@Sam Okoro book the venue", assigneeId: sam.user.id, dueOn: new Date("2027-01-15T00:00:00Z") } });
  // An item on Maya's private page names Sam, but Sam can't read the page (NFR-2).
  await prisma.pageTask.create({ data: { workspaceId: ws.id, pageId: mayaPrivate.id, blockId: "t2", text: "@Sam Okoro raise", assigneeId: sam.user.id } });

  const data = await sam.security.exportData();
  const pages = new Map(data.pages.map((page) => [page.id, page]));
  const plan = pages.get(launch.id);
  assert.equal(plan.location, "Platform / Specs");
  assert.equal(plan.fileName, "Launch plan.md");
  assert.ok(plan.markdown.startsWith("---\ntitle: \"Launch plan\"\nlocation: \"Platform / Specs\"\naccess: \"Workspace\"\ncreated: "));
  assert.match(plan.markdown, /\nlastEdited: 2027-01-02T09:30:00\.000Z\n---\n\n# Launch plan\n\n## Why Monday\n/);
  assert.match(plan.markdown, /Ask @Maya, see \[Runbook\]\((?:https?:\/\/[^/)]+)?\/workspace\/[a-z0-9]+\/pages\/[a-z0-9]+\) and _a page you can't open_/);
  assert.deepEqual([pages.get(salary.id).private, pages.get(salary.id).access], [true, "PRIVATE"]);
  assert.match(pages.get(salary.id).markdown, /Ask for more\./);
  assert.ok(!pages.has(runbook.id) && !pages.has(vendors.id));
  assert.deepEqual(data.pageComments.map((comment) => [comment.pageId, comment.body]), [[runbook.id, "Add the pager rota."]]);
  assert.deepEqual(data.namedVersions.map((version) => [version.pageId, version.name]), [[launch.id, "Sent for review"]]);
  assert.deepEqual(data.databases.map((database) => [database.id, database.title]), [[vendors.id, "Vendors"]]);
  assert.equal(data.databases[0].csv, "Vendor,Signed\r\n'=Globex,\r\n\"Acme, Inc.\",true\r\n");
  assert.deepEqual(data.actionItems.map((item) => [item.pageId, item.text, item.dueOn]), [[runbook.id, "@Sam Okoro book the venue", "2027-01-15"]]);
  assert.ok(!JSON.stringify(data).includes("Raise for Maya"));
});

test("erasure keeps pages and comments as Former member, purges private pages and rewrites mentions (H4 FR-74)", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const launch = await knowledgePage(ws, sam, "Sam Okoro", { title: "Launch plan", pendingEditorIds: [sam.user.id, owner.user.id], lastEditedById: sam.user.id, lastEditedLabel: "Sam Okoro" }, [paragraph("p1", text("Monday."))]);
  const salary = await knowledgePage(ws, sam, "Sam Okoro", { title: "Salary notes", access: "PRIVATE" }, [paragraph("s1", text("Ask for more."))]);
  const inside = await knowledgePage(ws, sam, "Sam Okoro", { title: "Inside salary", access: "PRIVATE", parentId: salary.id });
  const syncContent = [
    paragraph("p1", text("Thanks "), mentionOf(sam, "Sam Okoro"), text(" and "), mentionOf(owner, "Maya")),
    { type: "taskList", attrs: { blockId: "tl" }, content: [
      { type: "taskItem", attrs: { blockId: "t1", checked: false }, content: [paragraph("t1p", mentionOf(sam, "Sam Okoro"), text(" book the venue"))] },
    ] },
  ];
  const sync = await knowledgePage(ws, owner, "Maya", { title: "Launch sync", access: "LOCKED" }, syncContent);
  await prisma.pageReference.create({ data: { workspaceId: ws.id, pageId: sync.id, blockId: "p1", kind: "MENTION", targetKey: `user:${sam.user.id}`, targetUserId: sam.user.id, snippet: "Thanks @Sam Okoro" } });
  await prisma.pageTask.create({ data: { workspaceId: ws.id, pageId: sync.id, blockId: "t1", text: "@Sam Okoro book the venue", assigneeId: sam.user.id, notifiedAssigneeId: sam.user.id } });
  await prisma.pageEditor.create({ data: { pageId: sync.id, workspaceId: ws.id, userId: sam.user.id, addedById: owner.user.id } });
  const syncVersion = await prisma.pageVersion.create({
    data: {
      workspaceId: ws.id, pageId: sync.id, kind: "AUTO", seq: 0, title: "Launch sync", state: Buffer.from(compressState(createDocFromJson({ type: "doc", content: syncContent }))),
      editorIds: [sam.user.id, owner.user.id], editorLabels: ["Sam Okoro", "Maya"], createdByLabel: "Commons",
    },
  });
  const thread = await prisma.pageCommentThread.create({
    data: { workspaceId: ws.id, pageId: sync.id, quote: "venue", createdById: sam.user.id, createdByLabel: "Sam Okoro", resolvedAt: new Date(), resolvedById: sam.user.id, resolvedByLabel: "Sam Okoro" },
  });
  const comment = await prisma.pageComment.create({ data: { threadId: thread.id, workspaceId: ws.id, authorId: sam.user.id, authorLabel: "Sam Okoro", body: "Booked." } });
  // Sam owns one of Maya's workspace pages: it is left without an owner (FR-63).
  const owned = await knowledgePage(ws, owner, "Maya", { title: "Runbook", ownerId: sam.user.id });

  await sam.security.closeAccount({ password: sam.credentials.password });
  const sent = [];
  const docMessages = [];
  setLiveDriverForTests({
    name: "local",
    publish: async (batches) => { sent.push(...batches); },
    revokeUser: async () => undefined,
    publishDoc: async (channel, name, data) => { docMessages.push({ channel, name, data }); },
  });
  try {
    const done = await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 60_000, now: new Date(Date.now() + 31 * DAY) });
    assert.ok(done.erased >= 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
  } finally {
    setLiveDriverForTests(undefined);
  }
  const notices = sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
  // The rewritten page refetches in open tabs; nothing about the private pages reaches the workspace (NFR-2).
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "page.content" && n.g === sync.id), "page.content for the rewritten page");
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "profile.changed"), "profile.changed on the workspace");
  assert.ok(notices.every((n) => !n.channel.startsWith("ws:") || (n.g !== salary.id && n.g !== inside.id)));
  assert.ok(docMessages.some((m) => m.channel === `doc:${sync.id}`), "the edit is relayed on the page channel");

  // Pages they created stay as "Former member"; private ones are gone with what was inside.
  const kept = await prisma.page.findUniqueOrThrow({ where: { id: launch.id } });
  assert.deepEqual([kept.createdByLabel, kept.lastEditedLabel, kept.pendingEditorIds], ["Former member", "Former member", [owner.user.id]]);
  assert.equal(await prisma.page.count({ where: { id: { in: [salary.id, inside.id] } } }), 0);
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: owned.id } })).ownerId, null);

  // Mentions read "Former member", in the page and in its kept versions.
  const loaded = await loadDoc(prisma, sync.id);
  const json = JSON.stringify(docToJson(loaded.doc));
  assert.ok(!json.includes("Sam Okoro") && !json.includes(sam.user.id));
  assert.equal((json.match(/"label":"Former member"/g) ?? []).length, 2);
  assert.ok(json.includes("\"label\":\"Maya\""));
  const page = await prisma.page.findUniqueOrThrow({ where: { id: sync.id } });
  assert.equal(page.docSeq, page.lastSeq, "the log is folded into the snapshot");
  assert.equal(await prisma.pageUpdate.count({ where: { pageId: sync.id } }), 0);
  assert.match(page.plainText, /Thanks @Former member and @Maya/);
  const version = await prisma.pageVersion.findUniqueOrThrow({ where: { id: syncVersion.id } });
  const versionDoc = new Y.Doc();
  Y.applyUpdate(versionDoc, decompressState(version.state));
  assert.ok(!JSON.stringify(docToJson(versionDoc)).includes("Sam Okoro"));
  assert.deepEqual([version.editorIds, version.editorLabels], [[owner.user.id], ["Maya"]]);

  // Out of editors, action items and the mention projection; comments stay.
  assert.equal(await prisma.pageEditor.count({ where: { userId: sam.user.id } }), 0);
  const task = await prisma.pageTask.findFirstOrThrow({ where: { pageId: sync.id, blockId: "t1" } });
  assert.deepEqual([task.assigneeId, task.notifiedAssigneeId], [null, null]);
  assert.equal(await prisma.pageReference.count({ where: { targetUserId: sam.user.id } }), 0);
  const keptComment = await prisma.pageComment.findUniqueOrThrow({ where: { id: comment.id } });
  assert.deepEqual([keptComment.body, keptComment.authorLabel], ["Booked.", "Former member"]);
  const keptThread = await prisma.pageCommentThread.findUniqueOrThrow({ where: { id: thread.id } });
  assert.deepEqual([keptThread.createdByLabel, keptThread.resolvedByLabel], ["Former member", "Former member"]);
});

// Work (H5 FRD, FR-80): the export carries tasks they created or are
// assigned, their task comments, projects they lead or created and rules
// they created; erasure keeps all of it as "Former member", unassigns them,
// rewrites mentions and history labels, and GitHub links stop matching them.
const { membersForGitHubIds } = jiti("../github/authors.ts");

async function workFor(sam, owner, ws) {
  await prisma.workspace.update({ where: { id: ws.id }, data: { taskPrefix: "COM" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.user.id, title: "Queues", body: "Hosted?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: owner.user.id, createdByLabel: "Maya", question: "Use a hosted queue", idempotencyKey: randomUUID(), status: "DECIDED", decidedAt: new Date(), number: 7,
    },
  });
  const project = await prisma.project.create({ data: { workspaceId: ws.id, name: "Queue move", createdById: sam.user.id, createdByLabel: "Sam Okoro", leadId: sam.user.id } });
  const led = await prisma.project.create({ data: { workspaceId: ws.id, name: "Billing", createdById: owner.user.id, createdByLabel: "Maya", leadId: sam.user.id } });
  const task = (number, data) => prisma.task.create({ data: { workspaceId: ws.id, number, position: `a${number}`, createdById: owner.user.id, createdByLabel: "Maya", ...data } });
  const name = sam.user.username;
  const own = await task(1, { title: "Pick a provider", description: "Ask @Maya first", createdById: sam.user.id, createdByLabel: "Sam Okoro", decisionId: decision.id, projectId: project.id, dueOn: new Date("2027-01-15T00:00:00Z") });
  const open = await task(2, { title: "Write the runbook", description: `@${name} owns this, cc @${name}_x and (@${name.toUpperCase()})`, assigneeId: sam.user.id, status: "IN_PROGRESS" });
  const done = await task(3, { title: "Load test", assigneeId: sam.user.id, status: "DONE", completedAt: new Date() });
  const other = await task(4, { title: "Not theirs", description: "Nothing here" });
  const comment = await prisma.taskComment.create({ data: { workspaceId: ws.id, taskId: own.id, authorId: sam.user.id, authorLabel: "Sam Okoro", body: "Started." } });
  const mention = await prisma.taskComment.create({ data: { workspaceId: ws.id, taskId: open.id, authorId: owner.user.id, authorLabel: "Maya", body: `Thanks @${name}!` } });
  const history = await prisma.taskEvent.create({
    data: { workspaceId: ws.id, taskId: done.id, actorId: sam.user.id, actorLabel: "Sam Okoro", field: "assignee", toValue: { id: sam.user.id, label: "Sam Okoro" } },
  });
  const rule = await prisma.automation.create({
    data: { workspaceId: ws.id, name: "Done when merged", trigger: "TASK_STATUS_CHANGED", actions: [{ type: "set_status", status: "DONE" }], position: "a0", createdById: sam.user.id, createdByLabel: "Sam Okoro" },
  });
  return { decision, project, led, own, open, done, other, comment, mention, history, rule };
}

test("downloading your data includes your tasks, task comments, projects and rules (H5 FR-80)", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  await workFor(sam, owner, ws);
  // A task assigned to them in a workspace they do not belong to is not theirs to download.
  const elsewhere = await owner.workspaces.create({ name: "Elsewhere", slug: `acc-${suffix()}` });
  await prisma.task.create({ data: { workspaceId: elsewhere.id, number: 1, position: "a1", title: "Secret plan", assigneeId: sam.user.id, status: "DONE", createdById: owner.user.id, createdByLabel: "Maya" } });

  const data = await sam.security.exportData();
  assert.deepEqual(data.tasks.map((t) => [t.key, t.title, t.created, t.assigned]), [
    ["COM-1", "Pick a provider", true, false],
    ["COM-2", "Write the runbook", false, true],
    ["COM-3", "Load test", false, true],
  ]);
  const own = data.tasks[0];
  assert.deepEqual([own.description, own.status, own.decisionNumber, own.project, own.dueOn], ["Ask @Maya first", "TODO", 7, "Queue move", "2027-01-15"]);
  assert.ok(own.createdAt && "completedAt" in own);
  assert.ok(!JSON.stringify(data).includes("Secret plan"));
  assert.deepEqual(data.taskComments.map((c) => [c.task, c.body]), [["COM-1", "Started."]]);
  assert.deepEqual(data.projects.map((p) => [p.name, p.created, p.lead]), [["Queue move", true, true], ["Billing", false, true]]);
  assert.deepEqual(data.automations.map((r) => [r.name, r.trigger]), [["Done when merged", "TASK_STATUS_CHANGED"]]);
  assert.doesNotThrow(() => JSON.stringify(data));
});

test("erasure keeps work as Former member, unassigns, rewrites mentions and history, and GitHub links stop matching (H5 FR-80)", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const work = await workFor(sam, owner, ws);
  const githubId = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
  await prisma.oAuthAccount.create({ data: { userId: sam.user.id, provider: "GITHUB", providerUserId: String(githubId), email: sam.credentials.email } });
  const link = await prisma.gitHubLink.create({
    data: { workspaceId: ws.id, taskId: work.open.id, kind: "PULL_REQUEST", origin: "WEBHOOK", repoFullName: "acme/api", number: 12, url: "https://github.com/acme/api/pull/12", authorLogin: "sam-gh", authorGitHubId: githubId },
  });
  assert.equal((await membersForGitHubIds(prisma, ws.id, [githubId])).size, 1, "matched before erasure");

  await sam.security.closeAccount({ password: sam.credentials.password });
  const sent = [];
  setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined, publishDoc: async () => undefined });
  try {
    const done = await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 60_000, now: new Date(Date.now() + 31 * DAY) });
    assert.ok(done.erased >= 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
  } finally {
    setLiveDriverForTests(undefined);
  }
  const notices = sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

  // Their tasks, comments, projects and rules stay as "Former member".
  const own = await prisma.task.findUniqueOrThrow({ where: { id: work.own.id } });
  assert.deepEqual([own.createdById, own.createdByLabel, own.description], [sam.user.id, "Former member", "Ask @Maya first"]);
  const comment = await prisma.taskComment.findUniqueOrThrow({ where: { id: work.comment.id } });
  assert.deepEqual([comment.body, comment.authorLabel], ["Started.", "Former member"]);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: work.project.id } });
  assert.deepEqual([project.createdByLabel, project.leadId], ["Former member", null]);
  assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: work.led.id } })).leadId, null);
  assert.equal((await prisma.automation.findUniqueOrThrow({ where: { id: work.rule.id } })).createdByLabel, "Former member");

  // Unassigned from open and closed tasks; the open one says why, by Commons.
  assert.equal(await prisma.task.count({ where: { assigneeId: sam.user.id } }), 0);
  const unassigned = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: work.open.id, field: "unassigned_left" } });
  assert.deepEqual([unassigned.actorId, unassigned.fromValue.label], [null, "Former member"]);

  // History reads "Former member" for what they did and for them as an assignee.
  const history = await prisma.taskEvent.findUniqueOrThrow({ where: { id: work.history.id } });
  assert.deepEqual([history.actorLabel, history.toValue], ["Former member", { id: sam.user.id, label: "Former member" }]);
  assert.ok(!JSON.stringify(await prisma.taskEvent.findMany({ where: { workspaceId: ws.id } })).includes("Sam Okoro"));

  // Mentions read "@Former member"; a longer username is left alone.
  const open = await prisma.task.findUniqueOrThrow({ where: { id: work.open.id } });
  assert.equal(open.description, `@Former member owns this, cc @${sam.user.username}_x and (@Former member)`);
  assert.ok(open.updatedAt > work.open.updatedAt);
  assert.equal((await prisma.taskComment.findUniqueOrThrow({ where: { id: work.mention.id } })).body, "Thanks @Former member!");
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: work.other.id } })).description, "Nothing here");

  // GitHub links keep the login but no longer match a member.
  assert.equal((await prisma.gitHubLink.findUniqueOrThrow({ where: { id: link.id } })).authorLogin, "sam-gh");
  assert.equal((await membersForGitHubIds(prisma, ws.id, [githubId])).size, 0);
  assert.equal(await prisma.oAuthAccount.count({ where: { userId: sam.user.id } }), 0);

  // Open task lists, task pages and projects refetch.
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "task.changed" && n.i === work.open.id), "task.changed for the rewritten task");
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "task.comments" && n.i === work.open.id), "task.comments for the rewritten comment");
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "project.changed"), "project.changed for the lead");
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "profile.changed"), "profile.changed on the workspace");
});

// Intelligence (H6 FRD, FR-50; TDD, row 8): the export carries the AI
// preferences, the ratings given and usage counts by feature and month;
// erasure deletes cached AI output (visit times go with the memberships),
// keeps usage rows and ratings as counts without the member, and decisions
// they proposed keep aiAssisted.
async function intelligenceFor(sam, owner, ws) {
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.user.id, title: "Queues", body: "Hosted?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: sam.user.id, createdByLabel: "Sam Okoro", question: "Use a hosted queue", idempotencyKey: randomUUID(), aiAssisted: true,
    },
  });
  const usage = (userId, feature, createdAt) => prisma.aiUsage.create({ data: { workspaceId: ws.id, userId, feature, model: "fake", outcome: "OK", inputTokens: 120, outputTokens: 40, sourceCount: 3, createdAt } });
  const asked = await usage(sam.user.id, "ASK", new Date("2026-12-14T10:00:00Z"));
  await usage(sam.user.id, "ASK", new Date("2026-12-20T10:00:00Z"));
  const caughtUp = await usage(sam.user.id, "CATCH_UP", new Date("2027-01-01T08:00:00Z"));
  await usage(owner.user.id, "DRAFT", new Date("2027-01-01T09:00:00Z"));
  const rating = await prisma.aiFeedback.create({ data: { usageId: asked.id, userId: sam.user.id, workspaceId: ws.id, feature: "ASK", rating: "NOT_HELPFUL", reason: "WRONG", createdAt: new Date("2026-12-14T10:05:00Z") } });
  await prisma.aiFeedback.create({ data: { usageId: caughtUp.id, userId: sam.user.id, workspaceId: ws.id, feature: "CATCH_UP", rating: "HELPFUL", createdAt: new Date("2027-01-01T08:01:00Z") } });
  await prisma.userPreference.upsert({ where: { userId: sam.user.id }, create: { userId: sam.user.id, aiFeatures: false }, update: { aiFeatures: false } });
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: ws.id, userId: sam.user.id } }, data: { lastActiveAt: new Date(), catchUpFrom: new Date(Date.now() - DAY) } });
  return { decision, asked, rating };
}

const cacheRow = (workspaceId, userId, feature = "ASK") => prisma.aiCache.create({
  data: { key: `acc-${suffix()}${suffix()}`, workspaceId, userId, feature, output: { paragraphs: [] }, sources: [], sourceHash: "none", expiresAt: new Date(Date.now() + DAY) },
});

test("downloading your data includes your AI preferences, ratings and usage counts by feature and month (H6 FR-50)", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const { decision } = await intelligenceFor(sam, owner, ws);

  const data = await sam.security.exportData();
  assert.deepEqual(data.intelligence.preferences, { aiFeatures: false, aiDigest: true });
  assert.deepEqual(data.intelligence.feedback.map((row) => [row.workspaceId, row.feature, row.rating, row.reason]), [
    [ws.id, "ASK", "NOT_HELPFUL", "WRONG"],
    [ws.id, "CATCH_UP", "HELPFUL", null],
  ]);
  assert.equal(new Date(data.intelligence.feedback[0].ratedAt).toISOString(), "2026-12-14T10:05:00.000Z");
  // Counts only, theirs only: the owner's draft is not in it.
  assert.deepEqual(data.intelligence.usage, [
    { month: "2026-12", feature: "ASK", requests: 2 },
    { month: "2027-01", feature: "CATCH_UP", requests: 1 },
  ]);
  assert.equal(data.decisions.find((row) => row.id === decision.id).aiAssisted, true);
  assert.doesNotThrow(() => JSON.stringify(data));

  // Before any AI use, the defaults and empty lists.
  const lee = await signUp("Lee");
  const fresh = await lee.security.exportData();
  assert.deepEqual(fresh.intelligence, { preferences: { aiFeatures: true, aiDigest: true }, feedback: [], usage: [] });
});

test("erasure deletes cached AI output and visits, keeps usage and ratings as counts without them, and keeps aiAssisted (H6 FR-50)", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const { decision, asked, rating } = await intelligenceFor(sam, owner, ws);
  // Cached output in their workspace, in one they left, and shared outputs and a teammate's that stay.
  const left = await owner.workspaces.create({ name: "Left", slug: `acc-${suffix()}` });
  await cacheRow(ws.id, sam.user.id);
  await cacheRow(ws.id, sam.user.id, "CATCH_UP");
  await cacheRow(left.id, sam.user.id, "DRAFT");
  const shared = await cacheRow(ws.id, null, "DIGEST");
  const teammate = await cacheRow(ws.id, owner.user.id);
  const usageBefore = await prisma.aiUsage.count({ where: { workspaceId: ws.id } });

  await sam.security.closeAccount({ password: sam.credentials.password });
  const sent = [];
  setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined, publishDoc: async () => undefined });
  try {
    const done = await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 60_000, now: new Date(Date.now() + 31 * DAY) });
    assert.ok(done.erased >= 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
  } finally {
    setLiveDriverForTests(undefined);
  }

  // Cached output made for them is gone everywhere; shared and teammates' stay.
  assert.equal(await prisma.aiCache.count({ where: { userId: sam.user.id } }), 0);
  assert.deepEqual((await prisma.aiCache.findMany({ where: { id: { in: [shared.id, teammate.id] } }, select: { id: true } })).length, 2);
  // Visits and AI preferences went with the memberships and the preferences.
  assert.equal(await prisma.workspaceMember.count({ where: { userId: sam.user.id } }), 0);
  assert.equal(await prisma.userPreference.count({ where: { userId: sam.user.id } }), 0);
  // Usage rows and ratings stay as counts, without the member.
  assert.equal(await prisma.aiUsage.count({ where: { userId: sam.user.id } }), 0);
  assert.equal(await prisma.aiUsage.count({ where: { workspaceId: ws.id } }), usageBefore);
  const row = await prisma.aiUsage.findUniqueOrThrow({ where: { id: asked.id } });
  assert.deepEqual([row.userId, row.feature, row.outcome, row.inputTokens], [null, "ASK", "OK", 120]);
  assert.equal(await prisma.aiFeedback.count({ where: { userId: sam.user.id } }), 0);
  const kept = await prisma.aiFeedback.findUniqueOrThrow({ where: { id: rating.id } });
  assert.deepEqual([kept.userId, kept.rating, kept.reason], [null, "NOT_HELPFUL", "WRONG"]);
  // The decision they proposed from a draft stays AI-assisted, as Former member.
  const record = await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } });
  assert.deepEqual([record.aiAssisted, record.createdByLabel], [true, "Former member"]);

  const notices = sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
  assert.ok(notices.some((n) => n.channel === `ws:${ws.id}` && n.k === "profile.changed"), "profile.changed on the workspace");
});

// Enterprise (H7 FRD, FR-79; TDD, row 12): the export carries teams, guest
// access, tokens (never a secret), sign-in links, imports and the person's
// own admin actions; erasure deletes what identifies or signs them in, and
// keeps what they set up and the admin log as "Former member".
const { appRouter } = jiti("./root.ts");
const { bumpCapabilityVersion, effectiveCapabilities } = jiti("../enterprise/capabilities.ts");
const { positionBetween } = jiti("../../lib/pages/order.ts");

async function enterpriseFor(sam, owner, ws) {
  const unique = suffix();
  const idpEmail = `sam.okoro@${unique}.test`;
  const token = await appRouter.createCaller(context({ id: sam.user.id })).apiToken.createPersonal({ name: "Sam's laptop", workspaceIds: [ws.id], scopes: ["read"], expiresInDays: 30 });
  const made = { workspaceId: ws.id, createdById: sam.user.id, createdByLabel: "Sam Okoro" };
  const team = await prisma.team.create({ data: { ...made, name: "Architecture", handle: "architecture" } });
  await prisma.teamMember.create({ data: { teamId: team.id, workspaceId: ws.id, userId: sam.user.id, isLead: true } });
  await prisma.capabilityGrant.create({ data: { workspaceId: ws.id, capability: "VIEW_AUDIT_LOG", userId: sam.user.id, createdById: owner.user.id } });
  // Making the token cached what Sam may do; the service bumps this with a grant.
  await bumpCapabilityVersion(ws.id);
  const workspaceToken = await prisma.apiToken.create({ data: { ...made, id: suffix(), kind: "WORKSPACE", name: "Reports", scopes: ["read"], secretHash: "0".repeat(64), lastFour: "abcd" } });
  const endpoint = await prisma.webhookEndpoint.create({ data: { ...made, url: "https://hooks.example.test/in", secretSealed: "v1:test" } });
  const job = await prisma.importJob.create({ data: { ...made, kind: "MARKDOWN", name: "notes.zip", status: "COMPLETED", expected: { pages: 3 }, created: { pages: 3 }, completedAt: new Date() } });
  const exported = await prisma.workspaceExport.create({ data: { workspaceId: ws.id, kind: "WORKSPACE", status: "READY", requestedById: sam.user.id, requestedByLabel: "Sam Okoro" } });
  await prisma.ssoConnection.create({ data: { workspaceId: ws.id, issuer: "https://idp.example.test", clientId: "commons", clientSecretSealed: "v1:sealed-client-secret", testedAt: new Date(), testedById: sam.user.id, testedEmail: idpEmail, configuredById: owner.user.id } });
  await prisma.ssoIdentity.create({ data: { workspaceId: ws.id, userId: sam.user.id, issuer: "https://idp.example.test", subject: `sub-${unique}`, email: idpEmail } });
  await prisma.scimIdentity.create({ data: { workspaceId: ws.id, userId: sam.user.id, userName: idpEmail, givenName: "Sam", familyName: "Okoro", externalId: `ext-${unique}` } });
  await prisma.user.update({ where: { id: sam.user.id }, data: { managedByWorkspaceId: ws.id } });

  const event = (data) => prisma.auditEvent.create({ data: { workspaceId: ws.id, actorType: "USER", ...data } });
  const byOwner = { actorUserId: owner.user.id, actorLabel: "Maya", actorRole: "OWNER", ip: "10.0.0.9", device: "Chrome on Windows" };
  const events = {
    signIn: await event({ actorUserId: sam.user.id, actorLabel: "Sam Okoro", actorRole: "MEMBER", area: "SECURITY", action: "SSO_SIGN_IN", targetType: "SSO", targetId: sam.user.id, targetLabel: idpEmail, details: { email: idpEmail, created: true }, ip: "10.0.0.7", device: "Chrome on Windows" }),
    // A refused sign-in has no account, only the address that was tried.
    refused: await event({ actorLabel: idpEmail, area: "SECURITY", action: "SSO_SIGN_IN_FAILED", targetType: "SSO", targetLabel: idpEmail, details: { reason: "guest", email: idpEmail }, ip: "10.0.0.7" }),
    invited: await event({ ...byOwner, area: "ACCESS", action: "GUEST_INVITED", targetType: "INVITE", targetId: "invite", targetLabel: sam.credentials.email }),
    granted: await event({ ...byOwner, area: "ACCESS", action: "CAPABILITY_GRANTED", targetType: "USER", targetId: sam.user.id, targetLabel: "Sam Okoro", details: { capability: "VIEW_AUDIT_LOG" } }),
    blocked: await event({ ...byOwner, area: "INTEGRATIONS", action: "API_TOKEN_REVOKED", targetType: "TOKEN", targetId: token.token.id, targetLabel: "Sam's laptop", details: { kind: "PERSONAL", owner: "Sam Okoro" } }),
    other: await event({ ...byOwner, area: "SECURITY", action: "DOMAIN_ADDED", targetType: "DOMAIN", targetId: "domain", targetLabel: "acme.test", details: { domain: "acme.test" } }),
  };
  const viaApi = await prisma.activityEvent.create({
    data: { workspaceId: ws.id, actorUserId: sam.user.id, actorLabel: "Sam Okoro", kind: "DISCUSSION_CREATED", subjectType: "DISCUSSION", subjectId: "discussion", summary: { title: "Queues" }, via: "API", viaRef: token.token.id, viaLabel: "Sam's laptop" },
  });
  const payload = (actor, subject, data) => ({ workspace: { id: ws.id, name: "Platform" }, actor: { role: "MEMBER", via: "APP", guest: false, ...actor }, subject: { url: null, ...subject }, data });
  const webhookEvent = (data) => prisma.webhookEvent.create({ data: { id: `evt_${suffix()}${suffix()}`, workspaceId: ws.id, type: "member.added", payload: data } });
  const hooks = {
    acted: await webhookEvent(payload({ id: sam.user.id, name: "Sam Okoro" }, { type: "decision", id: "decision" }, { question: "Which queue?" })),
    named: await webhookEvent(payload({ id: owner.user.id, name: "Maya" }, { type: "member", id: sam.user.id }, { member: "Sam Okoro", role: "MEMBER" })),
  };

  // A guest somewhere else: a channel, a page and a decision, and a page made private since.
  const partner = await owner.workspaces.create({ name: "Partner", slug: `acc-${suffix()}` });
  const lee = await signUp("Lee");
  const endsAt = new Date(Date.now() + 30 * DAY);
  await prisma.workspaceMember.create({ data: { workspaceId: partner.id, userId: sam.user.id, role: "GUEST", guestExpiresAt: endsAt, guestInvitedById: owner.user.id } });
  const channel = await prisma.conversation.create({ data: { workspaceId: partner.id, kind: "PUBLIC_CHANNEL", name: "launch", createdById: owner.user.id, createdByLabel: "Maya" } });
  const first = positionBetween(null, null);
  const page = (title, position, data) => prisma.page.create({ data: { workspaceId: partner.id, title, position, createdById: lee.user.id, createdByLabel: "Lee", ...data } });
  const brief = await page("Press kit", first, {});
  const hidden = await page("Salaries", positionBetween(first, null), { access: "PRIVATE" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: partner.id, authorId: owner.user.id, title: "Vendors", body: "Which?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: partner.id, sourceWorkspaceId: partner.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: owner.user.id, createdByLabel: "Maya", question: "Which vendor?", idempotencyKey: randomUUID(),
    },
  });
  const grant = { workspaceId: partner.id, userId: sam.user.id, grantedById: owner.user.id };
  await prisma.guestGrant.create({ data: { ...grant, kind: "CHANNEL", conversationId: channel.id, access: "PARTICIPATE" } });
  await prisma.guestGrant.create({ data: { ...grant, kind: "PAGE", pageId: brief.id, access: "COMMENT" } });
  await prisma.guestGrant.create({ data: { ...grant, kind: "PAGE", pageId: hidden.id, access: "READ" } });
  await prisma.guestGrant.create({ data: { ...grant, kind: "DECISION", decisionId: decision.id, access: "PARTICIPATE" } });
  const invite = await prisma.workspaceInvite.create({ data: { workspaceId: partner.id, createdById: owner.user.id, tokenHash: randomUUID(), role: "GUEST", maxUses: 1, uses: 1, email: sam.credentials.email, guestGrants: [], expiresAt: endsAt } });
  return { idpEmail, token, team, workspaceToken, endpoint, job, exported, events, viaApi, hooks, partner, endsAt, invite };
}

test("downloading your data includes teams, guest access, tokens, sign-in links, imports and your admin actions, and never a secret (H7 FR-79)", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const seeded = await enterpriseFor(sam, owner, ws);
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: sam.user.id, title: "Queues", body: "Hosted?" } });
  await prisma.decision.create({
    data: {
      workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, teamId: seeded.team.id,
      createdById: sam.user.id, createdByLabel: "Sam Okoro", question: "Use a hosted queue", idempotencyKey: randomUUID(), status: "DECIDED", decidedAt: new Date(),
      finalizedAuthority: `grant:team:${seeded.team.id}`, createdVia: "API",
    },
  });

  const data = await sam.security.exportData();
  assert.deepEqual(data.teams.map((row) => [row.workspaceId, row.team, row.handle, row.lead, row.archived]), [[ws.id, "Architecture", "architecture", true, false]]);
  // Guest access, without the title of a page made private since.
  assert.deepEqual(data.guestAccess.map((row) => [row.workspace, row.kind, row.title, row.access]), [
    ["Partner", "CHANNEL", "launch", "PARTICIPATE"],
    ["Partner", "PAGE", "Press kit", "COMMENT"],
    ["Partner", "PAGE", null, "READ"],
    ["Partner", "DECISION", "Which vendor?", "PARTICIPATE"],
  ]);
  assert.equal(new Date(data.guestAccess[0].endsAt).getTime(), seeded.endsAt.getTime());
  // Their own token only, by its public prefix.
  assert.equal(data.apiTokens.length, 1);
  const [token] = data.apiTokens;
  assert.deepEqual([token.name, token.scopes, token.workspaces, token.revokedAt], ["Sam's laptop", ["read"], [ws.id], null]);
  assert.match(token.prefix, /^cmns_pat_.{4}…$/);
  assert.deepEqual(data.singleSignOn.map((row) => [row.workspace, row.issuer, row.email]), [["Platform", "https://idp.example.test", seeded.idpEmail]]);
  assert.deepEqual(data.provisionedBy.map((row) => [row.workspace, row.userName, row.givenName, row.active]), [["Platform", seeded.idpEmail, "Sam", true]]);
  assert.deepEqual(data.managedBy, { workspaceId: ws.id, workspace: "Platform" });
  assert.deepEqual(data.imports.map((row) => [row.source, row.file, row.status, row.created]), [["MARKDOWN", "notes.zip", "COMPLETED", { pages: 3 }]]);
  // What they did, not what others did about them.
  assert.deepEqual(data.adminActions.map((row) => [row.action, row.item]).sort(), [["API_TOKEN_CREATED", "Sam's laptop"], ["SSO_SIGN_IN", seeded.idpEmail]]);
  // The right their decision was finalized with (FR-18).
  const decision = data.decisions.find((row) => row.question === "Use a hosted queue");
  assert.deepEqual([decision.finalizedAuthority, decision.createdVia, decision.team], [`grant:team:${seeded.team.id}`, "API", { name: "Architecture", handle: "architecture" }]);

  const text = JSON.stringify(data);
  const { secretHash } = await prisma.apiToken.findUniqueOrThrow({ where: { id: seeded.token.token.id } });
  for (const secret of [secretHash, seeded.token.secret, "sealed-client-secret", "Salaries", "10.0.0.9"]) assert.ok(!text.includes(secret));

  // Nobody's teams, tokens or links: empty lists.
  const fresh = await (await signUp("Lee")).security.exportData();
  assert.deepEqual([fresh.teams, fresh.guestAccess, fresh.apiTokens, fresh.singleSignOn, fresh.provisionedBy, fresh.managedBy, fresh.imports, fresh.adminActions], [[], [], [], [], [], null, [], []]);
});

test("erasure deletes tokens, sign-in identities, teams, grants and guest access, and keeps admin events and what they set up as Former member (H7 FR-79)", async () => {
  const sam = await signUp("Sam Okoro");
  const { owner, ws } = await teamWith(sam);
  const seeded = await enterpriseFor(sam, owner, ws);
  assert.ok((await effectiveCapabilities(ws.id, sam.user.id)).caps.VIEW_AUDIT_LOG, "the grant applies before");

  await sam.security.closeAccount({ password: sam.credentials.password });
  const sent = [];
  setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined, publishDoc: async () => undefined });
  try {
    const done = await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 60_000, now: new Date(Date.now() + 31 * DAY) });
    assert.ok(done.erased >= 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
  } finally {
    setLiveDriverForTests(undefined);
  }

  // Everything that signs them in, acts as them or opens something for them is gone.
  const theirs = { where: { userId: sam.user.id } };
  for (const model of ["apiToken", "ssoIdentity", "scimIdentity", "teamMember", "capabilityGrant", "guestGrant", "workspaceMember"]) assert.equal(await prisma[model].count(theirs), 0, model);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: sam.user.id } })).managedByWorkspaceId, null);

  // What they set up keeps working for the workspace, made by "Former member".
  for (const [model, id] of [["team", seeded.team.id], ["apiToken", seeded.workspaceToken.id], ["webhookEndpoint", seeded.endpoint.id], ["importJob", seeded.job.id]]) {
    const row = await prisma[model].findUniqueOrThrow({ where: { id } });
    assert.deepEqual([row.createdById, row.createdByLabel], [null, "Former member"], model);
  }
  const exported = await prisma.workspaceExport.findUniqueOrThrow({ where: { id: seeded.exported.id } });
  assert.deepEqual([exported.requestedById, exported.requestedByLabel, exported.status], [null, "Former member", "READY"]);
  const connection = await prisma.ssoConnection.findUniqueOrThrow({ where: { workspaceId: ws.id } });
  assert.deepEqual([connection.testedById, connection.testedEmail, connection.configuredById], [null, null, owner.user.id]);
  assert.ok(connection.testedAt, "the test still counts");
  const invite = await prisma.workspaceInvite.findUniqueOrThrow({ where: { id: seeded.invite.id } });
  assert.deepEqual([invite.email, invite.name], [null, null]);

  // Admin events stay, in number and action, without them.
  const event = (row) => prisma.auditEvent.findUniqueOrThrow({ where: { id: row.id } });
  const signIn = await event(seeded.events.signIn);
  assert.deepEqual([signIn.actorUserId, signIn.actorLabel, signIn.actorRole, signIn.targetLabel, signIn.details, signIn.ip, signIn.device], [null, "Former member", "MEMBER", "Former member", { created: true }, null, null]);
  const refused = await event(seeded.events.refused);
  assert.deepEqual([refused.actorLabel, refused.targetLabel, refused.details, refused.ip], ["Former member", "Former member", { reason: "guest" }, null]);
  // By the owner about them: the owner's part is untouched.
  for (const row of [seeded.events.invited, seeded.events.granted]) {
    const kept = await event(row);
    assert.deepEqual([kept.actorUserId, kept.actorLabel, kept.ip, kept.targetLabel], [owner.user.id, "Maya", "10.0.0.9", "Former member"]);
  }
  const blocked = await event(seeded.events.blocked);
  assert.deepEqual([blocked.actorLabel, blocked.targetLabel, blocked.details], ["Maya", "personal token", { kind: "PERSONAL", owner: "Former member" }]);
  const other = await event(seeded.events.other);
  assert.deepEqual([other.actorLabel, other.targetLabel, other.details], ["Maya", "acme.test", { domain: "acme.test" }]);
  const activity = await prisma.activityEvent.findUniqueOrThrow({ where: { id: seeded.viaApi.id } });
  assert.deepEqual([activity.actorLabel, activity.via, activity.viaLabel], ["Former member", "API", "personal token"]);
  // Webhook events that could be sent again no longer name them.
  const payloads = await Promise.all([seeded.hooks.acted, seeded.hooks.named].map(async (row) => (await prisma.webhookEvent.findUniqueOrThrow({ where: { id: row.id } })).payload));
  assert.deepEqual([payloads[0].actor.name, payloads[0].data], ["Former member", { question: "Which queue?" }]);
  assert.deepEqual([payloads[1].actor.name, payloads[1].data], ["Maya", { member: "Former member", role: "MEMBER" }]);

  const log = JSON.stringify([await prisma.auditEvent.findMany({ where: { workspaceId: ws.id } }), await prisma.webhookEvent.findMany({ where: { workspaceId: ws.id } })]);
  for (const trace of ["Sam Okoro", "Sam's laptop", seeded.idpEmail, sam.credentials.email]) assert.ok(!log.includes(trace), trace);

  // Open member, team and guest lists refetch.
  const notices = sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
  for (const [workspaceId, kind] of [[ws.id, "membership.removed"], [ws.id, "profile.changed"], [seeded.partner.id, "guest.changed"]]) {
    assert.ok(notices.some((notice) => notice.channel === `ws:${workspaceId}` && notice.k === kind), `${kind} on ${workspaceId}`);
  }
});
