import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import argon2 from "argon2";
import createJiti from "jiti";

// Required two-step (H7 TDD, Required two-step; FRD FR-81 to FR-87) against a
// real database and Redis. The heart is a sweep: every procedure of the API is
// called by someone the rule holds back, and nothing of the workspace may come
// out, by its id or by the id of anything in it. Then each way in that is not
// tRPC, allowed and refused, and the owner's side of the rule.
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
const { liveChannelsFor, docChannelsFor } = jiti("../live/token.ts");
const { startSession } = jiti("../services/auth.service.ts");
const { pushService } = jiti("../services/push.service.ts");
const { buildDigest } = jiti("../services/digest/digest.service.ts");
const { setStorageForTests } = jiti("../services/files/storage.ts");
const { base32Decode, hotp, stepAt } = jiti("../services/totp.ts");
const { runAsViewer, heldPairs } = jiti("../two-step/requirement.ts");
const { handleRest } = jiti("../rest/router.ts");
const { positionsBetween } = jiti("../../lib/pages/order.ts");
const { workspaceChannel } = jiti("@repo/validators/live");
const { GET: fileRoute } = jiti("../../app/api/files/[id]/route.ts");
const { GET: pageExportRoute } = jiti("../../app/api/pages/[pageId]/export/route.ts");
const { GET: adrRoute } = jiti("../../app/api/decisions/[decisionId]/adr/route.ts");
const { GET: adrZipRoute } = jiti("../../app/api/workspaces/[workspaceId]/adr/route.ts");
const { GET: auditRoute } = jiti("../../app/api/workspaces/[workspaceId]/audit/route.ts");
const { GET: exportRoute } = jiti("../../app/api/exports/[exportId]/route.ts");
const { POST: openedRoute } = jiti("../../app/api/push/opened/route.ts");

setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });
setStorageForTests({ signDownload: async (key) => `https://files.example/${key}` });

const sent = [];
const revoked = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async (userId) => { revoked.push(userId); },
  publishDoc: async () => undefined,
});
const published = (kind) => sent.flatMap((batch) => batch.notices.filter((notice) => notice.k === kind).map((notice) => ({ channel: batch.channel, ...notice })));
beforeEach(() => { sent.length = 0; revoked.length = 0; });

const createdUserIds = [];
const suffix = () => randomUUID().replaceAll("-", "");
const client = { device: "Chrome on Windows", userAgent: "test", country: null };

after(async () => {
  setLiveDriverForTests(undefined);
  setStorageForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// A person, with two-step or without, and one signed-in session.
async function person(name, { twoStep = false, method = "PASSWORD", ssoWorkspaceId = null } = {}) {
  const unique = suffix();
  const row = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ts_${unique.slice(0, 20)}`, name, ...(twoStep ? { totpEnabledAt: new Date(), totpSecret: "sealed" } : {}) } });
  createdUserIds.push(row.id);
  return { ...row, ...(await session(row.id, method, ssoWorkspaceId)) };
}
async function session(userId, method = "PASSWORD", ssoWorkspaceId = null) {
  const { accessToken } = await startSession(userId, client, "SIGNED_IN", method, ssoWorkspaceId);
  const { id } = await prisma.userSession.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });
  return { sessionId: id, accessToken };
}
const api = (who) => appRouter.createCaller({
  user: { id: who.id, sessionId: who.sessionId }, requestId: `tsr-${suffix()}`, headers: new Headers(),
  requestMethod: "POST", ip: "203.0.113.7", responseHeaders: new Headers(),
});
const request = (who, path, init = {}) => new Request(`http://localhost:3000${path}`, { ...init, headers: { authorization: `Bearer ${who.accessToken}`, ...init.headers } });
const params = (value) => ({ params: Promise.resolve(value) });
const code = (promise) => promise.then(() => "OK", (error) => error.code);
const turnOnTwoStep = (who) => prisma.user.update({ where: { id: who.id }, data: { totpEnabledAt: new Date(), totpSecret: "sealed" } });

// A workspace with one of everything, each named with the marker, and one
// person in each position. The rule is still off.
const MARKER = "Zebracorn";
async function setup() {
  const owner = await person("Olu Owner", { twoStep: true });
  const ws = await api(owner).workspace.create({ name: "Acme Platform", slug: `ts-${suffix().slice(0, 20)}` });
  const workspaceId = ws.id;
  const [admin, member, guest, google] = await Promise.all([person("Ada Admin"), person("Mo Member"), person("Gus Guest"), person("Goo Google", { method: "GOOGLE" })]);
  const sso = await person("Sid Single", { method: "SSO", ssoWorkspaceId: workspaceId });
  const join = (who, role) => prisma.workspaceMember.create({ data: { workspaceId, userId: who.id, role } });
  await join(admin, "ADMIN");
  for (const who of [member, google, sso]) await join(who, "MEMBER");
  await join(guest, "GUEST");

  const channelId = (await api(owner).channel.create({ workspaceId, name: `launch-${suffix().slice(0, 6)}`, visibility: "PUBLIC" })).conversationId;
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId, isGeneral: true } });
  for (const who of [admin, member, google, sso, guest]) {
    await prisma.conversationMember.create({ data: { conversationId: channelId, workspaceId, userId: who.id } });
  }
  const message = await api(owner).message.send({ workspaceId, conversationId: channelId, body: `${MARKER} message`, clientNonce: randomUUID() });
  const messageId = (await prisma.message.findFirstOrThrow({ where: { conversationId: channelId, body: { contains: MARKER } } })).id;
  assert.ok(message);
  const [position] = positionsBetween(null, null, 1);
  const page = await prisma.page.create({ data: { workspaceId, position, title: `${MARKER} page`, access: "WORKSPACE", createdById: owner.id, createdByLabel: "Olu Owner", ownerId: owner.id } });
  const discussion = await prisma.discussion.create({ data: { workspaceId, authorId: member.id, title: `${MARKER} discussion`, body: `${MARKER} body` } });
  const comment = await prisma.comment.create({ data: { workspaceId, discussionId: discussion.id, authorId: member.id, body: `${MARKER} reply`, depth: 0 } });
  const proposed = await api(owner).decision.create({ workspaceId, sourceDiscussionId: discussion.id, idempotencyKey: randomUUID(), question: `${MARKER} decision?`, outcome: "Yes", rationale: "Because" });
  await api(owner).decision.finalize({ workspaceId, decisionId: proposed.id, expectedVersion: proposed.version });
  const task = await api(owner).task.create({ workspaceId, title: `${MARKER} task`, assigneeId: member.id });
  const taskId = (await prisma.task.findFirstOrThrow({ where: { workspaceId, title: { contains: MARKER } } })).id;
  assert.ok(task);
  for (const [kind, target, access] of [["CHANNEL", { conversationId: channelId }, "PARTICIPATE"], ["PAGE", { pageId: page.id }, "COMMENT"], ["DECISION", { decisionId: proposed.id }, "PARTICIPATE"]]) {
    await prisma.guestGrant.create({ data: { workspaceId, userId: guest.id, kind, access, grantedById: owner.id, ...target } });
  }
  const attachment = await prisma.attachment.create({ data: { workspaceId, uploaderId: owner.id, key: `files/${suffix()}`, fileName: `${MARKER}.png`, contentType: "image/png", size: 10, status: "ATTACHED", pageId: page.id } });
  const notify = async (who) => prisma.notification.create({ data: { workspaceId, recipientUserId: who.id, actorUserId: owner.id, type: "MENTION", message: `${MARKER} mention`, discussionId: discussion.id, dedupeKey: suffix() } });
  const notifications = Object.fromEntries(await Promise.all(Object.entries({ admin, member, guest, google, sso }).map(async ([key, who]) => [key, await notify(who)])));
  const reminder = await prisma.reminder.create({ data: { workspaceId, userId: member.id, note: `${MARKER} reminder`, remindAt: new Date(Date.now() + 86_400_000) } });
  const scheduled = await prisma.scheduledMessage.create({ data: { workspaceId, authorId: member.id, conversationId: channelId, body: `${MARKER} later`, sendAt: new Date(Date.now() + 86_400_000), timeZone: "UTC" } });
  const team = await prisma.team.create({ data: { workspaceId, name: `${MARKER} team`, handle: "zebras", createdByLabel: "Olu Owner", members: { create: { userId: member.id } } } });
  // Everyone has a workspace of their own that asks for nothing.
  const elsewhere = {};
  for (const who of [admin, member, guest, google, sso]) elsewhere[who.id] = (await api(who).workspace.create({ name: "Their own", slug: `own-${suffix().slice(0, 20)}` })).id;
  return {
    elsewhere, workspaceId, owner, admin, member, guest, google, sso, notifications,
    ids: {
      workspaceId, conversationId: channelId, channelId, generalId: general.id, messageId, pageId: page.id, discussionId: discussion.id, commentId: comment.id,
      decisionId: proposed.id, taskId, attachmentId: attachment.id, reminderId: reminder.id, scheduledId: scheduled.id, teamId: team.id, handle: "zebras",
    },
  };
}
const require2 = (s, required = true) => api(s.owner).twoStepRule.set({ workspaceId: s.workspaceId, required });

// Every procedure, by its path.
const procedures = Object.entries(appRouter._def.procedures).map(([path, procedure]) => ({ path, type: procedure._def.type }));
const at = (who, path) => path.split(".").reduce((node, key) => node[key], api(who));

test("naming the workspace is refused by every procedure, whoever the person is, and the refusal says why (FR-82, FR-84)", async () => {
  const s = await setup();
  await require2(s);
  const open = ["workspace.leave"];
  for (const role of ["admin", "member", "guest", "google"]) {
    const through = [];
    for (const { path } of procedures) {
      if (open.includes(path)) continue;
      const error = await at(s[role], path)({ workspaceId: s.workspaceId }).then(() => null, (reason) => reason);
      if (error?.code !== "FORBIDDEN" || error.cause?.workspaceId !== s.workspaceId) through.push(`${path}: ${error?.code ?? "answered"}`);
    }
    assert.deepEqual(through, [], role);
  }
  assert.ok(procedures.length > 250, `the sweep saw ${procedures.length} procedures`);
  const error = await api(s.member).workspace.getById({ workspaceId: s.workspaceId }).catch((reason) => reason);
  assert.equal(error.message, "Acme Platform requires two-step sign-in. Turn it on to open this workspace.");
});

// What a query answers when given the ids of everything in the workspace:
// under its own id, under that of another workspace of theirs, and under
// none. A schema takes the ids it knows.
async function contentSeen(who, s) {
  const { workspaceId, generalId: _general, ...items } = s.ids;
  const seen = [];
  const inputs = [undefined, {}, { query: MARKER }, { all: true }, ...[workspaceId, s.elsewhere[who.id]].map((named) => ({ workspaceId: named, ...items, query: MARKER })), items];
  const queries = procedures.filter(({ type }) => type === "query").map(({ path }) => path);
  // A few at a time: each waits on the database.
  await Promise.all(Array.from({ length: 10 }, async () => {
    for (let path = queries.pop(); path; path = queries.pop()) {
      for (const input of inputs) {
        const answer = await at(who, path)(input).catch((error) => {
          // Refused, or not a question it takes; never a fault of the query.
          assert.notEqual(error.code, "INTERNAL_SERVER_ERROR", `${path}: ${error.message}`);
          return null;
        });
        if (answer && JSON.stringify(answer).includes(MARKER)) { seen.push(path); break; }
      }
    }
  }));
  return seen.sort();
}

test("no query gives anything of the workspace away by an item's id or in a list across workspaces, until two-step is on (FR-84)", async () => {
  const s = await setup();
  const before = Object.fromEntries(await Promise.all(["admin", "member", "guest", "sso"].map(async (role) => [role, await contentSeen(s[role], s)])));
  // The sweep can see: these are the lists and items of the inventory.
  for (const path of ["search.query", "home.needsYou", "home.recentDecisions", "notification.listForUser", "reminder.list", "schedule.list", "page.get", "message.list", "task.mine"]) {
    assert.ok(before.member.includes(path), `${path} shows a member the content (saw ${before.member.join(", ")})`);
  }
  for (const path of ["message.list", "page.get", "notification.listForUser"]) assert.ok(before.guest.includes(path), `${path} shows a guest the content`);

  await require2(s);
  for (const role of ["admin", "member", "guest"]) assert.deepEqual(await contentSeen(s[role], s), [], role);
  // Signed in through this workspace's own SSO: nothing changes (FR-83).
  assert.deepEqual(await contentSeen(s.sso, s), before.sso);

  await turnOnTwoStep(s.member);
  await turnOnTwoStep(s.guest);
  assert.deepEqual(await contentSeen(s.member, s), before.member);
  assert.deepEqual(await contentSeen(s.guest, s), before.guest);
});

test("nothing can be written by an item's id either (FR-84)", async () => {
  const s = await setup();
  await require2(s);
  const { ids } = s;
  // Under the name of another workspace, where the first check can't see it.
  const writes = (who, workspaceId = s.elsewhere[who.id]) => [
    api(who).message.send({ workspaceId, conversationId: ids.conversationId, body: "hello", clientNonce: randomUUID() }),
    api(who).message.react({ workspaceId, messageId: ids.messageId, emoji: "👍" }),
    api(who).conversation.markRead({ workspaceId, conversationId: ids.conversationId }),
    api(who).page.update({ pageId: ids.pageId, title: "Changed" }),
    api(who).reminder.delete({ reminderId: ids.reminderId }),
    api(who).schedule.cancel({ scheduledId: ids.scheduledId }),
  ];
  for (const role of ["admin", "member", "guest"]) {
    for (const [index, write] of (await Promise.all(writes(s[role]).map(code))).entries()) assert.notEqual(write, "OK", `${role}, write ${index}`);
  }
  // Nor is what waits for them marked read: they still have it afterwards.
  assert.equal(await code(api(s.member).notification.markAsRead({ notificationId: s.notifications.member.id })), "NOT_FOUND");
  await api(s.member).notification.markAllAsRead({});
  await api(s.member).home.dismissAll();
  assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: s.notifications.member.id } })).readAt, null);
  await turnOnTwoStep(s.member);
  assert.equal(await code(api(s.member).conversation.markRead({ workspaceId: s.workspaceId, conversationId: ids.conversationId })), "OK");
  assert.equal(await code(api(s.member).notification.markAsRead({ notificationId: s.notifications.member.id })), "OK");
});

test("a session of this workspace's SSO is exempt; another workspace's, Google's and a password's are not (FR-83)", async () => {
  const s = await setup();
  const other = await setup();
  await require2(s);
  const open = (who) => code(api(who).workspace.getById({ workspaceId: s.workspaceId }));
  assert.equal(await open(s.sso), "OK");
  assert.equal(await open(s.google), "FORBIDDEN");
  // The same person, other ways in.
  assert.equal(await open({ ...s.sso, ...(await session(s.sso.id)) }), "FORBIDDEN");
  assert.equal(await open({ ...s.sso, ...(await session(s.sso.id, "SSO", other.workspaceId)) }), "FORBIDDEN");
  assert.equal(await open({ id: s.sso.id, sessionId: undefined }), "FORBIDDEN");
  // Somebody else's session id does not help, nor one that ended.
  assert.equal(await open({ id: s.member.id, sessionId: s.sso.sessionId }), "FORBIDDEN");
  await prisma.userSession.update({ where: { id: s.sso.sessionId }, data: { endedAt: new Date() } });
  assert.equal(await open(s.sso), "FORBIDDEN");
});

test("nobody is signed out, and everything else of theirs keeps working (FR-82)", async () => {
  const s = await setup();
  const mine = { id: s.elsewhere[s.member.id] };
  await require2(s);
  assert.equal(await prisma.userSession.count({ where: { id: s.member.sessionId, endedAt: null } }), 1);
  const { items } = await api(s.member).workspace.listForUser({});
  assert.deepEqual(items.map((item) => [item.name, item.twoStepNeeded]).sort(), [["Acme Platform", true], ["Their own", false]]);
  assert.equal((await api(s.member).workspace.getById({ workspaceId: mine.id })).name, "Their own");
  assert.equal((await api(s.member).security.twoStep()).enabled, false);
  assert.equal(await code(api(s.member).preferences.get()), "OK");
  // The list is cached; the mark is not.
  await turnOnTwoStep(s.member);
  assert.ok((await api(s.member).workspace.listForUser({})).items.every((item) => !item.twoStepNeeded));
  // Others still see them as the member they are.
  await require2(s);
  const { items: members } = await api(s.owner).workspace.listMembers({ workspaceId: s.workspaceId });
  assert.ok(members.some((item) => item.userId === s.admin.id));
  // And they may leave.
  assert.equal(await code(api(s.admin).workspace.leave({ workspaceId: s.workspaceId })), "OK");
  assert.equal(await code(api(s.guest).workspace.leave({ workspaceId: s.workspaceId })), "OK");
});

test("files, exports and the audit log refuse too, and open with two-step (FR-84)", async () => {
  const s = await setup();
  const { ids, workspaceId } = s;
  const job = await prisma.workspaceExport.create({ data: { workspaceId, kind: "AUDIT", status: "READY", storageKey: "exports/x.csv", requestedById: s.admin.id, requestedByLabel: "Ada Admin", filters: { filters: {}, format: "csv" } } });
  const { download: { url } } = await api(s.admin).audit.export({ workspaceId, format: "csv" });
  const routes = {
    file: (who) => fileRoute(request(who, `/api/files/${ids.attachmentId}`), params({ id: ids.attachmentId })),
    page: (who) => pageExportRoute(request(who, `/api/pages/${ids.pageId}/export?format=md`), params({ pageId: ids.pageId })),
    decision: (who) => adrRoute(request(who, `/api/decisions/${ids.decisionId}/adr`), params({ decisionId: ids.decisionId })),
    decisions: (who) => adrZipRoute(request(who, `/api/workspaces/${workspaceId}/adr`), params({ workspaceId })),
    audit: (who) => auditRoute(request(who, url), params({ workspaceId })),
    export: (who) => exportRoute(request(who, `/api/exports/${job.id}`), params({ exportId: job.id })),
  };
  const statuses = async (who) => Object.fromEntries(await Promise.all(Object.entries(routes).map(async ([name, call]) => {
    const response = await call(who);
    await response.arrayBuffer();
    return [name, response.status];
  })));
  const open = { file: 302, page: 200, decision: 200, decisions: 200, audit: 200, export: 302 };
  assert.deepEqual(await statuses(s.admin), open);
  await require2(s);
  const refused = await statuses(s.admin);
  for (const [name, status] of Object.entries(refused)) assert.ok(status === 403 || status === 404, `${name}: ${status}`);
  // A guest's file, and the one member whose SSO answers for them.
  assert.equal((await routes.file(s.guest)).status, 404);
  assert.equal((await routes.file(s.sso)).status, 302);
  await turnOnTwoStep(s.admin);
  assert.deepEqual(await statuses(s.admin), open);
  // The push that was opened stays unread while it waits.
  const opened = await openedRoute(request(s.member, "/api/push/opened", { method: "POST", body: JSON.stringify({ notificationId: s.notifications.member.id }) }));
  assert.equal(opened.status, 404);
});

test("a person's own export leaves the workspace out and says so (FR-84)", async () => {
  const s = await setup();
  await require2(s);
  const held = await api(s.member).security.exportData();
  const { memberships, leftOut, ...rest } = held;
  assert.deepEqual(memberships.map((row) => row.workspace).sort(), ["Acme Platform", "Their own"]);
  assert.deepEqual(leftOut.map((row) => row.workspaceId), [s.workspaceId]);
  assert.ok(!JSON.stringify(rest).includes(MARKER));
  await turnOnTwoStep(s.member);
  const open = await api(s.member).security.exportData();
  assert.equal(open.leftOut, undefined);
  assert.ok(open.discussions.some((row) => row.title.includes(MARKER)) && open.replies.length && open.scheduledMessages.length && open.reminders.length && open.teams.length);
});

test("personal API tokens stop at the workspace, and the workspace's own tokens do not (FR-84)", async () => {
  const s = await setup();
  const personal = async (who) => (await api(who).apiToken.createPersonal({ name: "Script", workspaceIds: "all", scopes: ["read"], expiresInDays: 30 })).secret;
  const call = async (token, path) => {
    const response = await handleRest(new Request(`http://localhost:3000/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } }));
    return { status: response.status, body: await response.json() };
  };
  const [member, sso] = [await personal(s.member), await personal(s.sso)];
  const workspaceToken = (await api(s.owner).apiToken.createWorkspace({ workspaceId: s.workspaceId, name: "Dashboard", scopes: ["read"], expiresInDays: 30 })).secret;
  const paths = [`/workspaces/${s.workspaceId}/discussions`, `/discussions/${s.ids.discussionId}`, `/pages/${s.ids.pageId}`, `/decisions/${s.ids.decisionId}`, `/tasks/${s.ids.taskId}`];
  for (const path of paths) assert.equal((await call(member, path)).status, 200, path);

  await require2(s);
  const refused = await call(member, paths[0]);
  assert.deepEqual([refused.status, refused.body.error.message], [403, "Acme Platform requires two-step sign-in. Turn it on to open this workspace."]);
  for (const path of paths.slice(1)) assert.equal((await call(member, path)).status, 404, path);
  assert.deepEqual((await call(member, "/workspaces")).body.data.map((item) => item.name), ["Their own"]);
  // A token has no sign-in, so SSO does not exempt it.
  assert.equal((await call(sso, paths[0])).status, 403);
  for (const path of paths) assert.equal((await call(workspaceToken, path)).status, 200, path);

  await turnOnTwoStep(s.member);
  for (const path of paths) assert.equal((await call(member, path)).status, 200, path);
});

test("live channels, page channels, badges and digests leave the workspace out (FR-84)", async () => {
  const s = await setup();
  const channel = workspaceChannel(s.workspaceId);
  const heard = (who) => runAsViewer(who, () => liveChannelsFor(who.id, [s.ids.pageId]));
  const badge = async (who) => (await api(who).push.badge()).count;
  const digestNames = async (who) => JSON.stringify(await buildDigest(who.id)).includes("Acme Platform");
  assert.ok((await heard(s.member)).includes(channel));
  assert.equal(await badge(s.member), 1);
  assert.ok(await digestNames(s.member));

  await require2(s);
  for (const role of ["admin", "member", "guest", "google"]) {
    assert.deepEqual(await heard(s[role]), [`user:${s[role].id}`, workspaceChannel(s.elsewhere[s[role].id])], role);
    assert.deepEqual(await runAsViewer(s[role], () => docChannelsFor(s[role].id, [s.ids.pageId])), []);
    assert.equal(await badge(s[role]), 0, role);
  }
  assert.ok(!(await digestNames(s.member)));
  assert.equal((await heard(s.sso)).length, 4);
  assert.equal(await badge(s.sso), 1);

  // Outside a request: held, unless an SSO session of this workspace is alive.
  const pairs = await heldPairs([s.owner, s.member, s.sso].map((who) => who.id));
  assert.deepEqual([s.owner, s.member, s.sso].map((who) => pairs.has(who.id, s.workspaceId)), [false, true, false]);
  assert.equal((await pushService.badge(s.member.id)).count, 0);
  await turnOnTwoStep(s.member);
  assert.equal((await heard(s.member)).length, 4);
  assert.equal(await badge(s.member), 1);
});

test("only the owner changes the rule, with their own two-step on; it is audited once and ends the connections it concerns (FR-81, FR-87)", async () => {
  const s = await setup();
  const { workspaceId } = s;
  for (const role of ["admin", "member", "guest"]) {
    assert.equal(await code(api(s[role]).twoStepRule.set({ workspaceId, required: true })), "FORBIDDEN", role);
    assert.equal(await code(api(s[role]).twoStepRule.get({ workspaceId })), "FORBIDDEN", role);
  }
  const before = await api(s.owner).twoStepRule.get({ workspaceId });
  assert.deepEqual([before.required, before.ownTwoStep, before.people, before.without], [false, true, 6, 5]);
  assert.deepEqual(await api(s.admin).twoStepRule.people({ workspaceId }), { required: false, without: [] });
  assert.equal(await code(api(s.member).twoStepRule.people({ workspaceId })), "FORBIDDEN");

  sent.length = 0; revoked.length = 0;
  assert.equal((await require2(s)).required, true);
  await require2(s);
  const without = [s.admin, s.member, s.guest, s.google, s.sso].map((who) => who.id).sort();
  assert.deepEqual([...revoked].sort(), without);
  const notices = published("twostep.changed");
  assert.ok(notices.some((notice) => notice.channel === workspaceChannel(workspaceId)));
  assert.deepEqual(notices.filter((notice) => notice.u).map((notice) => notice.u).sort(), without);
  assert.deepEqual([...(await api(s.owner).twoStepRule.people({ workspaceId })).without].sort(), without);
  await turnOnTwoStep(s.admin);
  const people = await api(s.admin).twoStepRule.people({ workspaceId });
  assert.ok(!people.without.includes(s.admin.id) && people.without.includes(s.member.id));
  assert.deepEqual(Object.keys(people).sort(), ["required", "without"]);

  await require2(s, false);
  assert.equal(await code(api(s.member).workspace.getById({ workspaceId })), "OK");
  const events = await prisma.auditEvent.findMany({ where: { workspaceId, action: { in: ["TWO_STEP_REQUIRED", "TWO_STEP_NOT_REQUIRED"] } }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(events.map((event) => [event.action, event.actorUserId]), [["TWO_STEP_REQUIRED", s.owner.id], ["TWO_STEP_NOT_REQUIRED", s.owner.id]]);

  const bare = await person("No Codes");
  const ws = await api(bare).workspace.create({ name: "Bare", slug: `br-${suffix().slice(0, 20)}` });
  assert.equal(await code(api(bare).twoStepRule.set({ workspaceId: ws.id, required: true })), "BAD_REQUEST");
});

// Real codes, for turning it on and off as a person does.
const codeFor = (secret, offset = 0) => hotp(base32Decode(secret), stepAt(Date.now()) + offset);

test("turning two-step on opens the workspace at once; off closes it, after naming it, and an owner can't (FR-82, FR-85)", async () => {
  const s = await setup();
  const { workspaceId } = s;
  await require2(s);
  const { secret } = await api(s.member).security.beginTwoStep();
  sent.length = 0; revoked.length = 0;
  const { recoveryCodes } = await api(s.member).security.enableTwoStep({ code: codeFor(secret) });
  assert.equal(await code(api(s.member).workspace.getById({ workspaceId })), "OK");
  assert.deepEqual(revoked, [s.member.id]);
  assert.ok(published("twostep.changed").some((notice) => notice.channel === workspaceChannel(workspaceId)), "the managers' list updates");
  assert.deepEqual((await api(s.member).security.twoStep()).requiredBy, [{ id: workspaceId, name: "Acme Platform", owner: false }]);

  await prisma.user.update({ where: { id: s.member.id }, data: { passwordHash: await argon2.hash("pw-long-enough") } });
  revoked.length = 0;
  await api(s.member).security.disableTwoStep({ password: "pw-long-enough", code: recoveryCodes[0] });
  assert.equal(await code(api(s.member).workspace.getById({ workspaceId })), "FORBIDDEN");
  assert.deepEqual(revoked, [s.member.id]);

  const refusal = await api(s.owner).security.disableTwoStep({ password: "x", code: "123456" }).catch((error) => error);
  assert.deepEqual([refusal.code, refusal.message], ["CONFLICT", "Turn off the two-step rule in Acme Platform first."]);
});

test("a workspace with the rule goes only to someone with two-step (FR-86)", async () => {
  const s = await setup();
  const { workspaceId } = s;
  await require2(s);
  const transfer = () => api(s.owner).workspace.transferOwnership({ workspaceId, newOwnerUserId: s.admin.id });
  const refusal = await transfer().catch((error) => error);
  assert.deepEqual([refusal.code, refusal.message], ["CONFLICT", "Ada Admin must turn on two-step sign-in before they can own this workspace."]);
  assert.equal((await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } })).ownerId, s.owner.id);
  await turnOnTwoStep(s.admin);
  assert.equal(await code(transfer()), "OK");
  assert.equal(await code(api(s.admin).twoStepRule.set({ workspaceId, required: false })), "OK");
  // Without the rule it changes nothing: someone without two-step may own it.
  assert.equal(await code(api(s.admin).workspace.transferOwnership({ workspaceId, newOwnerUserId: s.member.id })), "OK");
  assert.equal((await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } })).ownerId, s.member.id);
});
