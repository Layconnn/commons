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
