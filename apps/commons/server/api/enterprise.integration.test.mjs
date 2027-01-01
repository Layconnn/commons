import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Enterprise, row 1 (H7 TDD, test plan; FRD FR-1 to FR-6, FR-14, FR-17,
// NFR-1 to NFR-4, NFR-14) against a real database: a GUEST membership is
// refused by every procedure exactly as a stranger is; capabilities equal the
// old matrix with no policy, follow policies and grants, and refresh at once;
// `via` on activity; the admin audit writer; tokens; the sweep route; owning
// teams; and the stub routers. Later rows change the stub expectations.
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
const { env } = jiti("../env.ts");
const { prisma, prismaTx } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { bumpCapabilityVersion, effectiveCapabilities, requireCapability } = jiti("../enterprise/capabilities.ts");
const { fullMemberRole, getAccessRole } = jiti("../enterprise/membership.ts");
const { runWithVia } = jiti("../enterprise/actor-context.ts");
const { recordAudit } = jiti("../enterprise/audit.ts");
const { mintToken, touchToken, verifyToken } = jiti("../enterprise/tokens.ts");
const { runEnterpriseSweep } = jiti("../enterprise/sweep.ts");
const { POST: sweepRoute } = jiti("../../app/api/enterprise/sweep/route.ts");
const { CAPABILITY_KEYS, DEFAULT_LOWEST, roleHolds } = jiti("../../lib/enterprise/capabilities.ts");
const { positionsBetween } = jiti("../../lib/pages/order.ts");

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
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `ent-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `en_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function setup() {
  const [owner, admin, ada, guest, outsider] = await Promise.all(["Olu Owner", "Amy Admin", "Ada Lovelace", "Gus Guest", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `en-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  // Row 4 creates guests through invites; here the membership is written directly.
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: guest.id, role: "GUEST" } });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Databases", body: "Which one?" } });
  return { ws: { id: ws.id, discussionId: discussion.id }, owner, admin, ada, guest, outsider, general };
}

const propose = (who, ws, overrides = {}) => api(who.id).decision.create({
  workspaceId: ws.id, sourceDiscussionId: ws.discussionId, idempotencyKey: randomUUID(), question: "Which database?", outcome: "Use PostgreSQL", rationale: "One database to run", ...overrides,
});
const finalize = (who, ws, decision) => api(who.id).decision.finalize({ workspaceId: ws.id, decisionId: decision.id, expectedVersion: decision.version });
async function teamRow(t, members = []) {
  const team = await prisma.team.create({ data: { workspaceId: t.ws.id, name: "Architecture", handle: `arch-${suffix().slice(0, 8)}`, createdByLabel: "Olu Owner" } });
  await prisma.teamMember.createMany({ data: members.map((member) => ({ teamId: team.id, workspaceId: t.ws.id, userId: member.id })) });
  return team;
}

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("every procedure refuses a guest exactly as it refuses a stranger (FR-2, NFR-2)", async (t) => {
  const s = await setup();
  const discussion = await api(s.owner.id).discussion.create({ workspaceId: s.ws.id, title: "Search", body: "How should search work?" });
  const comment = await api(s.owner.id).comment.create({ discussionId: discussion.id, body: "With an index." });
  const decision = await propose(s.owner, s.ws);
  const message = await api(s.owner.id).message.send({ workspaceId: s.ws.id, conversationId: s.general.id, body: "Hello", clientNonce: randomUUID() });
  const [position] = positionsBetween(null, null, 1);
  const page = await prisma.page.create({ data: { workspaceId: s.ws.id, position, title: "Handbook", access: "WORKSPACE", createdById: s.owner.id, createdByLabel: "Olu Owner", ownerId: s.owner.id } });
  const task = await api(s.owner.id).task.create({ workspaceId: s.ws.id, title: "Add an index" });

  // One input with the ids and fields procedures commonly take; the ones
  // whose input it does not satisfy answer BAD_REQUEST and are not counted.
  const input = {
    workspaceId: s.ws.id, discussionId: discussion.id, commentId: comment.id, decisionId: decision.id, conversationId: s.general.id,
    messageId: message.id ?? message.message?.id, pageId: page.id, taskId: task.id, userId: s.ada.id, memberId: s.ada.id,
    title: "A title", name: "A name", body: "Some text", question: "Which one?", outcome: "This one", rationale: "Because", query: "search",
    q: "search", role: "MEMBER", emoji: "👍", version: 1, expectedVersion: 1, take: 10, clientNonce: randomUUID(), idempotencyKey: randomUUID(),
    from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date().toISOString(), status: "TODO", enabled: true, value: true,
  };
  // The person's own account (nothing to do with a workspace), and leaving,
  // which a guest may do.
  const personal = new Set(["auth", "account", "oauth", "connections", "email", "push", "sessions", "twoStep"]);
  const skipped = new Set(["workspace.leave", "workspace.create"]);
  const call = async (who, path) => {
    try {
      const procedure = path.split(".").reduce((node, key) => node[key], api(who.id));
      await procedure(input);
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code ?? "UNKNOWN", message: error.message };
    }
  };

  const compared = [];
  for (const path of Object.keys(appRouter._def.procedures)) {
    if (personal.has(path.split(".")[0]) || skipped.has(path)) continue;
    const stranger = await call(s.outsider, path);
    if (stranger.ok || (stranger.code !== "FORBIDDEN" && stranger.code !== "NOT_FOUND")) continue;
    assert.deepEqual({ path, ...(await call(s.guest, path)) }, { path, ...stranger });
    compared.push(path);
  }
  t.diagnostic(`${compared.length} procedures refuse a guest as a stranger`);
  assert.ok(compared.length >= 60, `only ${compared.length} procedures were compared: ${compared.join(", ")}`);
  for (const path of ["workspace.getById", "discussion.listByWorkspace", "decision.getById", "message.list", "page.get", "task.get", "activity.listByWorkspace", "permissions.mine"]) {
    if (path in appRouter._def.procedures) assert.ok(compared.includes(path), path);
  }

  assert.equal(await fullMemberRole(prismaTx, s.ws.id, s.guest.id), null);
  assert.deepEqual(await getAccessRole(prismaTx, s.ws.id, s.guest.id), { role: "GUEST", guest: true });
  // Nobody can be given the guest role by a role change, and a guest is not listed as a member.
  await assert.rejects(api(s.owner.id).workspace.updateMemberRole({ workspaceId: s.ws.id, userId: s.ada.id, role: "GUEST" }), { code: "BAD_REQUEST" });
  const members = await api(s.owner.id).workspace.listMembers({ workspaceId: s.ws.id });
  assert.ok(!JSON.stringify(members).includes(s.guest.id));
});

test("with no policy, every capability equals the matrix before H7 (FR-14)", async () => {
  const s = await setup();
  for (const [who, role] of [[s.owner, "OWNER"], [s.admin, "ADMIN"], [s.ada, "MEMBER"]]) {
    const mine = await api(who.id).permissions.mine({ workspaceId: s.ws.id });
    assert.equal(mine.role, role);
    assert.deepEqual(mine.capabilities.filter((row) => row.allowed).map((row) => row.capability), CAPABILITY_KEYS.filter((key) => roleHolds(role, DEFAULT_LOWEST[key])));
  }
  assert.deepEqual((await api(s.ada.id).permissions.mine({ workspaceId: s.ws.id })).pages, ["teams", "permissions"]);
  assert.ok((await api(s.owner.id).permissions.mine({ workspaceId: s.ws.id })).pages.includes("sso"));
  assert.ok(!(await api(s.admin.id).permissions.mine({ workspaceId: s.ws.id })).pages.includes("sso"));
  const proposal = await propose(s.ada, s.ws);
  await assert.rejects(finalize(s.ada, s.ws, proposal), { code: "FORBIDDEN", message: "Only a workspace manager can finalize decisions." });
  await finalize(s.admin, s.ws, proposal);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: proposal.id } })).finalizedAuthority, "role:ADMIN");
});

test("policies and grants apply at once after a bump, and the authority is stored (FR-14, FR-17)", async () => {
  const s = await setup();
  assert.equal((await effectiveCapabilities(s.ws.id, s.ada.id)).caps.FINALIZE_DECISION, undefined);

  await prisma.capabilityPolicy.create({ data: { workspaceId: s.ws.id, capability: "FINALIZE_DECISION", lowestRole: "MEMBER" } });
  await bumpCapabilityVersion(s.ws.id);
  const byPolicy = await propose(s.ada, s.ws);
  await finalize(s.ada, s.ws, byPolicy);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: byPolicy.id } })).finalizedAuthority, "role:MEMBER");

  // Raised to owners: the admin loses it, the owner never does.
  await prisma.capabilityPolicy.update({ where: { workspaceId_capability: { workspaceId: s.ws.id, capability: "FINALIZE_DECISION" } }, data: { lowestRole: "OWNER" } });
  await bumpCapabilityVersion(s.ws.id);
  await assert.rejects(finalize(s.admin, s.ws, await propose(s.ada, s.ws)), { code: "FORBIDDEN" });
  await finalize(s.owner, s.ws, await propose(s.ada, s.ws));

  // A team grant limited to the team's own decisions.
  const team = await teamRow(s, [s.ada]);
  await prisma.capabilityGrant.create({ data: { workspaceId: s.ws.id, capability: "FINALIZE_DECISION", teamId: team.id, scope: "TEAM_OWN" } });
  await bumpCapabilityVersion(s.ws.id);
  await assert.rejects(finalize(s.ada, s.ws, await propose(s.ada, s.ws)), { code: "FORBIDDEN" });
  const owned = await propose(s.ada, s.ws, { teamId: team.id });
  await finalize(s.ada, s.ws, owned);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: owned.id } })).finalizedAuthority, `grant:team:${team.id}`);

  // An archived team's grants stop applying.
  const later = await propose(s.ada, s.ws, { teamId: team.id });
  await prisma.team.update({ where: { id: team.id }, data: { archivedAt: new Date() } });
  await bumpCapabilityVersion(s.ws.id);
  await assert.rejects(finalize(s.ada, s.ws, later), { code: "FORBIDDEN" });
  await assert.rejects(propose(s.ada, s.ws, { teamId: team.id }), { code: "BAD_REQUEST" });

  // Starting discussions for managers only.
  await prisma.capabilityPolicy.create({ data: { workspaceId: s.ws.id, capability: "CREATE_DISCUSSION", lowestRole: "ADMIN" } });
  await bumpCapabilityVersion(s.ws.id);
  await assert.rejects(api(s.ada.id).discussion.create({ workspaceId: s.ws.id, title: "Search", body: "How?" }), { code: "FORBIDDEN" });
  // A grant to a person brings it back; leaving removes the grant for good.
  await prisma.capabilityGrant.create({ data: { workspaceId: s.ws.id, capability: "CREATE_DISCUSSION", userId: s.ada.id } });
  await bumpCapabilityVersion(s.ws.id);
  await api(s.ada.id).discussion.create({ workspaceId: s.ws.id, title: "Search", body: "How?" });
  await api(s.owner.id).workspace.removeMember({ workspaceId: s.ws.id, userId: s.ada.id });
  assert.equal(await effectiveCapabilities(s.ws.id, s.ada.id), null);
  assert.equal(await prisma.capabilityGrant.count({ where: { workspaceId: s.ws.id, userId: s.ada.id } }), 0);
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0);
});

test("a capability check adds under 5 ms to a role read (NFR-4)", async () => {
  const s = await setup();
  const p95 = async (work) => {
    const timings = [];
    for (let run = 0; run < 105; run += 1) { const started = performance.now(); await work(); timings.push(performance.now() - started); }
    const measured = timings.slice(5).sort((a, b) => a - b);
    return measured[94];
  };
  const role = await p95(() => fullMemberRole(prismaTx, s.ws.id, s.ada.id));
  const check = await p95(() => requireCapability(s.ws.id, s.ada.id, "CREATE_PAGE", "timing"));
  assert.ok(check - role < 5, `role ${role.toFixed(2)} ms, check ${check.toFixed(2)} ms`);
});

test("activity says how it was made, and the feed shows it only when it was not the app (FR-3)", async () => {
  const s = await setup();
  await propose(s.ada, s.ws, { question: "By hand?" });
  await runWithVia({ via: "API", viaRef: "tok_1", viaLabel: "ci-bot" }, () => propose(s.ada, s.ws, { question: "By a token?" }));
  const rows = await prisma.activityEvent.findMany({ where: { workspaceId: s.ws.id, kind: "DECISION_PROPOSED" }, orderBy: { createdAt: "asc" }, select: { via: true, viaRef: true, viaLabel: true } });
  assert.deepEqual(rows, [{ via: "APP", viaRef: null, viaLabel: null }, { via: "API", viaRef: "tok_1", viaLabel: "ci-bot" }]);
  const feed = (await api(s.ada.id).activity.listByWorkspace({ workspaceId: s.ws.id })).items.filter((item) => item.kind === "DECISION_PROPOSED");
  assert.deepEqual(feed.map((item) => item.via), [{ kind: "API", label: "ci-bot" }, null]);
});

test("the audit writer fills the actor, area and via, strips secrets, and rolls back with its change (FR-4)", async () => {
  const s = await setup();
  await withLiveChanges(() => runWithVia({ via: "API", viaRef: "tok_1", viaLabel: "ci-bot" }, () => prisma.$transaction((tx) => recordAudit(tx, {
    workspaceId: s.ws.id, actor: { type: "USER", userId: s.owner.id }, action: "WEBHOOK_CREATED", target: { type: "WEBHOOK", id: "ep_1", label: "Deploys" },
    details: { url: "https://hooks.example.com", secret: "whsec_x", nested: { accessToken: "x", events: ["decision.finalized"] } },
    client: { device: "Chrome on Windows", ip: "203.0.113.9" },
  }))));
  const row = await prisma.auditEvent.findFirstOrThrow({ where: { workspaceId: s.ws.id } });
  assert.deepEqual(
    [row.actorType, row.actorUserId, row.actorLabel, row.actorRole, row.area, row.via, row.viaLabel, row.ip, row.device],
    ["USER", s.owner.id, "Olu Owner", "OWNER", "INTEGRATIONS", "API", "ci-bot", "203.0.113.9", "Chrome on Windows"],
  );
  assert.deepEqual(row.details, { url: "https://hooks.example.com", nested: { events: ["decision.finalized"] } });
  const notice = published().find((entry) => entry.k === "audit.appended");
  assert.equal(notice.channel, `ws:${s.ws.id}`);
  assert.ok(!JSON.stringify(notice).includes("Deploys"), "ids only");

  sent.length = 0;
  await assert.rejects(withLiveChanges(() => prisma.$transaction(async (tx) => {
    await recordAudit(tx, { workspaceId: s.ws.id, actor: "system", action: "RETENTION_RUN", target: { type: "WORKSPACE" } });
    throw new Error("rolled back");
  })));
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: s.ws.id } }), 1);
  assert.equal(published().length, 0);
});

test("tokens verify by kind, secret, expiry and revocation (FR-32)", async () => {
  const s = await setup();
  const minted = mintToken("PERSONAL");
  await prisma.apiToken.create({ data: { id: minted.id, kind: "PERSONAL", name: "ci", userId: s.ada.id, workspaceIds: [s.ws.id], scopes: ["decisions:read"], secretHash: minted.secretHash, lastFour: minted.lastFour, createdById: s.ada.id, createdByLabel: "Ada Lovelace" } });
  const reason = async (raw, kinds = ["PERSONAL"]) => { const result = await verifyToken(prismaTx, raw, kinds); return result.ok ? "ok" : result.reason; };
  assert.equal(await reason(minted.display), "ok");
  assert.equal(await reason("nonsense"), "malformed");
  assert.equal(await reason(minted.display, ["SCIM"]), "wrong_kind");
  assert.equal(await reason(mintToken("PERSONAL").display), "unknown");
  assert.equal(await reason(minted.display.replace(minted.secret, mintToken("PERSONAL").secret)), "unknown");
  await touchToken(minted.id);
  const first = (await prisma.apiToken.findUniqueOrThrow({ where: { id: minted.id } })).lastUsedAt;
  assert.ok(first);
  await touchToken(minted.id);
  assert.deepEqual((await prisma.apiToken.findUniqueOrThrow({ where: { id: minted.id } })).lastUsedAt, first, "at most once a minute");
  await prisma.apiToken.update({ where: { id: minted.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal(await reason(minted.display), "expired");
  await prisma.apiToken.update({ where: { id: minted.id }, data: { revokedAt: new Date() } });
  assert.equal(await reason(minted.display), "revoked");
});

test("the sweep route needs its secret, runs every step and prunes what has expired (FR-6)", async () => {
  const s = await setup();
  const old = new Date(Date.now() - 400 * 86_400_000);
  const event = (createdAt) => prisma.auditEvent.create({ data: { workspaceId: s.ws.id, actorType: "SYSTEM", actorLabel: "Commons", area: "DATA", action: "RETENTION_RUN", targetType: "WORKSPACE", createdAt } });
  await event(old);
  await event(new Date());
  const saved = env.DIGEST_RUN_SECRET;
  const post = (secret) => sweepRoute(new Request("http://localhost/api/enterprise/sweep", { method: "POST", headers: secret ? { authorization: `Bearer ${secret}` } : {} }));
  try {
    env.DIGEST_RUN_SECRET = undefined;
    assert.equal((await post("s".repeat(40))).status, 503);
    env.DIGEST_RUN_SECRET = "s".repeat(40);
    assert.equal((await post(null)).status, 401);
    assert.equal((await post("x".repeat(40))).status, 401);
    const response = await post("s".repeat(40));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, "ok");
    assert.equal(body.done, true);
    assert.ok(Object.values(body.steps).length >= 6);
  } finally {
    env.DIGEST_RUN_SECRET = saved;
  }
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: s.ws.id } }), 1);

  // One failing step never stops the rest; no time left answers done: false.
  const ran = [];
  const report = await runEnterpriseSweep(new Date(), Date.now() + 10_000, [
    { name: "broken", run: async () => { throw new Error("nope"); } },
    { name: "fine", run: async () => { ran.push("fine"); return { count: 2, done: true }; } },
  ]);
  assert.deepEqual([report.done, report.steps, ran], [false, { fine: 2 }, ["fine"]]);
  assert.equal((await runEnterpriseSweep(new Date(), Date.now() - 1)).done, false);
});

test("decisions and tasks carry an owning team of the same workspace (FR-12)", async () => {
  const s = await setup();
  const other = await setup();
  const team = await teamRow(s, [s.ada]);
  const foreign = await teamRow(other);
  const decision = await propose(s.ada, s.ws, { teamId: team.id });
  assert.equal((await api(s.ada.id).decision.getById({ workspaceId: s.ws.id, decisionId: decision.id })).teamId, team.id);
  const task = await api(s.ada.id).task.create({ workspaceId: s.ws.id, title: "Draw it", teamId: team.id });
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).teamId, team.id);
  await assert.rejects(propose(s.ada, s.ws, { teamId: foreign.id }), { code: "BAD_REQUEST" });
  await assert.rejects(api(s.ada.id).task.create({ workspaceId: s.ws.id, title: "Draw it", teamId: foreign.id }), { code: "BAD_REQUEST" });
});

// Later rows delete their line as they fill their router.
test("the stub procedures answer that they are not available yet, and only to signed-in people", async () => {
  const s = await setup();
  const ws = { workspaceId: s.ws.id };
  const caller = api(s.owner.id);
  const stubs = [
    ["team.list", () => caller.team.list(ws)], // row 2
    ["permissions.matrix", () => caller.permissions.matrix(ws)], // row 3
    ["guest.list", () => caller.guest.list(ws)], // row 4
    ["audit.list", () => caller.audit.list(ws)], // row 5
    ["apiToken.listWorkspace", () => caller.apiToken.listWorkspace(ws)], // row 6
    ["webhook.list", () => caller.webhook.list(ws)], // row 7
    ["importer.list", () => caller.importer.list(ws)], // row 8
    ["sso.get", () => caller.sso.get(ws)], // row 9
    ["scim.get", () => caller.scim.get(ws)], // row 10
    ["dataControls.get", () => caller.dataControls.get(ws)], // row 11
  ];
  for (const [name, call] of stubs) await assert.rejects(call(), { code: "SERVICE_UNAVAILABLE", message: "This isn't available yet." }, name);
  const nobody = appRouter.createCaller({ user: null, requestId: "ent-anon", headers: new Headers(), requestMethod: "POST", ip: null, responseHeaders: new Headers() });
  await assert.rejects(nobody.team.list(ws), { code: "UNAUTHORIZED" });
  assert.ok((await caller.webhook.catalog()).some((entry) => entry.type === "decision.finalized"));
});
