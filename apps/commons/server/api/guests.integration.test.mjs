import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Guests (H7 TDD, test plan; FRD FR-6, FR-20 to FR-26) against a real
// database: invites and joining, a grant per kind, what a guest can reach
// with grants (and that everything else still refuses them as it refuses a
// stranger), labels, promotion, removal, leaving, end dates and live notices.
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
const { docChannelsFor } = jiti("../live/token.ts");
const { guestService } = jiti("../guests/guest.service.ts");
const { guestExpirySweep } = jiti("../guests/guest-expiry.ts");
const { positionsBetween } = jiti("../../lib/pages/order.ts");
const { docChannel } = jiti("@repo/validators/page-doc");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const jobs = [];
notificationQueue.add = async (_name, payload, options) => { jobs.push(payload); return { id: options?.jobId }; };

const sent = [];
const revoked = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async (userId) => { revoked.push(userId); },
  publishDoc: async () => undefined,
});
beforeEach(() => { sent.length = 0; revoked.length = 0; jobs.length = 0; });

const DAY = 86_400_000;
const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const noMail = { sender: null, delivery: "allowlist", allowlist: [] };

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `gst-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: "203.0.113.7", responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@partner.example`, username: `gs_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

const context = () => ({ requestId: `gst-${suffix()}` });
const tokenOf = (url) => url.split("/join/")[1];
const CHANNEL = (id) => ({ kind: "CHANNEL", targetId: id });
const PAGE = (id, access = "READ") => ({ kind: "PAGE", targetId: id, access });
const DECISION = (id) => ({ kind: "DECISION", targetId: id });

async function setup() {
  const [owner, ada, guest, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Gus Guest", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `gs-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  const channel = async (name, kind = "PUBLIC") => (await api(owner.id).channel.create({ workspaceId: ws.id, name: `${name}-${suffix().slice(0, 6)}`, visibility: kind })).conversationId;
  const launch = await channel("launch");
  const internal = await channel("internal");
  const positions = positionsBetween(null, null, 2);
  const page = (title, position, data = {}) => prisma.page.create({ data: { workspaceId: ws.id, position, title, access: "WORKSPACE", createdById: owner.id, createdByLabel: "Olu Owner", ownerId: owner.id, ...data } });
  const brief = await page("Brief", positions[0]);
  const plans = await page("Plans", positions[1]);
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Secret vendor talks", body: "Which one?" } });
  const decide = async (question) => {
    const decision = await api(owner.id).decision.create({ workspaceId: ws.id, sourceDiscussionId: discussion.id, idempotencyKey: randomUUID(), question, outcome: "Use PostgreSQL", rationale: "One database to run" });
    await api(owner.id).decision.finalize({ workspaceId: ws.id, decisionId: decision.id, expectedVersion: decision.version });
    return decision.id;
  };
  const vendor = await decide("Which vendor?");
  const budget = await decide("What budget?");
  return { id: ws.id, owner, ada, guest, outsider, launch, internal, brief, plans, discussion, vendor, budget };
}

const invite = (s, grants, extra = {}) => api(s.owner.id).guest.invite({ workspaceId: s.id, emailOrUsername: s.guest.username, grants, ...extra });
async function join(s, grants, extra) {
  const { url } = await invite(s, grants, extra);
  await api(s.guest.id).invite.join({ token: tokenOf(url) });
}
const code = (promise) => promise.then(() => "OK", (error) => error.code);
const membership = (s, who = s.guest) => prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: s.id, userId: who.id } } });

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("an invite is a single-use link that carries the items and the end date (FR-21)", async () => {
  const s = await setup();
  const expiresAt = new Date(Date.now() + 30 * DAY);
  // Email is not set up here: the link is theirs to copy.
  const result = await guestService.invite(s.owner.id, { workspaceId: s.id, emailOrUsername: s.guest.username, grants: [CHANNEL(s.launch), PAGE(s.brief.id, "COMMENT"), DECISION(s.vendor)].map((grant) => ({ access: "PARTICIPATE", ...grant })), expiresAt }, context(), noMail);
  assert.equal(result.emailed, false);
  const token = tokenOf(result.url);

  const listed = await api(s.owner.id).guest.list({ workspaceId: s.id });
  assert.deepEqual([listed.guests.length, listed.pending.length, listed.pending[0].grantCount, listed.pending[0].label], [0, 1, 3, `@${s.guest.username}`]);
  // The Members page's invite links are for members.
  assert.equal((await api(s.owner.id).invite.list({ workspaceId: s.id })).items.length, 0);

  const described = await api(s.guest.id).invite.describe({ token });
  assert.deepEqual([described.role, described.alreadyMember], ["GUEST", false]);
  sent.length = 0;
  await api(s.guest.id).invite.join({ token });

  const row = await membership(s);
  assert.deepEqual([row.role, row.guestExpiresAt.getTime(), row.guestInvitedById], ["GUEST", expiresAt.getTime(), s.owner.id]);
  const home = await api(s.guest.id).guest.sharedWithMe({ workspaceId: s.id });
  assert.deepEqual(home.channels.map((item) => item.id), [s.launch]);
  assert.deepEqual(home.pages.map((item) => [item.id, item.access]), [[s.brief.id, "COMMENT"]]);
  assert.deepEqual(home.decisions.map((item) => [item.id, item.status]), [[s.vendor, "DECIDED"]]);
  assert.equal(home.expiresAt.getTime(), expiresAt.getTime());
  assert.ok(published().some((notice) => notice.k === "guest.changed" && notice.w === s.id));
  // Not in #general, which is for everyone who works here.
  assert.equal(await prisma.conversationMember.count({ where: { workspaceId: s.id, userId: s.guest.id } }), 1);

  assert.equal(await code(api(s.outsider.id).invite.join({ token })), "NOT_FOUND");
  const audit = await prisma.auditEvent.findMany({ where: { workspaceId: s.id, action: "GUEST_INVITED" } });
  assert.equal(audit.length, 1);
  assert.ok(!JSON.stringify(audit).includes(token));

  const after = await api(s.owner.id).guest.list({ workspaceId: s.id });
  const [listedGuest] = after.guests;
  assert.deepEqual([after.pending.length, listedGuest.emailDomain, listedGuest.invitedBy.label, listedGuest.grants.length], [0, "partner.example", "Olu Owner", 3]);
  assert.ok(!JSON.stringify(after).includes(s.guest.email), "the address is not shown");
});

test("the link is emailed when this server can reach the address, and still works when sending fails", async () => {
  const s = await setup();
  const outbox = [];
  const grants = [{ ...CHANNEL(s.launch), access: "PARTICIPATE" }];
  const mail = { delivery: "all", allowlist: [], sender: async (message) => { outbox.push(message); } };
  const first = await guestService.invite(s.owner.id, { workspaceId: s.id, emailOrUsername: "New.Person@Partner.example", grants, note: "Hello <b>there</b>" }, context(), mail);
  assert.equal(first.emailed, true);
  assert.equal(outbox[0].to, "new.person@partner.example");
  assert.ok(outbox[0].text.includes(first.url) && outbox[0].html.includes("Hello &lt;b&gt;there&lt;/b&gt;"));
  const second = await guestService.invite(s.owner.id, { workspaceId: s.id, emailOrUsername: "other@partner.example", grants }, context(), { ...mail, sender: async () => { throw new Error("down"); } });
  assert.equal(second.emailed, false);
  // Outside the allowlist nothing is sent.
  const third = await guestService.invite(s.owner.id, { workspaceId: s.id, emailOrUsername: "third@partner.example", grants }, context(), { ...mail, delivery: "allowlist", allowlist: ["someone@else.example"] });
  assert.equal(third.emailed, false);
  assert.equal(outbox.length, 1);
});

test("an invite refuses members, unknown people, dates out of range and things the inviter can't share (FR-21, FR-22)", async () => {
  const s = await setup();
  const call = (input, who = s.owner) => api(who.id).guest.invite({ workspaceId: s.id, emailOrUsername: s.guest.username, grants: [CHANNEL(s.launch)], ...input });
  await assert.rejects(call({ emailOrUsername: s.ada.username }), { code: "BAD_REQUEST", message: "Ada Lovelace is already a member." });
  assert.equal(await code(call({ emailOrUsername: "nobody_has_this_name" })), "BAD_REQUEST");
  assert.equal(await code(call({ grants: [] })), "BAD_REQUEST");
  assert.equal(await code(call({ expiresAt: new Date(Date.now() - DAY) })), "BAD_REQUEST");
  assert.equal(await code(call({ expiresAt: new Date(Date.now() + 400 * DAY) })), "BAD_REQUEST");
  const mine = await prisma.page.create({ data: { workspaceId: s.id, position: positionsBetween(null, null, 1)[0], title: "Ada's draft", access: "PRIVATE", createdById: s.ada.id, createdByLabel: "Ada", ownerId: s.ada.id } });
  const secret = (await api(s.ada.id).channel.create({ workspaceId: s.id, name: `secret-${suffix().slice(0, 6)}`, visibility: "PRIVATE" })).conversationId;
  for (const grant of [PAGE(mine.id), CHANNEL(secret), DECISION(s.brief.id)]) assert.equal(await code(call({ grants: [grant] })), "BAD_REQUEST");
  // Members may not invite guests by default, and a guest or a stranger never.
  assert.equal(await code(call({}, s.ada)), "FORBIDDEN");
  await join(s, [CHANNEL(s.launch)]);
  assert.equal(await code(call({})), "CONFLICT");
  assert.notEqual(await code(call({}, s.guest)), "OK");
  assert.notEqual(await code(call({}, s.outsider)), "OK");
});

test("a revoked invite, and one whose items are all gone, no longer work", async () => {
  const s = await setup();
  const first = await invite(s, [CHANNEL(s.launch)]);
  await api(s.owner.id).guest.revokeInvite({ workspaceId: s.id, inviteId: first.inviteId });
  assert.equal(await code(api(s.guest.id).invite.join({ token: tokenOf(first.url) })), "NOT_FOUND");
  const second = await invite(s, [PAGE(s.brief.id), PAGE(s.plans.id)]);
  await prisma.page.updateMany({ where: { id: s.brief.id }, data: { archivedAt: new Date() } });
  await api(s.guest.id).invite.join({ token: tokenOf(second.url) });
  assert.deepEqual((await api(s.guest.id).guest.sharedWithMe({ workspaceId: s.id })).pages.map((page) => page.id), [s.plans.id]);
  const third = await guestService.invite(s.owner.id, { workspaceId: s.id, emailOrUsername: s.outsider.username, grants: [PAGE(s.plans.id)] }, context(), noMail);
  await prisma.page.update({ where: { id: s.plans.id }, data: { archivedAt: new Date() } });
  assert.equal(await code(api(s.outsider.id).invite.join({ token: tokenOf(third.url) })), "NOT_FOUND");
  assert.equal(await membership(s, s.outsider), null);
});

test("a channel grant: read, post, react and mention people in it, and nothing around it (FR-20)", async () => {
  const s = await setup();
  await api(s.ada.id).channel.join({ workspaceId: s.id, conversationId: s.launch });
  const hello = await api(s.owner.id).message.send({ workspaceId: s.id, conversationId: s.launch, body: "Welcome", clientNonce: randomUUID() });
  await join(s, [CHANNEL(s.launch)]);
  const guest = api(s.guest.id);
  const at = { workspaceId: s.id, conversationId: s.launch };
  const detail = await guest.conversation.get(at);
  assert.deepEqual([detail.participant, detail.can.post, detail.can.addPeople, detail.can.leave, detail.can.editTopic], [true, true, false, false, false]);
  assert.ok((await guest.message.list(at)).items.some((item) => item.id === hello.id));
  const mine = await guest.message.send({ ...at, body: `Thanks @${s.ada.username}`, clientNonce: randomUUID() });
  await guest.message.edit({ workspaceId: s.id, messageId: mine.id, body: "Thanks all" });
  await guest.message.react({ workspaceId: s.id, messageId: hello.id, emoji: "👍" });
  await guest.conversation.markRead({ ...at, messageId: mine.id });
  // Everyone in it finds the guest, labelled.
  assert.ok((await guest.channel.members(at)).some((member) => member.id === s.guest.id && member.role === "GUEST"));
  const seen = await api(s.ada.id).message.get({ workspaceId: s.id, messageId: hello.id });
  assert.deepEqual(seen.reactions[0].people, ["Gus Guest (Guest)"]);
  // Someone who isn't here is not named to a guest.
  const other = await user("Sam Elsewhere");
  await api(s.owner.id).workspace.addMember({ workspaceId: s.id, userId: other.id, role: "MEMBER" });
  const reached = await guest.message.send({ ...at, body: `And @${other.username}?`, clientNonce: randomUUID() });
  assert.ok(!JSON.stringify(reached.mentionNotices).includes("Sam Elsewhere"));

  for (const [name, call] of [
    ["another channel", () => guest.conversation.get({ workspaceId: s.id, conversationId: s.internal })],
    ["its messages", () => guest.message.list({ workspaceId: s.id, conversationId: s.internal })],
    ["posting there", () => guest.message.send({ workspaceId: s.id, conversationId: s.internal, body: "Hi", clientNonce: randomUUID() })],
    ["joining it", () => guest.channel.join({ workspaceId: s.id, conversationId: s.internal })],
    ["browsing channels", () => guest.channel.browse({ workspaceId: s.id })],
    ["creating one", () => guest.channel.create({ workspaceId: s.id, name: "mine", visibility: "PUBLIC" })],
    ["adding people", () => guest.channel.addMembers({ ...at, userIds: [other.id] })],
    ["the directory", () => guest.workspace.searchMentionMembers({ workspaceId: s.id, query: "" })],
    ["the members", () => guest.workspace.listMembers({ workspaceId: s.id })],
    ["a discussion from a message", () => guest.message.moveToDiscussion({ workspaceId: s.id, messageId: mine.id, title: "Out" })],
  ]) assert.notEqual(await code(call()), "OK", name);
});

test("a page grant: reading, and commenting only when given; never editing, its tree or its history (FR-20)", async () => {
  const s = await setup();
  const child = await prisma.page.create({ data: { workspaceId: s.id, parentId: s.plans.id, position: positionsBetween(null, null, 1)[0], title: "Child", access: "WORKSPACE", createdById: s.owner.id, createdByLabel: "Olu Owner", ownerId: s.owner.id } });
  await join(s, [PAGE(child.id)]);
  const guest = api(s.guest.id);
  const comment = (body = "A thought on this") => guest.pageComment.create({ pageId: child.id, blockId: "b1", quote: "", anchorStart: null, anchorEnd: null, body });
  const meta = await guest.page.get({ pageId: child.id });
  assert.deepEqual([meta.title, meta.viewer.canEdit, meta.viewer.canComment, meta.viewer.canManage], ["Child", false, false, false]);
  assert.ok(!JSON.stringify(meta).includes("Plans"), "the page above it is not named");
  assert.deepEqual(await docChannelsFor(s.guest.id, [child.id, s.plans.id]), [docChannel(child.id)]);
  assert.equal(await code(comment()), "FORBIDDEN");

  const [{ userId }] = (await api(s.owner.id).guest.list({ workspaceId: s.id })).guests;
  const changed = await api(s.owner.id).guest.addGrant({ workspaceId: s.id, userId, grant: PAGE(child.id, "COMMENT") });
  assert.equal(changed.access, "COMMENT");
  assert.equal(await prisma.guestGrant.count({ where: { workspaceId: s.id, userId } }), 1, "the access changed, no second grant");
  await comment();
  assert.equal((await guest.page.get({ pageId: child.id })).viewer.canComment, true);

  for (const [name, call] of [
    ["the page above", () => guest.page.get({ pageId: s.plans.id })],
    ["editing", () => guest.page.update({ pageId: child.id, title: "Mine" })],
    ["a new page", () => guest.page.create({ workspaceId: s.id, title: "New" })],
    ["the tree", () => guest.page.tree({ workspaceId: s.id })],
    ["its history", () => guest.pageHistory.list({ pageId: child.id })],
  ]) assert.notEqual(await code(call()), "OK", name);

  // Making it private closes it to a guest its creator did not invite.
  await prisma.page.update({ where: { id: child.id }, data: { access: "PRIVATE", createdById: s.ada.id } });
  assert.equal(await code(guest.page.get({ pageId: child.id })), "NOT_FOUND");
  assert.deepEqual((await guest.guest.sharedWithMe({ workspaceId: s.id })).pages, []);
});

test("a decision grant: the record without its source, and their own dissent (FR-20)", async () => {
  const s = await setup();
  await join(s, [DECISION(s.vendor)]);
  const guest = api(s.guest.id);
  const at = { workspaceId: s.id, decisionId: s.vendor };
  const record = await guest.decision.getById(at);
  assert.deepEqual([record.viewerIsGuest, record.question, record.sourceDiscussionId], [true, "Which vendor?", null]);
  assert.ok(!JSON.stringify(record).includes("Secret vendor talks"));
  await guest.dissent.record({ ...at, body: "The price will change next year." });
  const notes = await api(s.ada.id).dissent.list(at);
  assert.equal(notes.notes[0].authorId, s.guest.id);
  for (const [name, call] of [
    ["another decision", () => guest.decision.getById({ workspaceId: s.id, decisionId: s.budget })],
    ["the list", () => guest.decision.listByWorkspace({ workspaceId: s.id })],
    ["deciding", () => guest.decision.create({ workspaceId: s.id, sourceDiscussionId: s.discussion.id, idempotencyKey: randomUUID(), question: "Ours?", outcome: "Yes", rationale: "Because" })],
    ["the discussion behind it", () => guest.discussion.getById({ discussionId: s.discussion.id })],
  ]) assert.notEqual(await code(call()), "OK", name);
});

test("with one thing of each kind shared, every other id still refuses a guest as it refuses a stranger (FR-2, FR-20)", async (t) => {
  const s = await setup();
  await join(s, [CHANNEL(s.launch), PAGE(s.brief.id, "COMMENT"), DECISION(s.vendor)]);
  const message = await api(s.owner.id).message.send({ workspaceId: s.id, conversationId: s.internal, body: "Internal", clientNonce: randomUUID() });
  // Ids of what is not shared, in the fields procedures commonly take.
  const input = {
    workspaceId: s.id, discussionId: s.discussion.id, decisionId: s.budget, conversationId: s.internal, messageId: message.id, pageId: s.plans.id,
    userId: s.ada.id, memberId: s.ada.id, title: "A title", name: "A name", body: "Some longer text", question: "Which one?", outcome: "This one", rationale: "Because",
    query: "search", q: "search", role: "MEMBER", emoji: "👍", version: 1, expectedVersion: 1, take: 10, clientNonce: randomUUID(), idempotencyKey: randomUUID(),
    from: new Date(Date.now() - DAY).toISOString(), to: new Date().toISOString(), status: "TODO", enabled: true, value: true,
  };
  const personal = new Set(["auth", "account", "oauth", "connections", "email", "push", "sessions", "twoStep"]);
  const theirs = new Set(["workspace.leave", "workspace.create", "guest.sharedWithMe", "guest.labels"]);
  const call = async (who, path) => {
    try {
      await path.split(".").reduce((node, key) => node[key], api(who.id))(input);
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code ?? "UNKNOWN", message: error.message };
    }
  };
  let compared = 0;
  for (const path of Object.keys(appRouter._def.procedures)) {
    if (personal.has(path.split(".")[0]) || theirs.has(path)) continue;
    const stranger = await call(s.outsider, path);
    if (stranger.ok || (stranger.code !== "FORBIDDEN" && stranger.code !== "NOT_FOUND")) continue;
    assert.deepEqual({ path, ...(await call(s.guest, path)) }, { path, ...stranger });
    compared += 1;
  }
  t.diagnostic(`${compared} procedures compared`);
  assert.ok(compared >= 60);
});

test("taking a grant back closes it at once and tells the guest's open tabs (FR-22, NFR-7)", async () => {
  const s = await setup();
  await join(s, [CHANNEL(s.launch), PAGE(s.brief.id)]);
  const grants = (await api(s.owner.id).guest.list({ workspaceId: s.id })).guests[0].grants;
  const of = (kind) => grants.find((grant) => grant.kind === kind).id;
  sent.length = 0;
  await api(s.owner.id).guest.removeGrant({ workspaceId: s.id, grantId: of("CHANNEL") });
  assert.ok(published().some((notice) => notice.k === "guest.changed" && notice.w === s.id));
  assert.equal(await code(api(s.guest.id).conversation.get({ workspaceId: s.id, conversationId: s.launch })), "NOT_FOUND");
  assert.equal(await prisma.conversationMember.count({ where: { conversationId: s.launch, userId: s.guest.id } }), 0);
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: s.launch } })).memberCount, await prisma.conversationMember.count({ where: { conversationId: s.launch } }));
  // A page also has a live channel of its own, which their token loses.
  await api(s.owner.id).guest.removeGrant({ workspaceId: s.id, grantId: of("PAGE") });
  assert.ok(revoked.includes(s.guest.id));
  assert.equal(await code(api(s.guest.id).page.get({ pageId: s.brief.id })), "NOT_FOUND");
  assert.equal(await code(api(s.owner.id).guest.removeGrant({ workspaceId: s.id, grantId: of("PAGE") })), "NOT_FOUND");
  assert.deepEqual((await prisma.auditEvent.findMany({ where: { workspaceId: s.id, action: "GUEST_GRANT_REMOVED" } })).length, 2);

  // Removing them from the channel itself takes the grant with it.
  await api(s.owner.id).guest.addGrant({ workspaceId: s.id, userId: s.guest.id, grant: CHANNEL(s.launch) });
  await api(s.owner.id).channel.removeMember({ workspaceId: s.id, conversationId: s.launch, userId: s.guest.id });
  assert.equal(await prisma.guestGrant.count({ where: { workspaceId: s.id, userId: s.guest.id } }), 0);
});

test("an admin who can't open a private item is told it exists, not what it is", async () => {
  const s = await setup();
  await api(s.owner.id).workspace.updateMemberRole({ workspaceId: s.id, userId: s.ada.id, role: "ADMIN" });
  const draft = await prisma.page.create({ data: { workspaceId: s.id, position: positionsBetween(null, null, 1)[0], title: "Merger draft", access: "PRIVATE", createdById: s.owner.id, createdByLabel: "Olu Owner", ownerId: s.owner.id } });
  await join(s, [PAGE(draft.id)]);
  assert.equal((await api(s.guest.id).page.get({ pageId: draft.id })).title, "Merger draft");
  const [grant] = (await api(s.ada.id).guest.list({ workspaceId: s.id })).guests[0].grants;
  assert.deepEqual([grant.target.title, grant.target.id, grant.target.available], ["A private page", "", false]);
  assert.equal((await api(s.owner.id).guest.list({ workspaceId: s.id })).guests[0].grants[0].target.title, "Merger draft");
  assert.ok(!(await api(s.ada.id).guest.grantTargets({ workspaceId: s.id, query: "Merger" })).length);
});

test("labels: members hear every guest, a guest only those they meet (FR-23)", async () => {
  const s = await setup();
  const second = await user("Gia Guest");
  await join(s, [CHANNEL(s.launch)]);
  const { url } = await api(s.owner.id).guest.invite({ workspaceId: s.id, emailOrUsername: second.username, grants: [DECISION(s.budget)] });
  await api(second.id).invite.join({ token: tokenOf(url) });
  const ids = async (who) => (await api(who.id).guest.labels({ workspaceId: s.id })).guests.map((guest) => guest.userId).sort();
  assert.deepEqual(await ids(s.ada), [s.guest.id, second.id].sort());
  assert.deepEqual(await ids(s.guest), [s.guest.id]);
  assert.equal(await code(api(s.outsider.id).guest.labels({ workspaceId: s.id })), "NOT_FOUND");
  // What they wrote keeps its label after they leave.
  await api(s.guest.id).message.send({ workspaceId: s.id, conversationId: s.launch, body: "Bye", clientNonce: randomUUID() });
  await api(s.guest.id).workspace.leave({ workspaceId: s.id });
  assert.equal(await membership(s), null);
  assert.ok((await ids(s.ada)).includes(s.guest.id));
});

test("a guest becomes a member: everything opens, and grants and the end date go (FR-26)", async () => {
  const s = await setup();
  await join(s, [CHANNEL(s.launch)], { expiresAt: new Date(Date.now() + 30 * DAY) });
  await api(s.owner.id).guest.promote({ workspaceId: s.id, userId: s.guest.id });
  const row = await membership(s);
  assert.deepEqual([row.role, row.guestExpiresAt, row.guestInvitedById], ["MEMBER", null, null]);
  assert.equal(await prisma.guestGrant.count({ where: { workspaceId: s.id, userId: s.guest.id } }), 0);
  assert.equal((await api(s.guest.id).workspace.getById({ workspaceId: s.id })).id, s.id);
  assert.ok(await prisma.conversationMember.findFirst({ where: { userId: s.guest.id, conversation: { workspaceId: s.id, isGeneral: true } } }));
  assert.deepEqual((await api(s.ada.id).guest.labels({ workspaceId: s.id })).guests, []);
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: s.id, action: "GUEST_PROMOTED" } }), 1);
  assert.equal(await code(api(s.owner.id).guest.promote({ workspaceId: s.id, userId: s.guest.id })), "NOT_FOUND");
});

test("removing a guest ends everything and keeps what they wrote (FR-22)", async () => {
  const s = await setup();
  await join(s, [CHANNEL(s.launch)]);
  const message = await api(s.guest.id).message.send({ workspaceId: s.id, conversationId: s.launch, body: "From outside", clientNonce: randomUUID() });
  await api(s.owner.id).guest.remove({ workspaceId: s.id, userId: s.guest.id });
  assert.equal(await membership(s), null);
  assert.equal(await prisma.conversationMember.count({ where: { workspaceId: s.id, userId: s.guest.id } }), 0);
  assert.equal(await code(api(s.guest.id).guest.sharedWithMe({ workspaceId: s.id })), "NOT_FOUND");
  assert.equal((await api(s.owner.id).message.get({ workspaceId: s.id, messageId: message.id })).body, "From outside");
  // A member is not a guest to remove here.
  assert.equal(await code(api(s.owner.id).guest.remove({ workspaceId: s.id, userId: s.ada.id })), "NOT_FOUND");
});

test("end dates: access stops at the date, the inviter hears once three days before, and the sweep removes them (FR-25)", async () => {
  const s = await setup();
  const expiresAt = new Date(Date.now() + 2.5 * DAY);
  await join(s, [CHANNEL(s.launch)], { expiresAt });
  const deadline = Date.now() + 60_000;
  jobs.length = 0;
  await guestExpirySweep(new Date(), deadline);
  await guestExpirySweep(new Date(), deadline);
  const notices = jobs.filter((job) => job.type === "GUEST_EXPIRING" && job.workspaceId === s.id);
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0].recipientUserIds, [s.owner.id]);
  assert.equal(notices[0].message, "Guest access for Gus Guest ends in 3 days.");

  // A new date: the reminder runs again for it.
  await api(s.owner.id).guest.setExpiry({ workspaceId: s.id, userId: s.guest.id, expiresAt: new Date(Date.now() + 2 * DAY) });
  await guestExpirySweep(new Date(), deadline);
  assert.equal(jobs.filter((job) => job.type === "GUEST_EXPIRING" && job.workspaceId === s.id).length, 2);

  // Past the date nothing opens, even before the sweep.
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: s.id, userId: s.guest.id } }, data: { guestExpiresAt: new Date(Date.now() - 1000) } });
  assert.equal(await code(api(s.guest.id).conversation.get({ workspaceId: s.id, conversationId: s.launch })), "NOT_FOUND");
  sent.length = 0;
  await guestExpirySweep(new Date(), deadline);
  assert.equal(await membership(s), null);
  assert.ok(published().some((notice) => notice.k === "guest.changed" && notice.w === s.id));
  const activity = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: s.id, kind: "MEMBER_REMOVED", subjectId: s.guest.id } });
  assert.deepEqual([activity.summary.previousRole, activity.summary.reason], ["GUEST", "Access ended"]);
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: s.id, action: "GUEST_REMOVED" } }), 1);

  // No end date: nobody is removed.
  await join(s, [CHANNEL(s.launch)]);
  await guestExpirySweep(new Date(Date.now() + 1000 * DAY), deadline);
  assert.ok(await membership(s));
});
