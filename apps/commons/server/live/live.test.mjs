import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Live updates, without a database (live updates TDD, test plan FR-1, NFR-3,
// NFR-7): the collector publishes only after success, notices are grouped and
// deduplicated by channel, a removed member's tokens are revoked, the Ably
// driver sends the right requests, and token requests are signed correctly.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://unused:unused@localhost:5432/unused";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.ABLY_API_KEY = "appId.keyId:not-a-real-secret";

const jiti = createJiti(import.meta.url);
const { emitLive, withLiveChanges, publishChanges } = jiti("./publish.ts");
const { setLiveDriverForTests, createAblyDriver, signAblyTokenRequest, TOKEN_TTL_MS } = jiti("./drivers.ts");
const { noticeFromActivity } = jiti("./fromActivity.ts");
const { redis } = jiti("../cache/redis.ts");

function fakeDriver() {
  const sent = [];
  const revoked = [];
  return {
    sent, revoked,
    driver: { name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async (userId) => { revoked.push(userId); } },
  };
}

after(() => { setLiveDriverForTests(undefined); redis.disconnect(); });

test("notices collected during successful work are published once, after it", async () => {
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  const result = await withLiveChanges(async () => {
    emitLive({ k: "comment.created", w: "w1", d: "d1", c: "c1", by: "u1" });
    assert.equal(fake.sent.length, 0, "nothing is sent before the work finishes");
    return "done";
  });
  assert.equal(result, "done");
  assert.deepEqual(fake.sent.map((batch) => batch.channel), ["ws:w1"]);
  assert.equal(fake.sent[0].notices[0].k, "comment.created");
  assert.equal(typeof fake.sent[0].notices[0].at, "number");
});

test("failed or unkept work publishes nothing", async () => {
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await assert.rejects(withLiveChanges(async () => {
    emitLive({ k: "comment.created", w: "w1", d: "d1", c: "c1" });
    throw new Error("rolled back");
  }));
  await withLiveChanges(async () => {
    emitLive({ k: "comment.created", w: "w1", d: "d1", c: "c1" });
    return { ok: false };
  }, (outcome) => outcome.ok);
  assert.equal(fake.sent.length, 0);
});

test("notices are grouped by channel and deduplicated; both channels when a notice has both", async () => {
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await withLiveChanges(async () => {
    emitLive({ k: "comment.reacted", w: "w1", d: "d1", c: "c1" });
    emitLive({ k: "comment.reacted", w: "w1", d: "d1", c: "c1" });
    emitLive({ k: "membership.added", w: "w1", u: "u2" });
  });
  const byChannel = Object.fromEntries(fake.sent.map((batch) => [batch.channel, batch.notices.map((notice) => notice.k)]));
  assert.deepEqual(byChannel, { "ws:w1": ["comment.reacted", "membership.added"], "user:u2": ["membership.added"] });
});

test("removing a member revokes their live tokens", async () => {
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await publishChanges([{ k: "membership.removed", w: "w1", u: "u9", at: Date.now() }]);
  assert.deepEqual(fake.revoked, ["u9"]);
});

test("invalid notices and driver failures never throw", async () => {
  setLiveDriverForTests({ name: "local", publish: async () => { throw new Error("down"); }, revokeUser: async () => undefined });
  await publishChanges([{ k: "comment.created", w: "w1", at: Date.now() }]);
  await publishChanges([{ k: "not.a.kind", w: "w1", at: Date.now() }]);
  await publishChanges([{ k: "comment.created", at: Date.now() }]);
});

test("with live updates off, nothing is attempted", async () => {
  setLiveDriverForTests(null);
  await withLiveChanges(async () => emitLive({ k: "comment.created", w: "w1" }));
});

test("activity records map to notices with the ids pages need", () => {
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "COMMENT_CREATED", subjectType: "COMMENT", subjectId: "c", summary: { discussionId: "d" } }),
    { k: "comment.created", w: "w", by: "a", c: "c", d: "d" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "MEMBER_REMOVED", subjectType: "MEMBER", subjectId: "m" }),
    { k: "membership.removed", w: "w", by: "a", u: "m" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "DECISION_REVIEW_RESPONDED", subjectType: "DECISION", subjectId: "x" }),
    { k: "decision.review", w: "w", by: "a", x: "x" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "WORKSPACE_CREATED", subjectType: "WORKSPACE", subjectId: "w" }),
    { k: "workspace.created", w: "w", by: "a", u: "a" });
  // Signature depth (H2 TDD, Live updates).
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "QUESTION_ANSWERED", subjectType: "QUESTION", subjectId: "c", summary: { discussionId: "d" } }),
    { k: "question.changed", w: "w", by: "a", c: "c", d: "d" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "DECISION_LINKED", subjectType: "DECISION", subjectId: "x" }),
    { k: "decision.linked", w: "w", by: "a", x: "x" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "DECISION_DETAILS_CHANGED", subjectType: "DECISION", subjectId: "x", summary: { discussionId: "d" } }),
    { k: "decision.edited", w: "w", by: "a", x: "x" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "DECISION_PROMOTED_FROM_COMMENT", subjectType: "DECISION", subjectId: "x", summary: { discussionId: "d" } }),
    { k: "decision.proposed", w: "w", by: "a", x: "x", d: "d" });
});

test("the Ably driver publishes one batch request and revokes by client id, declared as the server", async () => {
  const calls = [];
  const driver = createAblyDriver(async (url, init) => { calls.push({ url, init }); return new Response("{}", { status: 201 }); });
  await driver.publish([{ channel: "ws:w1", notices: [{ k: "comment.created", w: "w1", at: 1 }] }]);
  await driver.revokeUser("u9");
  assert.equal(calls[0].url, "https://rest.ably.io/messages?clientType=server");
  assert.equal(calls[0].init.headers.authorization, `Basic ${Buffer.from("appId.keyId:not-a-real-secret").toString("base64")}`);
  assert.deepEqual(JSON.parse(calls[0].init.body), [{ channels: ["ws:w1"], messages: [{ name: "change", data: JSON.stringify({ k: "comment.created", w: "w1", at: 1 }) }] }]);
  assert.equal(calls[1].url, "https://rest.ably.io/keys/appId.keyId/revokeTokens?clientType=server");
  assert.deepEqual(JSON.parse(calls[1].init.body), { targets: ["clientId:u9"] });
  const failing = createAblyDriver(async () => new Response("no", { status: 401 }));
  await assert.rejects(failing.publish([{ channel: "ws:w1", notices: [] }]), /401/);
});

test("token requests never publish, add presence on workspace channels only, and are correctly signed", () => {
  const request = signAblyTokenRequest("u1", ["ws:b", "user:u1", "ws:a"], 1_700_000_000_000);
  assert.equal(request.keyName, "appId.keyId");
  assert.equal(request.clientId, "u1");
  assert.equal(request.ttl, TOKEN_TTL_MS);
  // Real time (H3 TDD, Live updates): presence on ws: channels, nothing else.
  assert.deepEqual(JSON.parse(request.capability), { "user:u1": ["subscribe"], "ws:a": ["subscribe", "presence"], "ws:b": ["subscribe", "presence"] });
  const text = `${request.keyName}\n${request.ttl}\n${request.capability}\n${request.clientId}\n${request.timestamp}\n${request.nonce}\n`;
  assert.equal(request.mac, createHmac("sha256", "not-a-real-secret").update(text).digest("base64"));
  assert.notEqual(signAblyTokenRequest("u1", ["user:u1"]).nonce, signAblyTokenRequest("u1", ["user:u1"]).nonce);
});

// Real time (H3 TDD, test plan "Live scope"; FR-66, NFR-2).
test("private notices reach only their recipient's channel, never the workspace", async () => {
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await withLiveChanges(async () => {
    emitLive({ k: "message.created", w: "w1", t: "t1", c: "m1", u: "u1", s: "p" });
    emitLive({ k: "message.created", w: "w1", t: "t1", c: "m1", u: "u2", s: "p" });
    emitLive({ k: "typing", w: "w1", t: "t1", u: "u2", s: "p", by: "u1" });
    emitLive({ k: "message.created", w: "w1", t: "t2", c: "m2" });
  });
  const byChannel = Object.fromEntries(fake.sent.map((batch) => [batch.channel, batch.notices.map((notice) => `${notice.k}:${notice.t}`)]));
  assert.deepEqual(byChannel, { "user:u1": ["message.created:t1"], "user:u2": ["message.created:t1", "typing:t1"], "ws:w1": ["message.created:t2"] });
  assert.ok(fake.sent.filter((batch) => batch.channel.startsWith("ws:")).every((batch) => batch.notices.every((notice) => notice.s !== "p")));
});

test("the new kinds validate, a private notice needs its recipient, and conversations are part of the dedupe key", async () => {
  const { liveNoticeSchema, channelsFor, LIVE_KINDS } = jiti("../../../../packages/validators/src/live.ts");
  for (const k of ["conversation.changed", "conversation.read", "message.created", "message.updated", "typing", "presence.changed", "poll.changed", "schedule.changed", "reminder.changed", "push.changed"]) {
    assert.ok(LIVE_KINDS.includes(k), k);
    assert.ok(liveNoticeSchema.safeParse({ k, w: "w1", t: "t1", p: "p1", at: 1 }).success, k);
  }
  assert.equal(liveNoticeSchema.safeParse({ k: "message.created", w: "w1", t: "t1", s: "p", at: 1 }).success, false);
  assert.equal(liveNoticeSchema.safeParse({ k: "message.created", w: "w1", s: "public", at: 1 }).success, false);
  assert.deepEqual(channelsFor({ w: "w1", u: "u1", s: "p" }), ["user:u1"]);
  assert.deepEqual(channelsFor({ w: "w1", u: "u1" }), ["ws:w1", "user:u1"]);
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await withLiveChanges(async () => {
    emitLive({ k: "conversation.changed", w: "w1", t: "t1" });
    emitLive({ k: "conversation.changed", w: "w1", t: "t2" });
    emitLive({ k: "conversation.changed", w: "w1", t: "t2" });
  });
  assert.deepEqual(fake.sent[0].notices.map((notice) => notice.t), ["t1", "t2"]);
});

test("real time activity maps to notices that never reveal a private source", () => {
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "CHANNEL_CREATED", subjectType: "CHANNEL", subjectId: "t" }),
    { k: "conversation.changed", w: "w", by: "a", t: "t" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "CHANNEL_ARCHIVED", subjectType: "CHANNEL", subjectId: "t" }),
    { k: "conversation.changed", w: "w", by: "a", t: "t" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "POLL_CREATED", subjectType: "POLL", subjectId: "p", summary: { discussionId: "d" } }),
    { k: "poll.changed", w: "w", by: "a", p: "p", d: "d" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "POLL_CONVERTED", subjectType: "POLL", subjectId: "p" }),
    { k: "poll.changed", w: "w", by: "a", p: "p" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "DECISION_PROMOTED_FROM_MESSAGE", subjectType: "DECISION", subjectId: "x", summary: { conversationId: "t" } }),
    { k: "decision.proposed", w: "w", by: "a", x: "x" });
});
