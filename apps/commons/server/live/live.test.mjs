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

// Knowledge (H4 TDD, test plan "Live scope and doc channels"; FR-72, NFR-2, NFR-11).
test("private page notices reach only the creator, and page kinds validate with g", async () => {
  const { liveNoticeSchema, LIVE_KINDS } = jiti("../../../../packages/validators/src/live.ts");
  const { emitPage } = jiti("../pages/page-live.ts");
  for (const k of ["page.changed", "page.content", "page.comments", "page.versions", "page.tasks", "database.changed", "templates.changed"]) {
    assert.ok(LIVE_KINDS.includes(k), k);
    assert.ok(liveNoticeSchema.safeParse({ k, w: "w1", g: "p1", at: 1 }).success, k);
  }
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await withLiveChanges(async () => {
    emitPage({ id: "p-private", workspaceId: "w1", access: "PRIVATE", createdById: "u-creator" }, "page.content");
    emitPage({ id: "p-locked", workspaceId: "w1", access: "LOCKED", createdById: "u-creator" }, "page.content");
    // A private page whose creator was erased tells nobody.
    emitPage({ id: "p-orphan", workspaceId: "w1", access: "PRIVATE", createdById: null }, "page.changed");
  });
  const byChannel = Object.fromEntries(fake.sent.map((batch) => [batch.channel, batch.notices.map((notice) => `${notice.k}:${notice.g}`)]));
  assert.deepEqual(byChannel, { "user:u-creator": ["page.content:p-private"], "ws:w1": ["page.content:p-locked"] });
  // Pages are part of the dedupe key.
  fake.sent.length = 0;
  await withLiveChanges(async () => {
    emitLive({ k: "page.content", w: "w1", g: "p1" });
    emitLive({ k: "page.content", w: "w1", g: "p2" });
    emitLive({ k: "page.content", w: "w1", g: "p2" });
  });
  assert.deepEqual(fake.sent[0].notices.map((notice) => notice.g), ["p1", "p2"]);
});

test("page activity maps to page notices; a proposal from a page names only the decision", () => {
  for (const kind of ["PAGE_CREATED", "PAGE_ARCHIVED", "PAGE_RESTORED", "PAGE_VERIFIED", "DATABASE_CREATED"]) {
    assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind, subjectType: "PAGE", subjectId: "p" }), { k: "page.changed", w: "w", by: "a", g: "p" }, kind);
  }
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "PAGE_VERSION_NAMED", subjectType: "PAGE", subjectId: "p" }), { k: "page.versions", w: "w", by: "a", g: "p" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "DECISION_PROPOSED_FROM_PAGE", subjectType: "DECISION", subjectId: "x", summary: { pageId: "p" } }),
    { k: "decision.proposed", w: "w", by: "a", x: "x" });
});

// Work (H5 TDD, test plan "Live kinds and rules"; FR-70, FR-78).
test("work kinds validate with i and j, and tasks and projects are part of the dedupe key", async () => {
  const { liveNoticeSchema, LIVE_KINDS } = jiti("../../../../packages/validators/src/live.ts");
  for (const k of ["task.changed", "task.comments", "tasks.mine", "project.changed", "cycle.changed", "github.changed", "automation.changed"]) {
    assert.ok(LIVE_KINDS.includes(k), k);
    assert.ok(liveNoticeSchema.safeParse({ k, w: "w1", i: "t1", j: "j1", x: "x1", at: 1 }).success, k);
  }
  assert.ok(liveNoticeSchema.safeParse({ k: "tasks.mine", u: "u1", at: 1 }).success);
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await withLiveChanges(async () => {
    emitLive({ k: "task.changed", w: "w1", i: "t1" });
    emitLive({ k: "task.changed", w: "w1", i: "t2" });
    emitLive({ k: "task.changed", w: "w1", i: "t2" });
    emitLive({ k: "project.changed", w: "w1", j: "j1" });
    emitLive({ k: "project.changed", w: "w1", j: "j2" });
  });
  assert.deepEqual(fake.sent[0].notices.map((notice) => notice.i ?? notice.j), ["t1", "t2", "j1", "j2"]);
});

test("work activity maps to work notices; rule, GitHub and Commons changes carry no by", () => {
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "TASK_CREATED", subjectType: "TASK", subjectId: "t", summary: { key: "COM-1", decisionId: "x" } }),
    { k: "task.changed", w: "w", by: "a", i: "t", x: "x" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "TASK_DELETED", subjectType: "TASK", subjectId: "t" }), { k: "task.changed", w: "w", by: "a", i: "t" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "PROJECT_UPDATED", subjectType: "PROJECT", subjectId: "j" }), { k: "project.changed", w: "w", by: "a", j: "j" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "DECISION_DELIVERED", subjectType: "DECISION", subjectId: "x" }), { k: "decision.edited", w: "w", by: "a", x: "x" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "GITHUB_CONNECTED", subjectType: "INTEGRATION", subjectId: "c" }), { k: "github.changed", w: "w", by: "a" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "AUTOMATION_CREATED", subjectType: "AUTOMATION", subjectId: "r" }), { k: "automation.changed", w: "w", by: "a" });
  // A rule, GitHub or the sweep has no user: every tab announces the change.
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: null, kind: "TASK_COMPLETED", subjectType: "TASK", subjectId: "t" }), { k: "task.changed", w: "w", i: "t" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: null, kind: "CYCLE_COMPLETED", subjectType: "CYCLE", subjectId: "c" }), { k: "cycle.changed", w: "w" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: null, kind: "AUTOMATION_DISABLED", subjectType: "AUTOMATION", subjectId: "r" }), { k: "automation.changed", w: "w" });
});

test("task notices from rules and GitHub carry no by; members' do, and assignees hear on their own channel", async () => {
  const { emitTaskChanged } = jiti("../work/task-write.ts");
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  const before = { id: "t1", workspaceId: "w1", decisionId: "x1", projectId: null, assigneeId: "u-old" };
  const after = { id: "t1", workspaceId: "w1", decisionId: "x2", projectId: "j1", assigneeId: "u-new" };
  await withLiveChanges(async () => {
    emitTaskChanged(before, after, { kind: "rule", ruleId: "r1", label: "Commons automation · Move", depth: 1 });
  });
  const all = fake.sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
  assert.ok(all.every((notice) => !notice.by), "no by from a rule");
  const ws = all.filter((notice) => notice.channel === "ws:w1");
  assert.deepEqual(ws.map((notice) => [notice.k, notice.x ?? null, notice.j ?? null]), [["task.changed", "x2", "j1"], ["task.changed", "x1", null]]);
  assert.deepEqual(all.filter((notice) => notice.k === "tasks.mine").map((notice) => notice.channel).sort(), ["user:u-new", "user:u-old"]);
  fake.sent.length = 0;
  await withLiveChanges(async () => emitTaskChanged(before, before, { kind: "github" }));
  assert.ok(fake.sent.flatMap((batch) => batch.notices).every((notice) => !notice.by), "no by from GitHub");
  fake.sent.length = 0;
  await withLiveChanges(async () => emitTaskChanged(before, before, { kind: "member", userId: "u-ada", label: "Ada" }));
  assert.ok(fake.sent.flatMap((batch) => batch.notices).every((notice) => notice.by === "u-ada"), "a member's change names them");
});

test("page channels: browsers may publish (cursors) only there, and the drivers send doc messages", async () => {
  const request = signAblyTokenRequest("u1", ["user:u1", "ws:w1", "doc:p1"], 1_700_000_000_000);
  assert.deepEqual(JSON.parse(request.capability), { "doc:p1": ["subscribe", "publish"], "user:u1": ["subscribe"], "ws:w1": ["subscribe", "presence"] });
  const calls = [];
  const driver = createAblyDriver(async (url, init) => { calls.push({ url, init }); return new Response("{}", { status: 201 }); });
  await driver.publishDoc("doc:p1", "u", "{\"t\":\"u\",\"seq\":1,\"data\":\"x\"}");
  assert.equal(calls[0].url, "https://rest.ably.io/channels/doc%3Ap1/messages?clientType=server");
  // No clientId: browsers know the server sent it.
  assert.deepEqual(JSON.parse(calls[0].init.body), { name: "u", data: "{\"t\":\"u\",\"seq\":1,\"data\":\"x\"}" });
});

test("the relay seals updates with the page key and keeps big ones on the server", async () => {
  const { relayUpdate, pageKey } = jiti("../pages/relay.ts");
  const { open } = jiti("../../lib/pages/crypto.ts");
  const docs = [];
  setLiveDriverForTests({ name: "local", publish: async () => undefined, revokeUser: async () => undefined, publishDoc: async (channel, name, data) => { docs.push({ channel, name, data: JSON.parse(data) }); } });
  const update = new Uint8Array([1, 2, 3, 4]);
  await relayUpdate("cpage1", { seq: 7, update, by: "u1" });
  assert.equal(docs[0].channel, "doc:cpage1");
  assert.equal(docs[0].name, "u");
  assert.equal(docs[0].data.seq, 7);
  assert.equal(docs[0].data.by, "u1");
  assert.deepEqual([...await open(await pageKey("cpage1"), docs[0].data.data)], [1, 2, 3, 4]);
  await assert.rejects(open(await pageKey("cpage2"), docs[0].data.data));
  await relayUpdate("cpage1", { seq: 8, update: new Uint8Array(70 * 1024).fill(9), by: null });
  assert.deepEqual(docs[1].data, { t: "u", seq: 8, big: true, by: null });
});

test("intelligence kinds validate; the AI switch maps to intelligence.changed; caught up stays personal (H6)", async () => {
  const { liveNoticeSchema, LIVE_KINDS } = jiti("../../../../packages/validators/src/live.ts");
  for (const k of ["intelligence.changed", "intelligence.usage", "decision.checked"]) {
    assert.ok(LIVE_KINDS.includes(k), k);
    assert.ok(liveNoticeSchema.safeParse({ k, w: "w1", x: "x1", at: 1 }).success, k);
  }
  assert.ok(liveNoticeSchema.safeParse({ k: "catchup.changed", w: "w1", u: "u1", s: "p", at: 1 }).success);
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "AI_ENABLED", subjectType: "WORKSPACE", subjectId: "w", summary: { termsVersion: "free-2026-12" } }),
    { k: "intelligence.changed", w: "w", by: "a" });
  assert.deepEqual(noticeFromActivity({ workspaceId: "w", actorUserId: "a", kind: "AI_DISABLED", subjectType: "WORKSPACE", subjectId: "w" }), { k: "intelligence.changed", w: "w", by: "a" });
  const { emitPersonalChange } = jiti("./personal.ts");
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await withLiveChanges(async () => {
    await emitPersonalChange("catchUp.markCaughtUp", "u1");
    // Touching a visit emits nothing by mutation name (touchVisit emits only when the window moved).
    await emitPersonalChange("intelligence.touch", "u1");
  });
  assert.deepEqual(fake.sent.map((batch) => [batch.channel, batch.notices.map((notice) => notice.k)]), [["user:u1", ["catchup.changed"]]]);
});

test("enterprise kinds validate; team, import and guest activity maps to them; token changes stay personal (H7)", async () => {
  const { liveNoticeSchema, LIVE_KINDS } = jiti("../../../../packages/validators/src/live.ts");
  const { noticesFromActivity } = jiti("./fromActivity.ts");
  for (const k of ["team.changed", "permissions.changed", "guest.changed", "audit.appended", "apitoken.changed", "webhook.changed", "import.changed", "sso.changed", "data.changed"]) {
    assert.ok(LIVE_KINDS.includes(k), k);
    assert.ok(liveNoticeSchema.safeParse({ k, w: "w1", x: "x1", at: 1 }).success, k);
  }
  const activity = (kind, subjectType, subjectId, summary) => noticesFromActivity({ workspaceId: "w", actorUserId: "a", kind, subjectType, subjectId, summary });
  for (const kind of ["TEAM_CREATED", "TEAM_UPDATED", "TEAM_ARCHIVED", "TEAM_RESTORED", "TEAM_MEMBERS_CHANGED"]) {
    assert.deepEqual(activity(kind, "TEAM", "t", { name: "Architecture" }), [{ k: "team.changed", w: "w", by: "a", x: "t" }]);
  }
  // Imported pages appear in the tree, and leave it on undo.
  for (const kind of ["IMPORT_COMPLETED", "IMPORT_UNDONE"]) {
    assert.deepEqual(activity(kind, "IMPORT", "j", {}), [{ k: "import.changed", w: "w", by: "a", x: "j" }, { k: "page.changed", w: "w", by: "a" }]);
  }
  // A guest also moves the Guests page; a member does not.
  assert.deepEqual(activity("MEMBER_ADDED", "MEMBER", "g", { role: "GUEST" }).map((notice) => notice.k), ["membership.added", "guest.changed"]);
  assert.deepEqual(activity("MEMBER_REMOVED", "MEMBER", "g", { previousRole: "GUEST" }).map((notice) => notice.k), ["membership.removed", "guest.changed"]);
  assert.equal(activity("MEMBER_ADDED", "MEMBER", "m", { role: "MEMBER" }).length, 1);

  const { emitPersonalChange } = jiti("./personal.ts");
  const fake = fakeDriver();
  setLiveDriverForTests(fake.driver);
  await withLiveChanges(async () => { await emitPersonalChange("apiToken.createPersonal", "u1"); });
  assert.deepEqual(fake.sent.map((batch) => [batch.channel, batch.notices.map((notice) => notice.k)]), [["user:u1", ["apitoken.changed"]]]);
});

test("every activity event and admin event moves the audit log's count, and never its open list (H7 FR-31)", async () => {
  const { noticesFromActivity } = jiti("./fromActivity.ts");
  const { affects, LIVE_RULES } = jiti("../../lib/live/rules.ts");
  const { ActivityKind } = jiti("../../app/generated/prisma/enums.ts");
  const { ACTIVITY_AREA } = jiti("../../lib/enterprise/audit-labels.ts");
  const queryKey = (path, workspaceId) => [path.split("."), { input: { workspaceId, filters: {} }, type: "query" }];
  const counts = (notices, workspaceId = "w") => notices.some((notice) => affects({ ...notice, at: 1 })(queryKey("audit.newCount", workspaceId)));
  for (const kind of Object.keys(ActivityKind)) {
    assert.ok(ACTIVITY_AREA[kind], `${kind} has an audit log area`);
    const notices = noticesFromActivity({ workspaceId: "w", actorUserId: "a", kind, subjectType: "WORKSPACE", subjectId: "w", summary: {} });
    assert.ok(counts(notices), `${kind} reaches the count`);
    assert.ok(!counts(notices, "other"), `${kind} stays in its workspace`);
  }
  assert.ok(counts([{ k: "audit.appended", w: "w" }]));
  for (const [kind, rule] of Object.entries(LIVE_RULES)) if (Array.isArray(rule)) assert.ok(!rule.some((target) => target.path === "audit.list"), kind);
});
