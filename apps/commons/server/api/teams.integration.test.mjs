import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Teams (H7 TDD, test plan; FRD FR-7 to FR-13) against a real database: who
// creates, edits and archives teams and who changes their people; handles;
// limits; @team mentions in discussions, messages, pages and tasks, with the
// 100-person fan-out time; teams in channels, before and after people join;
// private channels; owning teams on decisions and tasks; the team page; live
// notices; and guests, who are refused like strangers.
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
const { withLiveChanges } = jiti("../live/publish.ts");
const { planNotificationDeliveries } = jiti("../services/notification.service.ts");
const { derivePage, setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { createDocFromJson } = jiti("../pages/doc-store.ts");
const { positionsBetween } = jiti("../../lib/pages/order.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
setDeriveSchedulerForTests(async () => undefined);
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const events = [];
notificationQueue.add = async (name, payload, options) => { if (name === "fanout") events.push(payload); return { id: options?.jobId }; };

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
beforeEach(() => { sent.length = 0; events.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

// What the queued events would deliver, and the queue emptied.
async function deliveries() {
  const planned = [];
  for (const payload of events.splice(0)) planned.push(...await planNotificationDeliveries(payload));
  return planned;
}
const mentionsOf = (planned) => planned.filter((item) => item.type === "MENTION" || item.type === "PAGE_MENTION" || item.type === "TASK_MENTION");

const api = (userId) => appRouter.createCaller({
  user: { id: userId }, requestId: `team-${suffix()}`, headers: new Headers(),
  requestMethod: "POST", ip: null, responseHeaders: new Headers(),
});

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `tm_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function setup() {
  const [owner, ada, sam, lina, guest, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Lina Rahman", "Gus Guest", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `tm-${suffix().slice(0, 20)}` });
  for (const person of [ada, sam, lina]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: person.id, role: "MEMBER" });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: guest.id, role: "GUEST" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Databases", body: "Which one?" } });
  events.length = 0;
  sent.length = 0;
  return { ws: { workspaceId: ws.id }, id: ws.id, discussion, owner, ada, sam, lina, guest, outsider };
}

async function channelOf(t, kind, name, members) {
  const conversation = await prisma.conversation.create({ data: { workspaceId: t.id, kind, name, createdById: t.ada.id, createdByLabel: "Ada Lovelace", memberCount: members.length } });
  await prisma.conversationMember.createMany({ data: members.map((member) => ({ conversationId: conversation.id, workspaceId: t.id, userId: member.id })) });
  return conversation;
}

const newTeam = (t, overrides = {}) => api(t.owner.id).team.create({ ...t.ws, name: "Platform", handle: "platform", memberIds: [], leadIds: [], ...overrides });
const ids = (rows) => rows.map((row) => row.userId).sort();
const people = async (conversationId) => ids(await prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true } }));
const sorted = (...users) => users.map((item) => item.id).sort();
const code = (expected, message) => (error) => {
  assert.equal(error.code, expected, `${error.code}: ${error.message}`);
  if (message) assert.match(error.message, message);
  return true;
};

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("managers create and edit teams; handles are checked; activity, live notices and TEAM_ADDED follow (FR-7, FR-8)", async () => {
  const t = await setup();
  await assert.rejects(api(t.ada.id).team.create({ ...t.ws, name: "Mine", handle: "mine", memberIds: [], leadIds: [] }), code("FORBIDDEN"));
  await assert.rejects(newTeam(t, { memberIds: [t.guest.id] }), code("BAD_REQUEST", /Guests can't join teams\./));
  await assert.rejects(newTeam(t, { memberIds: [t.outsider.id] }), code("BAD_REQUEST"));
  await assert.rejects(newTeam(t, { handle: "No spaces" }), code("BAD_REQUEST"));
  await assert.rejects(newTeam(t, { handle: "here" }), code("BAD_REQUEST"));
  await assert.rejects(newTeam(t, { handle: t.ada.username }), code("CONFLICT", /member's username/));

  const team = await withLiveChanges(() => newTeam(t, { description: "Runs the platform", memberIds: [t.owner.id, t.sam.id], leadIds: [t.ada.id] }));
  assert.deepEqual({ handle: team.handle, memberCount: team.memberCount, archived: team.archived }, { handle: "platform", memberCount: 3, archived: false });
  assert.ok(published().some((notice) => notice.k === "team.changed" && notice.channel === `ws:${t.id}`));
  const created = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: t.id, kind: "TEAM_CREATED" } });
  assert.equal(created.subjectId, team.id);
  // Everyone added hears, except the person who added themselves.
  const added = await deliveries();
  assert.deepEqual(added.map((item) => [item.type, item.recipientUserId]).sort(), [t.ada, t.sam].map((item) => ["TEAM_ADDED", item.id]).sort());

  await assert.rejects(newTeam(t), code("CONFLICT", /already a team/));
  const view = await api(t.sam.id).team.get({ ...t.ws, handle: "platform" });
  assert.deepEqual([view.members[0].userId, view.members[0].isLead, view.canManage, view.canManageMembers], [t.ada.id, true, false, false]);
  assert.equal((await api(t.ada.id).team.get({ ...t.ws, handle: "platform" })).canManageMembers, true, "a lead manages people");

  // A lead does not edit the team itself.
  await assert.rejects(api(t.ada.id).team.update({ teamId: team.id, name: "Infra" }), code("FORBIDDEN"));
  await api(t.owner.id).team.update({ teamId: team.id, name: "Infra", handle: "infra", description: null });
  const edited = await api(t.owner.id).team.get({ ...t.ws, handle: "infra" });
  assert.deepEqual([edited.name, edited.description], ["Infra", null]);
  await assert.rejects(api(t.owner.id).team.get({ ...t.ws, handle: "platform" }), code("NOT_FOUND"));
  assert.equal(await prisma.activityEvent.count({ where: { workspaceId: t.id, kind: "TEAM_UPDATED" } }), 1);
});

test("leads change people, others don't; one event per change; leaving the workspace leaves its teams (FR-8)", async () => {
  const t = await setup();
  const team = await newTeam(t, { leadIds: [t.ada.id] });
  events.length = 0;
  await assert.rejects(api(t.sam.id).team.addMembers({ teamId: team.id, userIds: [t.sam.id] }), code("FORBIDDEN"));
  await assert.rejects(api(t.ada.id).team.addMembers({ teamId: team.id, userIds: [t.guest.id] }), code("BAD_REQUEST", /Guests can't join teams\./));
  assert.deepEqual(await api(t.ada.id).team.addMembers({ teamId: team.id, userIds: [t.sam.id, t.lina.id, t.ada.id] }), { added: 2 });
  assert.deepEqual((await deliveries()).map((item) => item.recipientUserId).sort(), sorted(t.sam, t.lina));
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: t.id, kind: "TEAM_MEMBERS_CHANGED" } });
  assert.deepEqual([event.summary.added, event.summary.removed], [2, 0]);

  await api(t.ada.id).team.setLead({ teamId: team.id, userId: t.sam.id, lead: true });
  await api(t.ada.id).team.removeMember({ teamId: team.id, userId: t.lina.id });
  await assert.rejects(api(t.ada.id).team.removeMember({ teamId: team.id, userId: t.lina.id }), code("NOT_FOUND"));
  assert.equal(await prisma.activityEvent.count({ where: { workspaceId: t.id, kind: "TEAM_MEMBERS_CHANGED" } }), 3);
  assert.deepEqual((await api(t.lina.id).team.memberships(t.ws)).map((row) => [row.userId, row.isLead]).sort(), [[t.ada.id, true], [t.sam.id, true]].sort());

  await api(t.sam.id).workspace.leave(t.ws);
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id, userId: t.sam.id } }), 0);
});

test("limits: 100 active teams in a workspace and 500 people in a team (FR-7)", async () => {
  const t = await setup();
  await prisma.team.createMany({ data: Array.from({ length: 100 }, (_, index) => ({ workspaceId: t.id, name: `Team ${index}`, handle: `team-${index}`, createdByLabel: "Olu Owner", ...(index === 0 ? { archivedAt: new Date() } : {}) })) });
  await newTeam(t);
  await assert.rejects(newTeam(t, { handle: "one-more" }), code("BAD_REQUEST", /100 active teams/));
  const archived = await prisma.team.findFirstOrThrow({ where: { workspaceId: t.id, handle: "team-0" } });
  await assert.rejects(api(t.owner.id).team.setArchived({ teamId: archived.id, archived: false }), code("BAD_REQUEST", /100 active teams/));
});

test("@team in a discussion, a reply, a message and a task tells each member once; the writer, guests and archived teams are left out (FR-9, FR-10)", async () => {
  const t = await setup();
  const team = await newTeam(t, { handle: "design-ops", memberIds: [t.owner.id, t.ada.id, t.sam.id] });
  // Written directly: a guest in a team never hears, whatever put them there.
  await prisma.teamMember.create({ data: { teamId: team.id, workspaceId: t.id, userId: t.guest.id } });
  events.length = 0;
  const told = async () => mentionsOf(await deliveries());

  await api(t.ada.id).discussion.create({ ...t.ws, title: "Tokens", body: `Hi @design-ops and @${t.sam.username}, a look?` });
  let planned = await told();
  assert.deepEqual(ids(planned.map((item) => ({ userId: item.recipientUserId }))), sorted(t.owner, t.sam));
  assert.match(planned.find((item) => item.recipientUserId === t.owner.id).message, /@design-ops/);
  assert.doesNotMatch(planned.find((item) => item.recipientUserId === t.sam.id).message, /@design-ops/, "a mention by name wins");

  await api(t.lina.id).comment.create({ discussionId: t.discussion.id, body: "Ask @design-ops." });
  assert.equal((await told()).length, 3);

  const { id: conversationId } = await channelOf(t, "PUBLIC_CHANNEL", "launch", [t.owner, t.ada, t.lina]);
  const message = await api(t.owner.id).message.send({ ...t.ws, conversationId, body: "Morning @lunch", clientNonce: randomUUID() });
  assert.deepEqual(await told(), []);
  // Editing the team in tells its people who are in the channel.
  const messageId = message.id ?? message.message.id;
  await api(t.owner.id).message.edit({ ...t.ws, conversationId, messageId, body: "Morning @design-ops" });
  assert.deepEqual((await told()).map((item) => item.recipientUserId), [t.ada.id], "Sam is not in the channel");
  await api(t.owner.id).message.edit({ ...t.ws, conversationId, messageId, body: "Good morning @design-ops" });
  assert.deepEqual(await told(), [], "an edit that keeps the mention tells nobody again");

  const task = await api(t.ada.id).task.create({ ...t.ws, title: "Audit tokens", description: "With @design-ops" });
  planned = (await deliveries()).filter((item) => /mentioned/.test(item.message));
  assert.deepEqual(planned.map((item) => item.recipientUserId).sort(), sorted(t.owner, t.sam));
  assert.ok(planned.every((item) => item.message.includes("mentioned @design-ops in")));
  const { updatedAt } = await prisma.task.findUniqueOrThrow({ where: { id: task.id }, select: { updatedAt: true } });
  await api(t.ada.id).task.update({ ...t.ws, taskId: task.id, expectedUpdatedAt: updatedAt, description: "With @design-ops, soon" });
  assert.deepEqual((await deliveries()).filter((item) => /mentioned/.test(item.message)), []);

  await api(t.owner.id).team.setArchived({ teamId: team.id, archived: true });
  events.length = 0;
  await api(t.ada.id).discussion.create({ ...t.ws, title: "Again", body: "Hi @design-ops" });
  assert.deepEqual(await told(), []);
});

test("a person's username wins over a team's handle (FR-10)", async () => {
  const t = await setup();
  const username = `atlas_${suffix().slice(0, 8)}`;
  await newTeam(t, { handle: username, memberIds: [t.ada.id, t.sam.id] });
  // Lina's account takes the handle as her username after the team exists.
  await prisma.user.update({ where: { id: t.lina.id }, data: { username } });
  events.length = 0;
  await api(t.owner.id).discussion.create({ ...t.ws, title: "Maps", body: `Ask @${username}` });
  assert.deepEqual(mentionsOf(await deliveries()).map((item) => item.recipientUserId), [t.lina.id]);
});

test("@team on a page tells the members who can read it, once a block, when it is first written (FR-10)", async () => {
  const t = await setup();
  await newTeam(t, { memberIds: [t.ada.id, t.sam.id, t.owner.id] });
  events.length = 0;
  const doc = (...lines) => Buffer.from(createDocFromJson({ type: "doc", content: lines.map(([blockId, text]) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text }] })) }));
  const page = async (access, state) => {
    const [position] = positionsBetween(null, null, 1);
    const created = await prisma.page.create({ data: { workspaceId: t.id, position, title: "Runbook", access, createdById: t.owner.id, createdByLabel: "Olu Owner", ownerId: t.owner.id, lastEditedById: t.owner.id, docState: state } });
    await withLiveChanges(() => derivePage(created.id, { force: true }));
    return created;
  };
  const created = await page("WORKSPACE", doc(["b1", "Ask @platform or @nobody"]));
  const planned = mentionsOf(await deliveries());
  assert.deepEqual(planned.map((item) => item.recipientUserId).sort(), sorted(t.ada, t.sam));
  assert.ok(planned.every((item) => item.message.includes("@platform")));

  await prisma.page.update({ where: { id: created.id }, data: { docState: doc(["b1", "Please ask @platform or @nobody"]) } });
  await withLiveChanges(() => derivePage(created.id, { force: true }));
  assert.deepEqual(mentionsOf(await deliveries()), [], "the same block does not tell them again");

  await page("PRIVATE", doc(["b1", "Ask @platform"]));
  assert.deepEqual(mentionsOf(await deliveries()), [], "a private page tells nobody");
});

test("100 people are told in under 200 ms; over 100 tells nobody and says so in the composer (FR-10, NFR)", async () => {
  const t = await setup();
  const crowd = Array.from({ length: 101 }, () => suffix());
  await prisma.user.createMany({ data: crowd.map((unique) => ({ id: `c${unique.slice(0, 24)}`, email: `${unique}@example.test`, username: `tm_${unique.slice(0, 20)}`, name: "Crowd" })) });
  const crowdIds = crowd.map((unique) => `c${unique.slice(0, 24)}`);
  createdUserIds.push(...crowdIds);
  await prisma.workspaceMember.createMany({ data: crowdIds.map((userId) => ({ workspaceId: t.id, userId, role: "MEMBER" })) });
  const team = await newTeam(t, { handle: "everyone-eng", memberIds: crowdIds.slice(0, 100) });
  events.length = 0;
  const discussion = { kind: "discussion_created", requestId: "r", occurredAt: new Date().toISOString(), actorUserId: t.owner.id, workspaceId: t.id, discussionId: t.discussion.id, title: "All", body: "Hi @everyone-eng" };
  await planNotificationDeliveries(discussion); // connections warm
  // The best of three: this measures the work, not a busy machine.
  let best = Infinity;
  let planned = [];
  for (let run = 0; run < 3; run += 1) {
    const started = performance.now();
    planned = mentionsOf(await planNotificationDeliveries(discussion));
    best = Math.min(best, performance.now() - started);
  }
  assert.equal(planned.length, 100);
  assert.ok(best < 200, `planned in ${Math.round(best)} ms`);

  assert.equal((await api(t.ada.id).team.mentionable({ ...t.ws, query: "every" }))[0].tooLarge, false);
  await api(t.owner.id).team.addMembers({ teamId: team.id, userIds: [crowdIds[100]] });
  assert.deepEqual(mentionsOf(await planNotificationDeliveries(discussion)), []);
  assert.deepEqual((await api(t.ada.id).team.mentionable({ ...t.ws, query: "every" })).map((item) => [item.handle, item.memberCount, item.tooLarge]), [["everyone-eng", 101, true]]);
});

test("a team in a private channel: its people join, later joiners follow, leavers who came through it go, others stay (FR-11)", async () => {
  const t = await setup();
  const team = await newTeam(t, { memberIds: [t.ada.id, t.sam.id] });
  const channel = await channelOf(t, "PRIVATE_CHANNEL", "launch-secret", [t.ada]);
  events.length = 0;
  const input = { teamId: team.id, conversationId: channel.id };
  // Sam is in the team but cannot see the channel; the owner is not in it either.
  await assert.rejects(api(t.sam.id).team.addToChannel(input), code("NOT_FOUND"));
  await assert.rejects(api(t.owner.id).team.addToChannel(input), code("NOT_FOUND"));

  sent.length = 0;
  assert.deepEqual(await withLiveChanges(() => api(t.ada.id).team.addToChannel(input)), { added: 1 });
  assert.deepEqual(await people(channel.id), sorted(t.ada, t.sam));
  // The private channel's name and id never reach the workspace's live channel.
  assert.ok(!JSON.stringify(sent.filter((batch) => batch.channel === `ws:${t.id}`)).includes(channel.id));
  assert.ok(!JSON.stringify(sent).includes("launch-secret"));
  assert.ok(sent.some((batch) => batch.channel !== `ws:${t.id}` && JSON.stringify(batch).includes(channel.id)));
  assert.deepEqual((await deliveries()).map((item) => [item.type, item.recipientUserId]), [["CHANNEL_ADDED", t.sam.id]]);
  const roster = await api(t.ada.id).channel.members({ ...t.ws, conversationId: channel.id });
  assert.deepEqual(roster.map((member) => [member.id, member.viaTeam]).sort(), [[t.ada.id, null], [t.sam.id, "platform"]].sort());

  // The team page lists the channel only for people in it.
  assert.deepEqual((await api(t.sam.id).team.get({ ...t.ws, handle: "platform" })).channels.map((item) => item.id), [channel.id]);
  assert.deepEqual((await api(t.owner.id).team.get({ ...t.ws, handle: "platform" })).channels, []);
  assert.deepEqual((await api(t.sam.id).team.inChannel({ ...t.ws, conversationId: channel.id })).map((item) => item.handle), ["platform"]);
  await assert.rejects(api(t.owner.id).team.inChannel({ ...t.ws, conversationId: channel.id }), code("NOT_FOUND"));

  // Someone who joins the team later joins the channel; leaving undoes it.
  await api(t.owner.id).team.addMembers({ teamId: team.id, userIds: [t.lina.id] });
  assert.deepEqual(await people(channel.id), sorted(t.ada, t.sam, t.lina));
  await api(t.owner.id).team.removeMember({ teamId: team.id, userId: t.lina.id });
  await api(t.owner.id).team.removeMember({ teamId: team.id, userId: t.ada.id });
  assert.deepEqual(await people(channel.id), sorted(t.ada, t.sam), "Ada was there before the team");
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: channel.id } })).memberCount, 2);

  // Another team that also brings Sam in keeps him.
  const second = await newTeam(t, { name: "Infra", handle: "infra", memberIds: [t.sam.id] });
  await api(t.ada.id).team.addToChannel({ teamId: second.id, conversationId: channel.id });
  assert.deepEqual(await api(t.ada.id).team.removeFromChannel(input), { removed: 0 });
  assert.deepEqual(await people(channel.id), sorted(t.ada, t.sam));
  assert.deepEqual(await api(t.ada.id).team.removeFromChannel({ teamId: second.id, conversationId: channel.id }), { removed: 1 });
  assert.deepEqual(await people(channel.id), sorted(t.ada));
});

test("archived teams and #general are refused; only stewards add a team to a channel (FR-9, FR-11)", async () => {
  const t = await setup();
  const team = await newTeam(t, { memberIds: [t.sam.id] });
  const channel = await channelOf(t, "PUBLIC_CHANNEL", "design", [t.ada, t.sam]);
  await assert.rejects(api(t.sam.id).team.addToChannel({ teamId: team.id, conversationId: channel.id }), code("FORBIDDEN"));
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: t.id, isGeneral: true } });
  await assert.rejects(api(t.owner.id).team.addToChannel({ teamId: team.id, conversationId: general.id }), code("BAD_REQUEST"));

  await api(t.owner.id).team.setArchived({ teamId: team.id, archived: true });
  await assert.rejects(api(t.owner.id).team.addToChannel({ teamId: team.id, conversationId: channel.id }), code("CONFLICT"));
  await assert.rejects(api(t.owner.id).team.addMembers({ teamId: team.id, userIds: [t.lina.id] }), code("CONFLICT"));
  assert.deepEqual(await api(t.ada.id).team.list(t.ws), []);
  assert.deepEqual((await api(t.ada.id).team.list({ ...t.ws, archived: true })).map((item) => [item.handle, item.archived]), [["platform", true]]);
  assert.deepEqual(await api(t.ada.id).team.mentionable({ ...t.ws, query: "" }), []);
  const restored = await api(t.owner.id).team.setArchived({ teamId: team.id, archived: false });
  assert.equal(restored.archived, false);
  assert.deepEqual((await prisma.activityEvent.findMany({ where: { workspaceId: t.id, kind: { in: ["TEAM_ARCHIVED", "TEAM_RESTORED"] } }, orderBy: { createdAt: "asc" } })).map((event) => event.kind), ["TEAM_ARCHIVED", "TEAM_RESTORED"]);
});

test("one owning team on a decision and a task, recorded and listed on the team's page (FR-12, FR-13)", async () => {
  const t = await setup();
  const team = await newTeam(t, { memberIds: [t.ada.id] });
  const proposed = await api(t.ada.id).decision.create({ ...t.ws, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(), question: "Which database?", outcome: "PostgreSQL", rationale: "One database to run" });
  const change = (who, teamId, version) => api(who.id).decisionDetails.setTeam({ ...t.ws, decisionId: proposed.id, expectedVersion: version, teamId });
  await assert.rejects(change(t.sam, team.id, proposed.version), code("FORBIDDEN"));
  await change(t.ada, team.id, proposed.version);
  const row = await prisma.decision.findUniqueOrThrow({ where: { id: proposed.id } });
  assert.equal(row.teamId, team.id);
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: t.id, kind: "DECISION_DETAILS_CHANGED" } });
  assert.equal(event.summary.change, "team");

  const task = await api(t.sam.id).task.create({ ...t.ws, title: "Index it", teamId: team.id });
  const done = await api(t.sam.id).task.create({ ...t.ws, title: "Done already", teamId: team.id, status: "DONE" });
  const owned = (kind, extra = {}) => api(t.lina.id).team.owned({ teamId: team.id, kind, ...extra });
  assert.deepEqual((await owned("decisions")).items.map((item) => [item.id, item.status]), [[proposed.id, "PROPOSED"]]);
  assert.deepEqual((await owned("decisions", { status: "DECIDED" })).items, []);
  assert.deepEqual((await owned("tasks")).items.map((item) => item.id), [task.id]);
  assert.deepEqual((await owned("tasks", { status: "DONE" })).items.map((item) => item.id), [done.id]);

  // Another workspace's team is not one of this workspace's, and an archived one can't be chosen.
  const other = await setup();
  const foreign = await newTeam(other);
  await assert.rejects(change(t.ada, foreign.id, row.version), (error) => ["NOT_FOUND", "BAD_REQUEST"].includes(error.code));
  await api(t.owner.id).team.setArchived({ teamId: team.id, archived: true });
  assert.equal((await owned("decisions")).items.length, 1, "an archived team keeps what it owns");
  await change(t.ada, null, row.version);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: proposed.id } })).teamId, null);
});

test("guests and strangers cannot see or change teams (FR-13)", async () => {
  const t = await setup();
  const team = await newTeam(t, { memberIds: [t.ada.id] });
  for (const who of [t.guest, t.outsider]) {
    const caller = api(who.id).team;
    for (const call of [
      () => caller.list(t.ws), () => caller.get({ ...t.ws, handle: "platform" }), () => caller.mentionable({ ...t.ws, query: "" }), () => caller.memberships(t.ws),
      () => caller.owned({ teamId: team.id, kind: "tasks" }), () => caller.addMembers({ teamId: team.id, userIds: [t.sam.id] }), () => caller.update({ teamId: team.id, name: "X" }),
      () => caller.setArchived({ teamId: team.id, archived: true }),
    ]) await assert.rejects(call(), code("NOT_FOUND"));
  }
  // Nor can what a guest writes mention one (FR-24).
  const event = (who) => ({ kind: "discussion_created", requestId: "r", occurredAt: new Date().toISOString(), actorUserId: who.id, workspaceId: t.id, discussionId: t.discussion.id, title: "Hi", body: "Hi @platform" });
  assert.deepEqual(mentionsOf(await planNotificationDeliveries(event(t.guest))), []);
  assert.deepEqual(mentionsOf(await planNotificationDeliveries(event(t.owner))).map((item) => item.recipientUserId), [t.ada.id]);
});
