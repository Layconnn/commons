import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, afterEach, beforeEach } from "node:test";

import createJiti from "jiti";

// Collaborative editing, row 9 (H4 TDD, test plan; FRD FR-52 to FR-58,
// NFR-6, NFR-9, NFR-10, NFR-11) against a real database: browsers built on
// the real live transport converge through pageDoc.push and the encrypted
// relay; browsers ignore document changes that did not come from the
// server and catch up on lost or big ones; pushes alone are not relayed;
// offline edits sync both ways; cursors relayed for the local driver carry
// the member as clientId and stay sealed, within their budget; edit access
// going read-only or away while the page is open; Private revokes the page
// channel; and polling keeps working with the live driver off.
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
const Y = jiti("yjs");
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { revokePageChannels } = jiti("../pages/collab.ts");
const { docToJson, jsonToYXml, pageFragment } = jiti("../../lib/pages/schema/index.ts");
const { fromBase64, toBase64 } = jiti("../../lib/pages/base64.ts");
const { open, seal } = jiti("../../lib/pages/crypto.ts");
const { RELAY_INLINE_MAX } = jiti("../../lib/pages/limits.ts");
const { LiveTransport } = jiti("../../lib/pages/sync/live-transport.ts");

// Limits are off unless a test counts them; rateLimit.integration.test.mjs covers the store.
const noLimits = { limit: async () => ({ success: true }) };
setRateLimitStore(noLimits);
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options.jobId });

// Page channel messages and revocations, as the live driver would send them.
const docMessages = [];
const revoked = [];
const driver = {
  name: "local",
  publish: async () => undefined,
  revokeUser: async (userId) => { revoked.push(userId); },
  publishDoc: async (channel, name, data, options) => { docMessages.push({ channel, name, message: JSON.parse(data), clientId: options?.clientId ?? null }); },
};
setLiveDriverForTests(driver);
setDeriveSchedulerForTests(() => undefined);
beforeEach(() => { docMessages.length = 0; revoked.length = 0; setLiveDriverForTests(driver); setRateLimitStore(noLimits); });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
// Every tab's transport is stopped after each test, passed or failed, so no timer outlives the suite.
const openTabs = new Set();
afterEach(() => { for (const tab of openTabs) tab.stop(); openTabs.clear(); });

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `co-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `co_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, ola, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Ola Bello", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Collab", slug: `co-${suffix().slice(0, 20)}` });
  for (const member of [ada, sam, ola]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: member.id, role: "MEMBER" });
  return { ws, owner, ada, sam, ola, outsider };
}

let positionCounter = 100;
// Pages written directly: row 2 builds the service that creates them.
async function page(t, creator, extra = {}) {
  positionCounter += 1;
  return prisma.page.create({
    data: { workspaceId: t.ws.id, position: String(positionCounter), title: "Runbook", createdById: creator.id, createdByLabel: creator.name, ownerId: creator.id, ...extra },
  });
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const paragraph = (blockId, value) => ({ type: "paragraph", attrs: { blockId }, content: value ? [{ type: "text", text: value }] : [] });
const forPage = (pageId) => docMessages.filter((item) => item.channel === `doc:${pageId}`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// A browser tab on the real live transport: its own Y.Doc, a page channel
// fed with what the driver published, pushes through pageDoc.push, and the
// provider's gap check (the provider itself is row 3's).
async function browser(person, pageId) {
  const session = await api(person.id).pageDoc.session({ pageId });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, fromBase64(session.state), "remote");
  let seq = session.seq;
  const pending = [];
  doc.on("update", (update, origin) => { if (origin !== "remote") pending.push(update); });
  const listeners = new Set();
  const channel = {
    ready: true,
    publish: async () => true,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const pull = (after) => api(person.id).pageDoc.pull({ pageId, after });
  const catchUp = async (after) => {
    const result = await pull(after);
    if (result.kind === "reset") Y.applyUpdate(doc, fromBase64(result.state), "remote");
    else for (const item of result.updates) Y.applyUpdate(doc, fromBase64(item.update), "remote");
    seq = Math.max(seq, result.seq);
  };
  // No pageId: several tabs share this process, so the awareness registry stays out of it.
  const transport = new LiveTransport({ ...session, pageId: undefined }, { pull, getSeq: () => seq, channel, isVisible: () => true, intervalMs: 60_000 });
  const gaps = [];
  const tab = {
    session, doc, transport, delivered: 0,
    get seq() { return seq; },
    onRemote(change) {
      if (change.type === "reset") { Y.applyUpdate(doc, change.state, "remote"); seq = Math.max(seq, change.seq); return; }
      if (change.type !== "update") return;
      const known = seq;
      Y.applyUpdate(doc, change.update, "remote");
      seq = Math.max(seq, change.seq);
      if (change.seq > known + 1) gaps.push(catchUp(known));
    },
    // Hands the tab what was published on its channel since last time.
    async receive(messages = forPage(pageId)) {
      for (const item of messages.slice(this.delivered)) {
        for (const listener of listeners) listener({ name: item.name, data: JSON.stringify(item.message), clientId: item.clientId });
      }
      this.delivered = messages.length;
      await transport.settled();
      await Promise.all(gaps.splice(0));
      await settle();
    },
    async push(relay = true) {
      if (!pending.length) return null;
      const count = pending.length;
      const update = toBase64(Y.mergeUpdates(pending.slice(0, count)));
      const result = await api(person.id).pageDoc.push({ pageId, update, nonce: `n${suffix()}`, relay });
      pending.splice(0, count);
      return result;
    },
    type(blockIndex, at, value) {
      const textNode = pageFragment(doc).get(blockIndex).get(0);
      doc.transact(() => textNode.insert(Math.min(at, textNode.length), value));
    },
    append(...blocks) {
      const fragment = pageFragment(doc);
      doc.transact(() => fragment.insert(fragment.length, blocks.map(jsonToYXml)));
    },
    json: () => docToJson(doc),
    stop: () => transport.stop(),
  };
  transport.start((change) => tab.onRemote(change));
  openTabs.add(tab);
  return tab;
}

after(async () => {
  setLiveDriverForTests(undefined);
  setDeriveSchedulerForTests(null);
  setRateLimitStore(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// Simultaneous editing through the relay (FR-52, FR-56, NFR-6, NFR-11)
// ---------------------------------------------------------------------------

test("two editors typing in the same block converge through push and the sealed relay", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await browser(t.ada, doc.id);
  ada.append(paragraph("p1", "Ship on Friday"));
  await ada.push();
  const sam = await browser(t.sam, doc.id);
  await ada.receive();
  await sam.receive();
  assert.deepEqual(sam.json(), ada.json());

  // Both type into the same paragraph before either hears from the other:
  // Ada at its start, Sam at its end, so neither splits the other's words.
  for (let round = 0; round < 5; round += 1) {
    ada.type(0, 0, `[a${round}]`);
    sam.type(0, Number.MAX_SAFE_INTEGER, `[s${round}]`);
    await Promise.all([ada.push(), sam.push()]);
    await Promise.all([ada.receive(), sam.receive()]);
  }
  assert.deepEqual(sam.json(), ada.json());
  const server = await api(t.ola.id).pageDoc.session({ pageId: doc.id });
  const fresh = new Y.Doc();
  Y.applyUpdate(fresh, fromBase64(server.state));
  assert.deepEqual(docToJson(fresh), ada.json());
  const words = JSON.stringify(ada.json());
  for (let round = 0; round < 5; round += 1) {
    assert.ok(words.includes(`[a${round}]`), `Ada's a${round} is kept`);
    assert.ok(words.includes(`[s${round}]`), `Sam's s${round} is kept`);
  }

  // The relay carries ciphertext from the server only: no clientId, sealed with the page key.
  const changes = forPage(doc.id).filter((item) => item.name === "u");
  assert.equal(changes.length, 11);
  for (const item of changes) {
    assert.equal(item.clientId, null);
    assert.equal(item.message.t, "u");
    assert.ok(!item.message.data.includes("Friday"));
    await open(fromBase64(ada.session.key), item.message.data);
  }
  ada.stop();
  sam.stop();
});

test("browsers apply document changes only from the server, and catch up on lost or big ones", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await browser(t.ada, doc.id);
  const sam = await browser(t.sam, doc.id);
  const key = fromBase64(sam.session.key);

  // A member publishing a "change" on the channel (they have the key) is ignored.
  const forged = new Y.Doc();
  pageFragment(forged).insert(0, [jsonToYXml(paragraph("px", "Forged"))]);
  await sam.receive([{ name: "u", message: { t: "u", seq: 1, data: await seal(key, Y.encodeStateAsUpdate(forged)) }, clientId: t.ola.id }]);
  assert.equal(JSON.stringify(sam.json()).includes("Forged"), false);
  assert.equal(sam.seq, 0);

  // A dropped message is pulled when the next one shows the gap.
  ada.append(paragraph("p1", "One"));
  await ada.push();
  ada.append(paragraph("p2", "Two"));
  await ada.push();
  sam.delivered = 0;
  await sam.receive(forPage(doc.id).slice(1));
  assert.equal(sam.seq, 2);
  assert.match(JSON.stringify(sam.json()), /One.*Two/);

  // Over RELAY_INLINE_MAX the relay sends only the seq; the tab pulls it.
  ada.append(paragraph("p3", "x".repeat(RELAY_INLINE_MAX + 1_000)));
  await ada.push();
  const big = forPage(doc.id).at(-1);
  assert.equal(big.message.big, true);
  assert.equal(big.message.data, undefined);
  sam.delivered = 2;
  await sam.receive();
  assert.equal(sam.seq, 3);
  assert.deepEqual(sam.json(), ada.json());
  ada.stop();
  sam.stop();
});

test("alone, a push is stored without a relay (NFR-10), and others catch up by pulling", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await browser(t.ada, doc.id);
  ada.append(paragraph("p1", "Quiet"));
  await ada.push(false);
  assert.equal(forPage(doc.id).length, 0);
  const sam = await browser(t.sam, doc.id);
  assert.match(JSON.stringify(sam.json()), /Quiet/);
  ada.append(paragraph("p2", "Still quiet"));
  await ada.push(false);
  await sam.transport.pull();
  assert.deepEqual(sam.json(), ada.json());
  ada.stop();
  sam.stop();
});

// ---------------------------------------------------------------------------
// Offline and reconnect (FR-55)
// ---------------------------------------------------------------------------

test("edits made offline are sent on reconnect, and others' changes made meanwhile arrive", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await browser(t.ada, doc.id);
  ada.append(paragraph("p1", "Start"));
  await ada.push();
  const sam = await browser(t.sam, doc.id);
  await ada.receive();
  // Sam is offline: his edit stays in the tab and the relay doesn't reach him.
  sam.type(0, 5, " offline");
  ada.type(0, 0, "Online ");
  await ada.push();
  // His first send's answer was lost: the retry with the same nonce is stored once.
  const update = toBase64(Y.encodeStateAsUpdate(sam.doc));
  const nonce = `n${suffix()}`;
  const first = await api(t.sam.id).pageDoc.push({ pageId: doc.id, update, nonce, relay: true });
  const retry = await api(t.sam.id).pageDoc.push({ pageId: doc.id, update, nonce, relay: true });
  assert.equal(retry.seq, first.seq);
  assert.equal(await prisma.pageUpdate.count({ where: { pageId: doc.id } }), first.seq);
  // Back online: the transport pulls, and the relay delivers what followed.
  await sam.transport.pull();
  await ada.receive();
  sam.delivered = forPage(doc.id).length;
  assert.deepEqual(sam.json(), ada.json());
  assert.match(JSON.stringify(ada.json()), /Online Start offline/);
  ada.stop();
  sam.stop();
});

// ---------------------------------------------------------------------------
// Cursors through the local driver (FR-53, FR-54, NFR-9, NFR-11)
// ---------------------------------------------------------------------------

test("pageDoc.awareness relays sealed cursors for readers with the member as clientId", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { access: "LOCKED" });
  const session = await api(t.sam.id).pageDoc.session({ pageId: doc.id });
  assert.equal(session.canEdit, false);
  const sealed = await seal(fromBase64(session.key), new Uint8Array([1, 2, 3]));
  // A reader of a Locked page shows as viewing: allowed.
  assert.deepEqual(await api(t.sam.id).pageDoc.awareness({ pageId: doc.id, data: sealed }), { ok: true });
  const [message] = forPage(doc.id);
  assert.equal(message.name, "a");
  assert.equal(message.clientId, t.sam.id);
  assert.deepEqual(message.message, { t: "a", data: sealed });
  assert.deepEqual(await open(fromBase64(session.key), message.message.data), new Uint8Array([1, 2, 3]));

  await expectCode(api(t.outsider.id).pageDoc.awareness({ pageId: doc.id, data: sealed }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageDoc.awareness({ pageId: doc.id, data: "AAAA" }), "BAD_REQUEST");
  await expectCode(api(t.sam.id).pageDoc.awareness({ pageId: doc.id, data: "A".repeat(16_004) }), "BAD_REQUEST");
  await expectCode(api(t.sam.id).pageDoc.awareness({ pageId: doc.id, data: "not base64!" }), "BAD_REQUEST");
  const mine = await page(t, t.ada, { access: "PRIVATE" });
  await expectCode(api(t.sam.id).pageDoc.awareness({ pageId: mine.id, data: sealed }), "NOT_FOUND");
  assert.equal(forPage(mine.id).length, 0);
  assert.equal(forPage(doc.id).length, 1);
});

test("the awareness relay has its own budget of 120 a minute per member", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const session = await api(t.sam.id).pageDoc.session({ pageId: doc.id });
  const sealed = await seal(fromBase64(session.key), new Uint8Array([9]));
  const counts = new Map();
  const seen = [];
  setRateLimitStore({
    limit: async (options, identifier) => {
      const key = `${options.routeKey}:${identifier}`;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      seen.push(options);
      return { success: count <= options.limit };
    },
  });
  for (let index = 0; index < 120; index += 1) await api(t.sam.id).pageDoc.awareness({ pageId: doc.id, data: sealed });
  await expectCode(api(t.sam.id).pageDoc.awareness({ pageId: doc.id, data: sealed }), "TOO_MANY_REQUESTS");
  assert.ok(seen.every((options) => options.routeKey === "pageDoc.awareness" && options.limit === 120 && options.windowSeconds === 60));
  // Others keep their own budget.
  assert.deepEqual(await api(t.ola.id).pageDoc.awareness({ pageId: doc.id, data: sealed }), { ok: true });
  assert.equal(forPage(doc.id).length, 121);
});

// ---------------------------------------------------------------------------
// Losing access while editing (FR-57)
// ---------------------------------------------------------------------------

test("an editor made read-only is refused on the next send; a reader who loses the page loses everything", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const sam = await browser(t.sam, doc.id);
  assert.equal(sam.session.canEdit, true);
  sam.append(paragraph("p1", "Mine"));
  await sam.push();

  // Locked while Sam has it open: his next send is refused; reading still works.
  await prisma.page.update({ where: { id: doc.id }, data: { access: "LOCKED" } });
  sam.append(paragraph("p2", "Too late"));
  await expectCode(sam.push(), "FORBIDDEN");
  assert.equal((await api(t.sam.id).pageDoc.session({ pageId: doc.id })).canEdit, false);
  await api(t.sam.id).pageDoc.pull({ pageId: doc.id, after: 0 });

  // Named a page editor: the change kept in his tab goes through.
  await prisma.pageEditor.create({ data: { pageId: doc.id, workspaceId: t.ws.id, userId: t.sam.id, addedById: t.ada.id } });
  assert.equal((await sam.push()).seq, 2);

  // Private: everything answers NOT_FOUND, and every other member's live connection is revoked.
  await prisma.page.update({ where: { id: doc.id }, data: { access: "PRIVATE" } });
  await expectCode(api(t.sam.id).pageDoc.pull({ pageId: doc.id, after: 0 }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageDoc.session({ pageId: doc.id }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageDoc.awareness({ pageId: doc.id, data: await seal(fromBase64(sam.session.key), new Uint8Array([1])) }), "NOT_FOUND");
  sam.append(paragraph("p3", "Gone"));
  await expectCode(sam.push(), "NOT_FOUND");
  await revokePageChannels({ workspaceId: t.ws.id, createdById: t.ada.id });
  assert.deepEqual([...revoked].sort(), [t.owner.id, t.sam.id, t.ola.id].sort());
  const token = await api(t.sam.id).live.token({ docs: [doc.id] });
  if (token.driver !== "off") assert.ok(!token.channels.includes(`doc:${doc.id}`));
  sam.stop();
});

// ---------------------------------------------------------------------------
// Polling fallback (FR-58)
// ---------------------------------------------------------------------------

test("with the live driver off, edits still save, nothing is relayed, and pulls bring others' changes", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  setLiveDriverForTests(null);
  const ada = await browser(t.ada, doc.id);
  const sam = await browser(t.sam, doc.id);
  ada.append(paragraph("p1", "Polled"));
  await ada.push();
  // Cursors are dropped without a driver (no cursors while polling).
  assert.deepEqual(await api(t.sam.id).pageDoc.awareness({ pageId: doc.id, data: await seal(fromBase64(sam.session.key), new Uint8Array([1])) }), { ok: true });
  assert.equal(docMessages.length, 0);
  await revokePageChannels({ workspaceId: t.ws.id, createdById: t.ada.id });
  assert.equal(revoked.length, 0);
  await sam.transport.pull();
  assert.deepEqual(sam.json(), ada.json());
  ada.stop();
  sam.stop();
});
