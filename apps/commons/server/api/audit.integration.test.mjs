import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// The audit log (H7 TDD, test plan; FRD FR-27 to FR-31) against a real
// database: activity and admin events as one keyset-paged timeline with the
// role at the time and now, every filter, private titles kept out, CSV and
// JSON Lines downloads with the same rows, large exports queued for the
// sweep, the new events count, who may read it, and pages on 200,000 rows.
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
const { persistSession, signAccessToken } = jiti("../middleware/auth.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { recordAudit } = jiti("../enterprise/audit.ts");
const { runWithVia } = jiti("../enterprise/actor-context.ts");
const { bumpCapabilityVersion } = jiti("../enterprise/capabilities.ts");
const { pruneEnterprise } = jiti("../enterprise/sweep.ts");
const { auditKeys, countAudit } = jiti("../audit/audit-query.ts");
const { Prisma } = jiti("../../app/generated/prisma/client.ts");
const { signAuditExport } = jiti("../audit/export-token.ts");
const { createMemoryStorage, setStorageForTests } = jiti("../services/files/storage.ts");
const { GET: download } = jiti("../../app/api/workspaces/[workspaceId]/audit/route.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => `${batch.channel} ${notice.k}`));
beforeEach(() => { sent.length = 0; setStorageForTests(null); });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const ORIGIN = "http://localhost:3000";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `aud-${suffix()}`, headers: new Headers({ "user-agent": CHROME }),
    requestMethod: "POST", ip: "203.0.113.9", responseHeaders: new Headers(),
  });
}

async function user(name, domain = "example.test") {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@${domain}`, username: `au_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function setup() {
  const [owner, admin, ada] = await Promise.all(["Olu Owner", "Amy Admin", "Ada Lovelace"].map((name) => user(name)));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `au-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  const list = (filters = {}, cursor, who = admin) => api(who.id).audit.list({ workspaceId: ws.id, filters, cursor });
  return { ws, owner, admin, ada, list };
}

const audit = (t, input) => prisma.$transaction((tx) => recordAudit(tx, { workspaceId: t.ws.id, actor: { type: "USER", userId: t.owner.id }, ...input }));
const actions = (page) => page.entries.map((entry) => entry.action);
const key = (entry) => `${entry.source}:${entry.id}`;

async function everything(t, filters = {}) {
  const entries = [];
  let cursor;
  do {
    const page = await t.list(filters, cursor);
    entries.push(...page.entries);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return entries;
}

async function authorization(who) {
  const sessionId = suffix();
  await persistSession(suffix(), who.id, sessionId, 600);
  return `Bearer ${signAccessToken(who.id, sessionId)}`;
}
const fetchFile = async (t, url, who) => download(
  new Request(`${ORIGIN}${url}`, { headers: who ? { authorization: await authorization(who) } : {} }),
  { params: Promise.resolve({ workspaceId: t.ws.id }) },
);

// RFC 4180, for reading back what the export wrote.
function parseCsv(text) {
  const rows = [[]];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character !== '"') field += character;
      else if (text[index + 1] === '"') { field += '"'; index += 1; } else quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === ",") { rows.at(-1).push(field); field = ""; }
    else if (character === "\r" && text[index + 1] === "\n") { rows.at(-1).push(field); field = ""; rows.push([]); index += 1; }
    else field += character;
  }
  rows.pop();
  return rows;
}

after(async () => {
  setLiveDriverForTests(undefined);
  setStorageForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("activity and admin events are one timeline, with the role at the time and now, teams, via and details (FR-27)", async () => {
  const t = await setup();
  const team = await prisma.team.create({ data: { workspaceId: t.ws.id, name: "Architecture", handle: "architecture", createdByLabel: "Olu Owner" } });
  await prisma.teamMember.create({ data: { teamId: team.id, workspaceId: t.ws.id, userId: t.ada.id } });
  const discussion = await runWithVia({ via: "API", viaRef: "tok_1", viaLabel: "ci-bot" }, () => api(t.ada.id).discussion.create({ workspaceId: t.ws.id, title: "Databases", body: "Which one?" }));
  // Made by an admin who is a member by the time it is read.
  await audit(t, {
    actor: { type: "USER", userId: t.ada.id, role: "ADMIN" }, action: "WEBHOOK_CREATED", target: { type: "WEBHOOK", id: "ep_1", label: "Deploys" },
    details: { url: "https://hooks.example.com", secret: "whsec_marker" }, client: { device: "Chrome on Windows", ip: "198.51.100.7" },
  });
  await audit(t, { actor: "system", action: "RETENTION_RUN", target: { type: "WORKSPACE" } });

  const { entries, nextCursor } = await t.list();
  assert.equal(nextCursor, null);
  const times = entries.map((entry) => entry.at.getTime());
  assert.deepEqual(times, [...times].sort((a, b) => b - a), "newest first");
  assert.deepEqual(entries.slice(0, 3).map((entry) => [entry.source, entry.action]), [["admin", "RETENTION_RUN"], ["admin", "WEBHOOK_CREATED"], ["activity", "DISCUSSION_CREATED"]]);
  assert.ok(entries.some((entry) => entry.action === "WORKSPACE_CREATED"));

  const [run, webhook, started] = entries;
  assert.deepEqual([run.actor.id, run.actor.label, run.actor.role], [null, "Commons", null]);
  assert.deepEqual([webhook.actor.label, webhook.actor.role, webhook.actor.roleNow, webhook.area], ["Ada Lovelace", "ADMIN", "MEMBER", "integrations"]);
  assert.equal(webhook.sentence, "added the webhook endpoint Deploys");
  assert.deepEqual(webhook.details, { values: { url: "https://hooks.example.com" }, ip: "198.51.100.7", device: "Chrome on Windows" });
  assert.deepEqual([started.actor.role, started.actor.roleNow, started.actor.teams], [null, "MEMBER", [{ id: team.id, handle: "architecture" }]]);
  assert.deepEqual(started.via, { kind: "API", label: "ci-bot" });
  assert.equal(started.sentence, "started Databases");
  assert.deepEqual(started.target, { type: "DISCUSSION", id: discussion.id, label: "Databases", href: `/workspace/${t.ws.id}/discussions/${discussion.id}` });
  assert.equal(started.details, undefined);

  // A deleted item keeps its label, without a link.
  await api(t.owner.id).discussion.remove({ discussionId: discussion.id });
  const gone = (await t.list({ actions: ["DISCUSSION_CREATED"] })).entries[0];
  assert.deepEqual([gone.target.label, gone.target.href], ["Databases", null]);
});

test("pages follow each other without gaps or repeats, also through equal times (FR-27)", async () => {
  const t = await setup();
  const at = new Date();
  // 130 events at one moment in both tables: the id decides.
  await prisma.activityEvent.createMany({ data: Array.from({ length: 65 }, (_, index) => ({ workspaceId: t.ws.id, actorUserId: t.ada.id, actorLabel: "Ada", kind: "DISCUSSION_CREATED", subjectType: "DISCUSSION", subjectId: `gone-${index}`, summary: { title: `Topic ${index}` }, createdAt: at })) });
  await prisma.auditEvent.createMany({ data: Array.from({ length: 65 }, (_, index) => ({ workspaceId: t.ws.id, actorType: "USER", actorUserId: t.owner.id, actorLabel: "Olu", area: "ACCESS", action: "INVITE_CREATED", targetType: "INVITE", targetId: `i-${index}`, createdAt: at })) });
  const first = await t.list();
  assert.equal(first.entries.length, 50);
  // An event written while someone reads does not shift the next page.
  await audit(t, { action: "INVITE_REVOKED", target: { type: "INVITE", label: "later" } });
  const entries = [...first.entries];
  for (let cursor = first.nextCursor; cursor;) {
    const page = await t.list({}, cursor);
    entries.push(...page.entries);
    cursor = page.nextCursor;
  }
  assert.equal(new Set(entries.map(key)).size, entries.length, "no repeats");
  const total = await prisma.activityEvent.count({ where: { workspaceId: t.ws.id } }) + await prisma.auditEvent.count({ where: { workspaceId: t.ws.id } });
  assert.equal(entries.length, total - 1, "no gaps");
  await assert.rejects(t.list({}, "nonsense"), { code: "BAD_REQUEST" });
});

test("every filter narrows both kinds of events, and filters combine (FR-28)", async () => {
  const t = await setup();
  const team = await prisma.team.create({ data: { workspaceId: t.ws.id, name: "Architecture", handle: "architecture", createdByLabel: "Olu Owner" } });
  await prisma.teamMember.create({ data: { teamId: team.id, workspaceId: t.ws.id, userId: t.ada.id } });
  const databases = await api(t.ada.id).discussion.create({ workspaceId: t.ws.id, title: "Databases at 100%", body: "Which one?" });
  const queues = await api(t.owner.id).discussion.create({ workspaceId: t.ws.id, title: "Queues", body: "Which one?" });
  await api(t.owner.id).comment.create({ discussionId: databases.id, body: "PostgreSQL." });
  await audit(t, { actor: { type: "USER", userId: t.ada.id }, action: "API_TOKEN_CREATED", target: { type: "TOKEN", id: "tok_1", label: "Databases sync" } });
  await runWithVia({ via: "SCIM", viaLabel: "Okta" }, () => audit(t, { actor: { type: "SCIM", label: "SCIM" }, action: "SCIM_USER_CREATED", target: { type: "MEMBER", label: "Sam" } }));
  // Written before the column existed: read as the app.
  await prisma.activityEvent.create({ data: { workspaceId: t.ws.id, actorUserId: t.owner.id, actorLabel: "Olu", kind: "DISCUSSION_UPDATED", subjectType: "DISCUSSION", subjectId: queues.id, summary: { title: "Queues" }, createdAt: new Date(Date.now() - 40 * 86_400_000) } });

  assert.deepEqual(actions(await t.list({ people: [t.ada.id] })), ["API_TOKEN_CREATED", "DISCUSSION_CREATED"]);
  assert.ok((await t.list({ people: [t.ada.id, t.owner.id] })).entries.length > 2, "people are alternatives");
  assert.deepEqual(actions(await t.list({ teamId: team.id })), ["API_TOKEN_CREATED", "DISCUSSION_CREATED"]);
  assert.deepEqual(actions(await t.list({ area: "integrations" })), ["API_TOKEN_CREATED"]);
  assert.deepEqual(actions(await t.list({ area: "security" })), ["SCIM_USER_CREATED"]);
  assert.ok((await t.list({ area: "conversations" })).entries.every((entry) => entry.area === "conversations"));
  assert.deepEqual(actions(await t.list({ actions: ["API_TOKEN_CREATED", "COMMENT_CREATED"] })), ["API_TOKEN_CREATED", "COMMENT_CREATED"]);
  assert.deepEqual(actions(await t.list({ area: "decisions", actions: ["API_TOKEN_CREATED"] })), [], "area and action combine");
  // An item by its words (a reply by its discussion's), by id, and literally.
  assert.deepEqual(actions(await t.list({ item: "databases" })), ["API_TOKEN_CREATED", "COMMENT_CREATED", "DISCUSSION_CREATED"]);
  assert.deepEqual(actions(await t.list({ item: queues.id })), ["DISCUSSION_CREATED", "DISCUSSION_UPDATED"]);
  assert.deepEqual(actions(await t.list({ item: "100%" })), ["COMMENT_CREATED", "DISCUSSION_CREATED"]);
  assert.deepEqual(actions(await t.list({ item: "1_0" })), []);
  assert.deepEqual(actions(await t.list({ via: ["SCIM"] })), ["SCIM_USER_CREATED"]);
  assert.ok(actions(await t.list({ via: ["APP"] })).includes("DISCUSSION_UPDATED"), "no via reads as the app");
  assert.deepEqual(actions(await t.list({ to: new Date(Date.now() - 30 * 86_400_000) })), ["DISCUSSION_UPDATED"]);
  assert.ok(!actions(await t.list({ from: new Date(Date.now() - 30 * 86_400_000) })).includes("DISCUSSION_UPDATED"));
  assert.deepEqual(actions(await t.list({ people: [t.ada.id], area: "conversations", item: "databases" })), ["DISCUSSION_CREATED"]);

  // Options: members, people who left with entries, teams, and actions by area.
  await api(t.owner.id).workspace.removeMember({ workspaceId: t.ws.id, userId: t.ada.id });
  const options = await api(t.admin.id).audit.filterOptions({ workspaceId: t.ws.id });
  assert.deepEqual(options.people.map((person) => [person.label, person.status]), [["Amy Admin", "member"], ["Olu Owner", "member"], ["Ada Lovelace", "left"]]);
  assert.deepEqual(options.teams, [{ id: team.id, handle: "architecture", name: "Architecture" }]);
  assert.ok(options.actions.members.includes("MEMBER_ROLE_CHANGED") && options.actions.members.includes("POLICY_CHANGED"));
  const left = (await t.list({ people: [t.ada.id], actions: ["DISCUSSION_CREATED"] })).entries[0];
  assert.deepEqual([left.actor.label, left.actor.roleNow], ["Ada Lovelace", null]);
});

test("a page that became private never shows or matches its title; a guest is named as one (FR-23, NFR-2)", async () => {
  const t = await setup();
  const page = await api(t.owner.id).page.create({ workspaceId: t.ws.id, title: "Layoffs plan", private: false });
  const pageId = page.id ?? page.page.id;
  assert.equal((await t.list({ item: "layoffs" })).entries.length, 1);
  await api(t.owner.id).page.setAccess({ pageId, access: "PRIVATE" });
  assert.equal((await t.list({ item: "layoffs" })).entries.length, 0);
  const listed = await t.list({ item: pageId });
  assert.equal(listed.entries[0].sentence, "created the page a private page");
  assert.ok(!JSON.stringify(listed).includes("Layoffs"));

  const guest = await user("Gus Guest", "partner.example");
  await prisma.workspaceMember.create({ data: { workspaceId: t.ws.id, userId: guest.id, role: "GUEST" } });
  await prisma.activityEvent.create({ data: { workspaceId: t.ws.id, actorUserId: guest.id, actorLabel: "Gus Guest", kind: "COMMENT_CREATED", subjectType: "COMMENT", subjectId: "gone" } });
  const { actor } = (await t.list({ people: [guest.id] })).entries[0];
  assert.deepEqual([actor.guest, actor.roleNow, actor.emailDomain], [true, "GUEST", "partner.example"]);
  await assert.rejects(t.list({}, undefined, guest), { code: "FORBIDDEN" });
});

// The word filter reads trigram indexes (#505). The reference is the condition
// it had before them, which reads every entry.
test("the item filter finds exactly what reading every entry finds: wildcards, quotes, accents, case and short words (FR-28)", async () => {
  const t = await setup();
  const other = await setup();
  const titles = ["100% sure", "100 sure", "snake_case", "snakeXcase", "back\\slash", 'Say "yes"', "It's Ada's", "Café Été", "CAFÉ", "cafe", "Ünïcode", "日本語の計画", "Q", "ab", "Databases"];
  for (const { ws } of [t, other]) {
    const discussionIds = [];
    for (const title of titles) discussionIds.push((await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: t.owner.id, title, body: "Body" } })).id);
    const event = (subjectType, subjectId, summary) => ({ workspaceId: ws.id, actorUserId: t.owner.id, actorLabel: "Seeded", kind: "DISCUSSION_CREATED", subjectType, subjectId, summary });
    await prisma.activityEvent.createMany({ data: titles.flatMap((title, index) => [
      event("DISCUSSION", `item-${index}`, { title }),
      // Words run on from one field to the next, past a missing or empty one.
      event("DECISION", `item-${index}`, { question: title, member: "Ada", key: "OPS-1" }),
      event("MEMBER", "Databases", { title: null, name: title, handle: "", member: titles[(index + 1) % titles.length] }),
      event("COMMENT", `reply-${index}`, { discussionId: discussionIds[index] }),
      event("QUESTION", `reply-${index}`, { discussionId: discussionIds[index], title }),
      // Not searched: another field, and another type's discussion.
      event("DISCUSSION", `other-${index}`, { excerpt: title, discussionId: discussionIds[index] }),
    ]) });
    await prisma.auditEvent.createMany({ data: [...titles, null].map((targetLabel, index) => ({
      workspaceId: ws.id, actorType: "USER", actorUserId: t.owner.id, actorLabel: "Seeded", area: "INTEGRATIONS", action: "API_TOKEN_CREATED", targetType: "TOKEN", targetId: index % 2 ? "Databases" : null, targetLabel,
    })) });
  }
  const reference = async (item) => {
    const like = `%${item.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
    const rows = await prisma.$queryRaw`
      SELECT * FROM (
        SELECT 'activity' AS "source", e."id", e."createdAt" FROM "ActivityEvent" e WHERE e."workspaceId" = ${t.ws.id} AND (
          e."subjectId" = ${item}
          OR (concat_ws(' ', e."summary"->>'title', e."summary"->>'question', e."summary"->>'name', e."summary"->>'handle', e."summary"->>'member', e."summary"->>'key') ILIKE ${like}
            AND NOT (e."subjectType" = 'PAGE' AND EXISTS (SELECT 1 FROM "Page" p WHERE p."id" = e."subjectId" AND p."access" = 'PRIVATE')))
          OR (e."subjectType" IN ('COMMENT', 'QUESTION') AND e."summary"->>'discussionId' IN (SELECT d."id" FROM "Discussion" d WHERE d."workspaceId" = ${t.ws.id} AND d."title" ILIKE ${like})))
        UNION ALL
        SELECT 'admin' AS "source", e."id", e."createdAt" FROM "AuditEvent" e WHERE e."workspaceId" = ${t.ws.id} AND (e."targetId" = ${item} OR e."targetLabel" ILIKE ${like})
      ) entries ORDER BY "createdAt" DESC, "id" DESC`;
    return rows.map(key);
  };
  const words = [
    "%", "_", "\\", "100%", "0% s", "100", "snake_case", "e_c", "back\\slash", '"', '"yes"', "'", "it's ada's", "é", "É", "café", "CAFÉ", "cafe", "CaFe", "été", "ünïcode", "ÜNÏCODE",
    "計", "日本語", "q", "Q", "ab", "AB", "a", "databases", "DATABASES", "Databases", "item-3", "ITEM-3", "sure Ada", "databases  100%", "ada ops-1", "ada  ops-1", "nothing like it",
  ];
  const found = new Map();
  for (const item of words) {
    const expected = await reference(item);
    found.set(item, expected.length);
    assert.deepEqual((await auditKeys(prisma, t.ws.id, { item }, {}, 1_000)).map(key), expected, `every entry for ${item}`);
    assert.deepEqual((await everything(t, { item })).map(key), expected, `the pages for ${item}`);
    assert.deepEqual((await auditKeys(prisma, t.ws.id, { item }, {}, 3)).map(key), expected.slice(0, 3), `a short page for ${item}`);
    assert.equal(await countAudit(prisma, t.ws.id, { item }, {}, 1_000), expected.length, `the count for ${item}`);
  }
  // The wildcards are plain characters, accents count, and case does not.
  assert.ok(found.get("%") > 0 && found.get("%") < found.get("100"));
  assert.ok(found.get("snake_case") > 0 && found.get("café") > 0 && found.get("databases  100%") > 0);
  assert.equal(found.get("café"), found.get("CAFÉ"));
  assert.notEqual(found.get("café"), found.get("cafe"));
  assert.equal(found.get("nothing like it"), 0);
});

test("only people with View the audit log read, count or export it, and no procedure changes an entry (FR-27, FR-30, NFR-7)", async () => {
  const t = await setup();
  const outsider = await user("Out Sider");
  const calls = (who) => {
    const caller = api(who.id).audit;
    const ws = { workspaceId: t.ws.id };
    return [() => caller.list({ ...ws, filters: {} }), () => caller.newCount({ ...ws, filters: {}, since: "0." }), () => caller.filterOptions(ws), () => caller.exports(ws), () => caller.export({ ...ws, filters: {}, format: "csv" })];
  };
  for (const who of [t.ada, outsider]) for (const call of calls(who)) await assert.rejects(call(), { code: "FORBIDDEN" });
  for (const who of [t.owner, t.admin]) for (const call of calls(who)) await call();
  // A grant opens it to a member.
  await prisma.capabilityGrant.create({ data: { workspaceId: t.ws.id, capability: "VIEW_AUDIT_LOG", userId: t.ada.id } });
  await bumpCapabilityVersion(t.ws.id);
  for (const call of calls(t.ada)) await call();

  const procedures = Object.entries(appRouter._def.procedures).filter(([path]) => path.startsWith("audit."));
  assert.deepEqual(procedures.filter(([, procedure]) => procedure._def.type === "mutation").map(([path]) => path), ["audit.export"]);

  // The sweep prunes admin events past the workspace's retention, never activity.
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { auditRetentionDays: 730 } });
  const old = (days) => new Date(Date.now() - days * 86_400_000);
  for (const days of [400, 800]) await prisma.auditEvent.create({ data: { workspaceId: t.ws.id, actorType: "SYSTEM", actorLabel: "Commons", area: "DATA", action: "RETENTION_RUN", targetType: "WORKSPACE", createdAt: old(days) } });
  await prisma.activityEvent.create({ data: { workspaceId: t.ws.id, actorLabel: "Olu", kind: "DISCUSSION_CREATED", subjectType: "DISCUSSION", subjectId: "gone", createdAt: old(800) } });
  await pruneEnterprise(new Date());
  assert.deepEqual((await everything(t, { to: old(300) })).map((entry) => entry.action), ["RETENTION_RUN", "DISCUSSION_CREATED"]);
});

test("invite links are admin events, without their token (FR-4)", async () => {
  const t = await setup();
  const { invite, token } = await api(t.admin.id).invite.create({ workspaceId: t.ws.id, name: "New hires" });
  await api(t.admin.id).invite.revoke({ workspaceId: t.ws.id, inviteId: invite.id });
  await api(t.admin.id).invite.revoke({ workspaceId: t.ws.id, inviteId: invite.id });
  const { entries } = await t.list({ item: "new hires" });
  assert.deepEqual(entries.map((entry) => [entry.action, entry.sentence, entry.actor.role]), [
    ["INVITE_REVOKED", "revoked the invite link New hires", "ADMIN"], ["INVITE_CREATED", "created the invite link New hires", "ADMIN"],
  ]);
  assert.equal(entries[1].details.ip, "203.0.113.9");
  assert.match(entries[1].details.device, /Chrome/);
  assert.ok(!JSON.stringify(entries).includes(token));
});

test("new entries are counted from where the list began, with the same filters, and announced by ids only (FR-31)", async () => {
  const t = await setup();
  const all = await t.list();
  const none = await t.list({ area: "security" });
  const count = async (filters, since) => (await api(t.admin.id).audit.newCount({ workspaceId: t.ws.id, filters, since })).count;
  assert.equal(await count({}, all.head), 0);
  await api(t.owner.id).workspace.updateMemberRole({ workspaceId: t.ws.id, userId: t.ada.id, role: "ADMIN" });
  await audit(t, { action: "DOMAIN_ADDED", target: { type: "DOMAIN", label: "acme.com" } });
  assert.equal(await count({}, all.head), 2);
  assert.equal(await count({ area: "security" }, none.head), 1, "an empty list counts from when it was read");
  assert.equal(await count({ area: "members" }, all.head), 1);
  assert.equal(await count({}, (await t.list()).head), 0);
  await prisma.activityEvent.createMany({ data: Array.from({ length: 120 }, () => ({ workspaceId: t.ws.id, actorLabel: "Olu", kind: "DISCUSSION_CREATED", subjectType: "DISCUSSION", subjectId: "gone" })) });
  assert.equal(await count({}, all.head), 100, "counted to 100");
});

test("CSV and JSON Lines downloads hold the filtered rows once, and each export is an entry (FR-29)", async () => {
  const t = await setup();
  await api(t.ada.id).discussion.create({ workspaceId: t.ws.id, title: '=SUM("a", b)', body: "Which one?" });
  await audit(t, { action: "WEBHOOK_CREATED", target: { type: "WEBHOOK", id: "ep_1", label: "Deploys, main" }, details: { url: "https://hooks.example.com" }, client: { device: "Chrome on Windows", ip: "198.51.100.7" } });
  const expected = await everything(t);

  const csv = await api(t.admin.id).audit.export({ workspaceId: t.ws.id, filters: {}, format: "csv" });
  assert.equal(csv.download.rows, expected.length);
  const response = await fetchFile(t, csv.download.url, t.admin);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.match(response.headers.get("content-disposition"), /^attachment; filename="au-.*-audit-log-\d{4}-\d{2}-\d{2}\.csv"/);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "a UTF-8 byte order mark");
  const [header, ...rows] = parseCsv(bytes.subarray(3).toString("utf8"));
  assert.deepEqual(header, ["time UTC", "actor", "actor id", "role", "teams", "via", "token or import", "action", "item type", "item id", "item label", "details", "IP", "device"]);
  assert.deepEqual(rows.map((row) => [row[0], row[7], row[9]]), expected.map((entry) => [entry.at.toISOString(), entry.action, entry.target.id ?? ""]));
  const webhook = rows.find((row) => row[7] === "WEBHOOK_CREATED");
  assert.deepEqual([webhook[3], webhook[10], JSON.parse(webhook[11]), webhook[12], webhook[13]], ["OWNER", "Deploys, main", { url: "https://hooks.example.com" }, "198.51.100.7", "Chrome on Windows"]);
  const started = rows.find((row) => row[7] === "DISCUSSION_CREATED");
  assert.deepEqual([started[3], started[10]], ["MEMBER (now)", `'=SUM("a", b)`], "a formula opens as text");

  // The export is an entry, with its filters; the JSON one has the same rows plus that entry.
  const exported = (await t.list({ actions: ["AUDIT_EXPORTED"] })).entries;
  assert.deepEqual([exported.length, exported[0].actor.label, exported[0].details.values], [1, "Amy Admin", { filters: {}, format: "csv", entries: expected.length }]);
  const jsonl = await api(t.admin.id).audit.export({ workspaceId: t.ws.id, filters: { people: [t.ada.id], to: new Date() }, format: "jsonl" });
  const lines = (await (await fetchFile(t, jsonl.download.url, t.admin)).text()).trim().split("\n").map((line) => JSON.parse(line));
  const filtered = await everything(t, { people: [t.ada.id] });
  assert.deepEqual(lines.map((line) => [line.time, line.action, line.itemId]), filtered.map((entry) => [entry.at.toISOString(), entry.action, entry.target.id]));
  assert.deepEqual([lines[0].actor, lines[0].role, lines[0].via, lines[0].details], ["Ada Lovelace", "MEMBER (now)", "APP", { title: '=SUM("a", b)' }]);

  // The link is its person's, for its workspace, for a few minutes, and only while they may read the log.
  assert.equal((await fetchFile(t, csv.download.url, null)).status, 401);
  assert.equal((await fetchFile(t, csv.download.url, t.owner)).status, 403);
  assert.equal((await fetchFile(t, `${csv.download.url}x`, t.admin)).status, 403);
  const grant = { userId: t.admin.id, workspaceId: t.ws.id, filters: {}, format: "csv", until: new Date() };
  assert.equal((await fetchFile(t, `/x?t=${signAuditExport(grant, Date.now() - 6 * 60_000)}`, t.admin)).status, 403);
  assert.equal((await fetchFile(t, `/x?t=${signAuditExport({ ...grant, workspaceId: "other" })}`, t.admin)).status, 403);
  await api(t.owner.id).workspace.updateMemberRole({ workspaceId: t.ws.id, userId: t.admin.id, role: "MEMBER" });
  assert.equal((await fetchFile(t, csv.download.url, t.admin)).status, 403);
});

test("200,000 entries: pages under 500 ms at p95, and larger exports wait for the sweep (FR-28, FR-29, NFR-4)", { timeout: 300_000 }, async (context) => {
  const t = await setup();
  const team = await prisma.team.create({ data: { workspaceId: t.ws.id, name: "Architecture", handle: "architecture", createdByLabel: "Olu Owner" } });
  await prisma.teamMember.create({ data: { teamId: team.id, workspaceId: t.ws.id, userId: t.ada.id } });
  await prisma.$executeRawUnsafe(`
    INSERT INTO "ActivityEvent" ("id", "workspaceId", "actorUserId", "actorLabel", "kind", "subjectType", "subjectId", "summary", "createdAt")
    SELECT 'cseed' || md5(random()::text || n::text), $1, CASE WHEN n % 50 = 0 THEN $2 ELSE $3 END, 'Seeded',
      (ARRAY['DISCUSSION_CREATED', 'DECISION_FINALIZED', 'PAGE_CREATED', 'TASK_COMPLETED'])[1 + n % 4]::"ActivityKind",
      (ARRAY['DISCUSSION', 'DECISION', 'PAGE', 'TASK'])[1 + n % 4]::"ActivitySubjectType",
      'item-' || n, jsonb_build_object('title', 'Seeded item ' || n), now() - (n || ' seconds')::interval
    FROM generate_series(1, 150000) AS n`, t.ws.id, t.ada.id, t.owner.id);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "AuditEvent" ("id", "workspaceId", "actorType", "actorUserId", "actorLabel", "via", "area", "action", "targetType", "targetId", "targetLabel", "createdAt")
    SELECT 'cseed' || md5(random()::text || n::text), $1, 'USER', $2, 'Seeded', 'APP', 'INTEGRATIONS', 'API_TOKEN_CREATED', 'TOKEN', 'token-' || n, 'Token ' || n, now() - (n * 3 || ' seconds')::interval
    FROM generate_series(1, 50000) AS n`, t.ws.id, t.owner.id);
  await prisma.$executeRawUnsafe(`ANALYZE "ActivityEvent"`);
  await prisma.$executeRawUnsafe(`ANALYZE "AuditEvent"`);

  const p95 = async (call) => {
    await call();
    const times = [];
    for (let run = 0; run < 20; run += 1) { const started = performance.now(); await call(); times.push(performance.now() - started); }
    return times.sort((a, b) => a - b)[18];
  };
  const deep = `${Date.now() - 140_000_000}.zzzz`;
  for (const [name, call] of [
    ["first page", () => t.list()],
    ["a deep page", () => t.list({}, deep)],
    ["a team", () => t.list({ teamId: team.id })],
    ["an area and a person", () => t.list({ area: "knowledge", people: [t.ada.id] })],
    ["an action", () => t.list({ actions: ["MEMBER_ADDED"] })],
    ["an item's words", () => t.list({ item: "item 149999" })],
    ["the new events count", () => api(t.admin.id).audit.newCount({ workspaceId: t.ws.id, filters: {}, since: deep })],
  ]) {
    const time = await p95(call);
    context.diagnostic(`${name}: ${time.toFixed(0)} ms p95`);
    assert.ok(time < 500, `${name} took ${time.toFixed(0)} ms at p95`);
  }

  // The word filter reads the trigram indexes (#505). Planned only, so it does
  // not depend on how fast this machine is.
  const planner = { $queryRaw: (strings, ...values) => prisma.$queryRaw(Prisma.sql`EXPLAIN ${Prisma.sql(strings, ...values)}`) };
  const plan = (await auditKeys(planner, t.ws.id, { item: "item 149999" }, {}, 51)).map((row) => row["QUERY PLAN"]).join("\n");
  for (const index of ["ActivityEvent_words_idx", "AuditEvent_targetLabel_idx"]) assert.ok(plan.includes(index), `${index} is not used:\n${plan}`);

  // Past 10,000: without file storage it says so, with it the sweep gets a job.
  const filters = { area: "integrations" };
  const start = (given) => api(t.admin.id).audit.export({ workspaceId: t.ws.id, filters: given, format: "csv" });
  await assert.rejects(start(filters), (error) => error.code === "BAD_REQUEST" && /needs file storage, which isn't set up on this server/.test(error.message));
  setStorageForTests(createMemoryStorage());
  await assert.rejects(start({}), (error) => error.code === "BAD_REQUEST" && /up to 200,000 entries/.test(error.message));
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: t.ws.id, action: "AUDIT_EXPORTED" } }), 0, "a refused export is not an export");
  sent.length = 0;
  const { exportId } = await start(filters);
  const job = await prisma.workspaceExport.findUniqueOrThrow({ where: { id: exportId } });
  assert.deepEqual([job.kind, job.status, job.requestedById, job.filters.filters, job.filters.format], ["AUDIT", "QUEUED", t.admin.id, filters, "csv"]);
  assert.ok(!Number.isNaN(Date.parse(job.filters.until)));
  assert.deepEqual(published().sort(), [`ws:${t.ws.id} audit.appended`, `ws:${t.ws.id} data.changed`]);
  assert.deepEqual((await api(t.owner.id).audit.exports({ workspaceId: t.ws.id })).map((entry) => [entry.id, entry.status, entry.requestedBy.label]), [[exportId, "QUEUED", "Amy Admin"]]);
  await assert.rejects(start(filters), { code: "CONFLICT" });
  // Exactly 10,000 would download at once; here a narrower one does.
  assert.ok((await start({ ...filters, from: new Date(Date.now() - 3_600_000) })).download.rows < 10_000);
});
