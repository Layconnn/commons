import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Roles and permissions, row 3 (H7 TDD, test plan; FRD FR-15, FR-16, FR-18,
// FR-19) against a real database: only the owner changes the policy and the
// grants, within the Capability table; changes apply to the next request; a
// team's grant can stop at its own decisions; the authority behind a finalize
// or a replacement is stored with its team; explanations for self and others;
// one admin event and one live notice per change.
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
const { bumpCapabilityVersion } = jiti("../enterprise/capabilities.ts");
const { CAPABILITIES } = jiti("../../lib/enterprise/capabilities.ts");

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
beforeEach(() => { sent.length = 0; });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `perm-${suffix()}`,
    headers: new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36" }),
    requestMethod: "POST", ip: "203.0.113.7", responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pm_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function setup() {
  const [owner, admin, ada, sam, guest, outsider] = await Promise.all(["Olu Owner", "Amy Admin", "Ada Lovelace", "Sam Member", "Gus Guest", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `pm-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: guest.id, role: "GUEST" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Databases", body: "Which one?" } });
  return { ws: { id: ws.id }, workspaceId: ws.id, discussionId: discussion.id, owner, admin, ada, sam, guest, outsider };
}

// A team as the teams service stores it.
async function teamRow(s, members = [], name = "Architecture") {
  const team = await prisma.team.create({ data: { workspaceId: s.workspaceId, name, handle: `${name.toLowerCase()}-${suffix().slice(0, 6)}`, createdById: s.owner.id, createdByLabel: "Olu Owner" } });
  if (members.length) await prisma.teamMember.createMany({ data: members.map((member) => ({ teamId: team.id, workspaceId: s.workspaceId, userId: member.id })) });
  await bumpCapabilityVersion(s.workspaceId);
  return team;
}

const propose = (who, s, overrides = {}) => api(who.id).decision.create({
  workspaceId: s.workspaceId, sourceDiscussionId: s.discussionId, idempotencyKey: randomUUID(), question: "Which database?", outcome: "Use PostgreSQL", rationale: "One database to run", ...overrides,
});
const finalize = (who, s, decision) => api(who.id).decision.finalize({ workspaceId: s.workspaceId, decisionId: decision.id, expectedVersion: decision.version });
const matrix = (who, s) => api(who.id).permissions.matrix({ workspaceId: s.workspaceId });
const rowOf = async (who, s, capability) => (await matrix(who, s)).rows.find((row) => row.capability === capability);
const setLowest = (who, s, capability, lowestRole) => api(who.id).permissions.setLowestRole({ workspaceId: s.workspaceId, capability, lowestRole });
const grant = (who, s, capability, target, scope) => api(who.id).permissions.addGrant({ workspaceId: s.workspaceId, capability, target, ...(scope ? { scope } : {}) });
const audits = (s, action) => prisma.auditEvent.findMany({ where: { workspaceId: s.workspaceId, ...(action ? { action } : {}) }, orderBy: { createdAt: "asc" } });

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("every full member reads the policy, with its defaults; only the owner may edit (FR-15)", async () => {
  const s = await setup();
  const view = await matrix(s.ada, s);
  assert.equal(view.canEdit, false);
  assert.equal((await matrix(s.admin, s)).canEdit, false);
  assert.equal((await matrix(s.owner, s)).canEdit, true);
  assert.deepEqual(view.rows.map((row) => [row.capability, row.lowestRole, row.grants.length]), CAPABILITIES.map((item) => [item.key, item.defaultLowest, 0]));
  assert.deepEqual([view.grantCount, view.grantLimit], [0, 50]);
  for (const stranger of [s.guest, s.outsider]) await assert.rejects(matrix(stranger, s), { code: "NOT_FOUND" });

  for (const other of [s.admin, s.ada, s.guest, s.outsider]) {
    await assert.rejects(setLowest(other, s, "FINALIZE_DECISION", "MEMBER"), { code: "FORBIDDEN" });
    await assert.rejects(grant(other, s, "FINALIZE_DECISION", { userId: s.ada.id }), { code: "FORBIDDEN" });
  }
  assert.equal((await audits(s)).length, 0);
});

test("a lowest role takes allowed values only, applies to the next request and writes one admin event (FR-15, FR-17)", async () => {
  const s = await setup();
  // Every value outside the Capability table is refused.
  for (const capability of CAPABILITIES) {
    for (const value of ["MEMBER", "ADMIN", "OWNER", "NOBODY"]) {
      if (!capability.allowedLowest.includes(value)) await assert.rejects(setLowest(s.owner, s, capability.key, value), { code: "BAD_REQUEST" }, `${capability.key} ${value}`);
    }
  }
  assert.equal(await prisma.capabilityPolicy.count({ where: { workspaceId: s.workspaceId } }), 0);

  // Warm the cache, then change the policy: the next request follows it.
  assert.equal((await api(s.admin.id).permissions.mine({ workspaceId: s.workspaceId })).capabilities.find((row) => row.capability === "FINALIZE_DECISION").allowed, true);
  const proposal = await propose(s.ada, s);
  sent.length = 0;
  await withLiveChanges(() => setLowest(s.owner, s, "FINALIZE_DECISION", "OWNER"));
  assert.ok(published().some((notice) => notice.k === "permissions.changed" && notice.channel === `ws:${s.workspaceId}`));
  assert.ok(published().some((notice) => notice.k === "audit.appended"));
  await assert.rejects(finalize(s.admin, s, proposal), { code: "FORBIDDEN" });
  assert.equal((await rowOf(s.ada, s, "FINALIZE_DECISION")).lowestRole, "OWNER");

  const [event, ...rest] = await audits(s, "POLICY_CHANGED");
  assert.equal(rest.length, 0);
  assert.deepEqual([event.area, event.actorUserId, event.actorLabel, event.actorRole, event.via, event.targetId, event.ip], ["ACCESS", s.owner.id, "Olu Owner", "OWNER", "APP", "FINALIZE_DECISION", "203.0.113.7"]);
  assert.ok(event.device);
  assert.deepEqual([event.details.from, event.details.to], ["Admins", "Owner only"]);

  // The same value again changes nothing; the default leaves no row.
  await setLowest(s.owner, s, "FINALIZE_DECISION", "OWNER");
  assert.equal((await audits(s, "POLICY_CHANGED")).length, 1);
  await setLowest(s.owner, s, "FINALIZE_DECISION", "ADMIN");
  assert.equal(await prisma.capabilityPolicy.count({ where: { workspaceId: s.workspaceId } }), 0);
  await finalize(s.admin, s, proposal);

  // Nobody, for the API only: the owner still holds it.
  await setLowest(s.owner, s, "USE_API", "NOBODY");
  const holds = async (who) => (await api(who.id).permissions.mine({ workspaceId: s.workspaceId })).capabilities.find((row) => row.capability === "USE_API").allowed;
  assert.deepEqual([await holds(s.owner), await holds(s.admin), await holds(s.ada)], [true, false, false]);
});

test("creating channels is the workspace's own setting, from both places (FR-15)", async () => {
  const s = await setup();
  await setLowest(s.owner, s, "CREATE_CHANNEL", "ADMIN");
  assert.equal((await api(s.ada.id).channel.creationPolicy({ workspaceId: s.workspaceId })).policy, "MANAGERS");
  assert.equal(await prisma.capabilityPolicy.count({ where: { workspaceId: s.workspaceId } }), 0);
  await api(s.admin.id).channel.setCreationPolicy({ workspaceId: s.workspaceId, policy: "MEMBERS" });
  assert.equal((await rowOf(s.owner, s, "CREATE_CHANNEL")).lowestRole, "MEMBER");
  const events = await audits(s, "POLICY_CHANGED");
  assert.deepEqual(events.map((event) => [event.actorUserId, event.details.from, event.details.to]), [[s.owner.id, "Members", "Admins"], [s.admin.id, "Admins", "Members"]]);
});

test("grants go to active teams and full members within the table, once each, up to 50 (FR-16)", async () => {
  const s = await setup();
  const other = await setup();
  const team = await teamRow(s, [s.ada]);
  const foreign = await teamRow(other);

  // What the table does not allow.
  await assert.rejects(grant(s.owner, s, "CREATE_CHANNEL", { userId: s.ada.id }), { code: "BAD_REQUEST" });
  await assert.rejects(grant(s.owner, s, "EXPORT_WORKSPACE", { teamId: team.id }), { code: "BAD_REQUEST" });
  await assert.rejects(grant(s.owner, s, "VIEW_AUDIT_LOG", { teamId: team.id }), { code: "BAD_REQUEST" });
  await assert.rejects(grant(s.owner, s, "CREATE_PAGE", { teamId: team.id }, "TEAM_OWN"), { code: "BAD_REQUEST" });
  await assert.rejects(grant(s.owner, s, "FINALIZE_DECISION", { userId: s.ada.id }, "TEAM_OWN"), { code: "BAD_REQUEST" });
  // Who it does not reach.
  await assert.rejects(grant(s.owner, s, "FINALIZE_DECISION", { teamId: foreign.id }), { code: "BAD_REQUEST" });
  await assert.rejects(grant(s.owner, s, "FINALIZE_DECISION", { userId: s.guest.id }), { code: "BAD_REQUEST" });
  await assert.rejects(grant(s.owner, s, "FINALIZE_DECISION", { userId: s.outsider.id }), { code: "BAD_REQUEST" });

  sent.length = 0;
  const own = await withLiveChanges(() => grant(s.owner, s, "FINALIZE_DECISION", { teamId: team.id }, "TEAM_OWN"));
  assert.ok(published().some((notice) => notice.k === "permissions.changed"));
  assert.deepEqual([own.scope, own.target.kind, own.target.handle, own.target.archived], ["TEAM_OWN", "team", team.handle, false]);
  await assert.rejects(grant(s.owner, s, "FINALIZE_DECISION", { teamId: team.id }, "TEAM_OWN"), { code: "CONFLICT" });
  const person = await grant(s.owner, s, "VIEW_AUDIT_LOG", { userId: s.sam.id });
  assert.deepEqual(person.target, { kind: "person", userId: s.sam.id, label: "Sam Member" });
  await assert.rejects(grant(s.owner, s, "VIEW_AUDIT_LOG", { userId: s.sam.id }), { code: "CONFLICT" });
  assert.ok((await api(s.sam.id).permissions.mine({ workspaceId: s.workspaceId })).pages.includes("audit"));
  assert.equal((await matrix(s.ada, s)).grantCount, 2);

  // Removal: strangers learn nothing, members may not, the owner does.
  for (const stranger of [s.guest, s.outsider, other.owner]) await assert.rejects(api(stranger.id).permissions.removeGrant({ grantId: person.id }), { code: "NOT_FOUND" });
  await assert.rejects(api(s.admin.id).permissions.removeGrant({ grantId: person.id }), { code: "FORBIDDEN" });
  await api(s.owner.id).permissions.removeGrant({ grantId: person.id });
  await assert.rejects(api(s.owner.id).permissions.removeGrant({ grantId: person.id }), { code: "NOT_FOUND" });
  assert.ok(!(await api(s.sam.id).permissions.mine({ workspaceId: s.workspaceId })).pages.includes("audit"));
  const granted = await audits(s, "CAPABILITY_GRANTED");
  assert.deepEqual(granted.map((event) => [event.targetType, event.targetLabel, event.details.capability, event.details.scope]), [["TEAM", `@${team.handle}`, "FINALIZE_DECISION", "TEAM_OWN"], ["USER", "Sam Member", "VIEW_AUDIT_LOG", "ALL"]]);
  assert.deepEqual((await audits(s, "CAPABILITY_REVOKED")).map((event) => [event.targetId, event.actorUserId]), [[s.sam.id, s.owner.id]]);

  // An archived team can't be granted anything; its grants stay listed, marked.
  await prisma.team.update({ where: { id: team.id }, data: { archivedAt: new Date() } });
  await assert.rejects(grant(s.owner, s, "CREATE_PAGE", { teamId: team.id }), { code: "BAD_REQUEST" });
  const listed = await matrix(s.owner, s);
  assert.equal(listed.rows.find((row) => row.capability === "FINALIZE_DECISION").grants[0].target.archived, true);
  assert.deepEqual(listed.teams, []);

  // The 51st is refused.
  const teams = await Promise.all(Array.from({ length: 49 }, () => teamRow(s)));
  await prisma.capabilityGrant.createMany({ data: teams.map((row) => ({ workspaceId: s.workspaceId, capability: "CREATE_PAGE", teamId: row.id })) });
  await assert.rejects(grant(s.owner, s, "IMPORT_DATA", { userId: s.ada.id }), { code: "BAD_REQUEST" });
});

test("a team's grant finalizes its own decisions only, and the record and activity name the authority (FR-16, FR-18)", async () => {
  const s = await setup();
  const team = await teamRow(s, [s.ada]);
  const scoped = await grant(s.owner, s, "FINALIZE_DECISION", { teamId: team.id }, "TEAM_OWN");

  await assert.rejects(finalize(s.ada, s, await propose(s.ada, s)), { code: "FORBIDDEN" });
  const owned = await propose(s.sam, s, { teamId: team.id });
  await assert.rejects(finalize(s.sam, s, owned), { code: "FORBIDDEN" });
  await finalize(s.ada, s, owned);
  const record = await api(s.sam.id).decision.getById({ workspaceId: s.workspaceId, decisionId: owned.id });
  assert.equal(record.finalizedAuthority, `grant:team:${team.id}`);
  assert.deepEqual(record.finalizedTeam, { id: team.id, name: "Architecture" });
  const summaryOf = async (kind, subjectId) => (await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: s.workspaceId, kind, subjectId } })).summary;
  const finalized = await summaryOf("DECISION_FINALIZED", owned.id);
  assert.deepEqual([finalized.authority, finalized.authorityTeam], [`grant:team:${team.id}`, "Architecture"]);

  // Replacing the team's decision takes the same grant; the replacement may be anyone's.
  const newer = await propose(s.ada, s, { question: "Which database now?" });
  await finalize(s.admin, s, newer);
  assert.equal((await api(s.sam.id).decision.getById({ workspaceId: s.workspaceId, decisionId: newer.id })).finalizedTeam, null);
  const versions = Object.fromEntries((await prisma.decision.findMany({ where: { id: { in: [owned.id, newer.id] } }, select: { id: true, version: true } })).map((row) => [row.id, row.version]));
  const supersede = (who, from, to) => api(who.id).decision.supersede({ workspaceId: s.workspaceId, oldDecisionId: from.id, replacementDecisionId: to.id, expectedOldVersion: versions[from.id], expectedReplacementVersion: versions[to.id], reason: "The load grew past one database." });
  await assert.rejects(supersede(s.ada, newer, owned), { code: "FORBIDDEN" });
  await supersede(s.ada, owned, newer);
  const replaced = await summaryOf("DECISION_SUPERSEDED", owned.id);
  assert.deepEqual([replaced.authority, replaced.authorityTeam], [`grant:team:${team.id}`, "Architecture"]);

  // A person grant wins over the team's, and a role over both.
  await grant(s.owner, s, "FINALIZE_DECISION", { userId: s.ada.id });
  const authorityOf = async (who, decision) => { await finalize(who, s, decision); return (await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).finalizedAuthority; };
  assert.equal(await authorityOf(s.ada, await propose(s.ada, s, { teamId: team.id })), "grant:person");
  await setLowest(s.owner, s, "FINALIZE_DECISION", "MEMBER");
  assert.equal(await authorityOf(s.ada, await propose(s.ada, s, { teamId: team.id })), "role:MEMBER");
  await setLowest(s.owner, s, "FINALIZE_DECISION", "ADMIN");

  // Without the grants the next finalize is refused.
  const waiting = await propose(s.ada, s, { teamId: team.id });
  for (const row of (await rowOf(s.owner, s, "FINALIZE_DECISION")).grants) await api(s.owner.id).permissions.removeGrant({ grantId: row.id });
  assert.ok(scoped.id);
  await assert.rejects(finalize(s.ada, s, waiting), { code: "FORBIDDEN" });
});

test("explanations name the role, the grant and its limits, for managers and for oneself (FR-19)", async () => {
  const s = await setup();
  const team = await teamRow(s, [s.ada]);
  await grant(s.owner, s, "FINALIZE_DECISION", { teamId: team.id }, "TEAM_OWN");
  await grant(s.owner, s, "INVITE_MEMBERS", { teamId: team.id });
  await grant(s.owner, s, "IMPORT_DATA", { userId: s.ada.id });
  const explain = (who, about) => api(who.id).permissions.explain({ workspaceId: s.workspaceId, userId: about.id });

  const answer = await explain(s.admin, s.ada);
  assert.deepEqual(answer, await explain(s.ada, s.ada));
  assert.deepEqual(answer, await api(s.ada.id).permissions.mine({ workspaceId: s.workspaceId }));
  const row = (capability) => answer.capabilities.find((item) => item.capability === capability);
  assert.deepEqual(row("CREATE_DISCUSSION").reasons, [{ kind: "role", role: "MEMBER" }]);
  assert.deepEqual([row("FINALIZE_DECISION").allowed, row("FINALIZE_DECISION").teamOwnOnly], [false, [team.id]]);
  assert.deepEqual(row("FINALIZE_DECISION").reasons, [{ kind: "grant", teamId: team.id, teamHandle: team.handle, scope: "TEAM_OWN" }]);
  assert.deepEqual(row("INVITE_MEMBERS").reasons, [{ kind: "grant", teamId: team.id, teamHandle: team.handle, scope: "ALL" }]);
  assert.deepEqual(row("IMPORT_DATA").reasons, [{ kind: "grant", teamId: null, teamHandle: null, scope: "ALL" }]);
  assert.deepEqual([row("VIEW_AUDIT_LOG").allowed, row("VIEW_AUDIT_LOG").reasons], [false, [{ kind: "none" }]]);

  // A member asks about themselves only; nobody asks about a guest or from outside.
  await assert.rejects(explain(s.ada, s.sam), { code: "FORBIDDEN" });
  await assert.rejects(explain(s.owner, s.guest), { code: "NOT_FOUND" });
  await assert.rejects(explain(s.owner, s.outsider), { code: "NOT_FOUND" });
  await assert.rejects(explain(s.guest, s.guest), { code: "NOT_FOUND" });
  await assert.rejects(explain(s.outsider, s.ada), { code: "NOT_FOUND" });
});
