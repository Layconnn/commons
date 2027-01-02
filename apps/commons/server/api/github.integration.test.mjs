import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Work: GitHub, row 7 (H5 TDD, test plan; FRD FR-47 to FR-55, FR-76, NFR-2,
// NFR-3, NFR-12) against a real database, with the fake GitHub client and
// payloads signed here with a test secret: without the App (503 without
// reading the body, manual links still save); connecting with a valid,
// forged, replayed or foreign state, the wrong user, an installation the
// user cannot reach, an existing installation and a taken prefix; webhook
// signatures valid, invalid and missing, replayed deliveries and the 5 MB
// cap; pull request keys in the title, branch and body, decision links,
// closing flags, state changes, a removed key, pushes and issues, with
// history, work events and live notices; uninstall, suspension and
// repository removal; authors matched through OAuthAccount; manual links
// (read, duplicate, cap, remove, refresh, GitHub down); disconnect; no body
// text in any table; and webhook timing.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
// CI has no GitHub App: the variables stay unset and tests set a
// configuration in-process (NFR-12).
for (const name of ["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "GITHUB_APP_PRIVATE_KEY", "GITHUB_WEBHOOK_SECRET"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { nextTaskNumber } = jiti("../work/numbering.ts");
const { TASK_WRITE_SELECT } = jiti("../work/task-write.ts");
const { setWorkSchedulerForTests } = jiti("../work/events.ts");
const { setGitHubClientForTests } = jiti("../github/client.ts");
const { FakeGitHubClient } = jiti("../github/fake-client.ts");
const { setGitHubAppConfigForTests } = jiti("../github/config.ts");
const { signPayload } = jiti("../github/signature.ts");
const { handleGitHubWebhook } = jiti("../github/webhook.ts");
const { signInstallState } = jiti("../github/state.ts");
const { githubService } = jiti("../services/github.service.ts");
const setupRoute = jiti("../../app/api/github/setup/route.ts");

setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (name, payload, options) => ({ id: options.jobId });

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
setWorkSchedulerForTests(() => undefined);

const SECRET = "test-webhook-secret-0123456789";
const ORIGIN = "https://commons.test";
const CONFIG = { appId: "12345", slug: "commons-test", clientId: "Iv1.test", clientSecret: "test-client-secret", privateKey: "unused: the fake client signs nothing", webhookSecret: SECRET };
const fixture = (name) => JSON.parse(readFileSync(new URL(`../github/fixtures/${name}.json`, import.meta.url), "utf8"));

let fake;
beforeEach(() => {
  sent.length = 0;
  fake = new FakeGitHubClient();
  setGitHubClientForTests(fake);
  setGitHubAppConfigForTests(CONFIG);
});

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
let counter = 0;
const uniqueId = () => 1_000_000_000 + Math.floor(Math.random() * 900_000_000) + (counter += 1);
const letters = () => Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `gh-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `gh_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

// A workspace with an owner, two members and an outsider, and its own prefix.
async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `gh-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const prefix = `G${letters()}`;
  await prisma.workspace.update({ where: { id: ws.id }, data: { taskPrefix: prefix } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return { ws, owner, ada, sam, outsider, discussion, prefix };
}

// Tasks written the way row 2's service does: a number in the insert's transaction.
async function makeTask(t, extra = {}) {
  return prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    return tx.task.create({
      data: { workspaceId: t.ws.id, number, title: `Task ${number}`, position: String(1000 + number), createdById: t.ada.id, createdByLabel: "Ada Lovelace", ...extra },
      select: { ...TASK_WRITE_SELECT, createdById: true },
    });
  });
}
const keyOf = (t, task) => `${t.prefix}-${task.number}`;

async function decision(t) {
  return api(t.ada.id).decision.create({ workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(), question: `Use Postgres for search? ${suffix().slice(0, 6)}` });
}

// An installation with one repository, connected to the workspace.
async function connect(t) {
  const installationId = uniqueId();
  const repoId = uniqueId();
  const repo = `Acme/Web-${suffix().slice(0, 6)}`;
  const installation = await prisma.gitHubInstallation.create({ data: { installationId: BigInt(installationId), accountLogin: "acme", accountType: "Organization" } });
  await prisma.gitHubRepository.create({ data: { installationRef: installation.id, repoId: BigInt(repoId), fullName: repo.toLowerCase(), isPrivate: true } });
  const connection = await prisma.gitHubConnection.create({ data: { workspaceId: t.ws.id, installationRef: installation.id, connectedById: t.owner.id, connectedByLabel: "Olu Owner" } });
  return { installationId, installationRef: installation.id, repoId, repo, connection };
}

function pullPayload(conn, { action = "opened", number = 118, title = "Add the search index", body = "", branch = "feature", ...pull } = {}) {
  const payload = fixture("pull_request.opened");
  payload.action = action;
  payload.installation.id = conn.installationId;
  payload.repository = { ...payload.repository, id: conn.repoId, full_name: conn.repo };
  payload.number = number;
  Object.assign(payload.pull_request, { number, title, body, head: { ref: branch, sha: "a".repeat(40) }, html_url: `https://github.com/${conn.repo}/pull/${number}` }, pull);
  return payload;
}

function withRepo(name, conn) {
  const payload = fixture(name);
  payload.installation.id = conn.installationId;
  payload.repository = { ...payload.repository, id: conn.repoId, full_name: conn.repo };
  return payload;
}

async function deliver(event, payload, options = {}) {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const headers = new Headers({ "content-type": "application/json", "x-github-event": event, "x-github-delivery": options.id ?? randomUUID() });
  const signature = options.signature === undefined ? signPayload(raw, SECRET) : options.signature;
  if (signature) headers.set("x-hub-signature-256", signature);
  const request = new Request("http://localhost/api/github/webhook", { method: "POST", headers, body: raw });
  const response = await withLiveChanges(() => handleGitHubWebhook(request, { origin: ORIGIN }));
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

// A request whose body records whether anything read it.
function untouchedRequest(headers) {
  const state = { pulled: false };
  const body = new ReadableStream({ pull(controller) { state.pulled = true; controller.enqueue(new TextEncoder().encode("{}")); controller.close(); } }, { highWaterMark: 0 });
  return { state, request: { url: "http://localhost/api/github/webhook", headers: new Headers(headers), body } };
}

const linksOf = (where) => prisma.gitHubLink.findMany({ where, orderBy: { createdAt: "asc" } });

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

after(async () => {
  setLiveDriverForTests(undefined);
  setWorkSchedulerForTests(null);
  setGitHubClientForTests(null);
  setGitHubAppConfigForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("without the App: 503 without reading the body, no connect, and manual links still save as Unknown (FR-47, NFR-12)", async () => {
  setGitHubAppConfigForTests("none");
  setGitHubClientForTests(null);
  const t = await team();
  const untouched = untouchedRequest({ "x-github-event": "ping" });
  const response = await handleGitHubWebhook(untouched.request);
  assert.equal(response.status, 503);
  assert.equal(untouched.state.pulled, false);

  assert.equal((await api(t.owner.id).github.status({ workspaceId: t.ws.id })).configured, false);
  await expectCode(api(t.owner.id).github.connectUrl({ workspaceId: t.ws.id }), "PRECONDITION_FAILED", /isn't set up/);
  assert.deepEqual(await api(t.sam.id).github.connection({ workspaceId: t.ws.id }), { configured: false, canManage: false, connections: [] });

  const task = await makeTask(t);
  const link = await api(t.sam.id).github.addLink({ workspaceId: t.ws.id, taskId: task.id, url: "https://github.com/Acme/Web/pull/12/files" });
  assert.equal(link.state, "UNKNOWN");
  assert.equal(link.title, null);
  assert.equal(link.repoFullName, "acme/web");
  assert.equal(link.url, "https://github.com/Acme/Web/pull/12");
  assert.deepEqual(link.viewer, { canRemove: true, canRefresh: false });
  await expectCode(api(t.sam.id).github.refreshLink({ workspaceId: t.ws.id, linkId: link.id }), "PRECONDITION_FAILED");
  const commit = await api(t.sam.id).github.addLink({ workspaceId: t.ws.id, taskId: task.id, url: "https://github.com/acme/web/commit/ABCDEF1" });
  assert.equal(commit.sha, "abcdef1");
  assert.equal((await api(t.ada.id).github.linksForTask({ workspaceId: t.ws.id, taskId: task.id })).length, 2);
});

test("connecting checks the signed state, the user, the nonce and the installation, and stores nothing on failure (FR-48, NFR-13)", async () => {
  const t = await team();
  const installationId = uniqueId();
  const repoId = uniqueId();
  fake.installations = [{ installationId, account: { login: "acme-org", type: "Organization" }, suspended: false }];
  fake.repositories.set(installationId, [{ repoId, fullName: "Acme-Org/Web", isPrivate: true, defaultBranch: "main", canWriteContents: true }]);
  fake.codes.set("code-ok", "user-token-ok");
  fake.userAccess.set("user-token-ok", [installationId]);
  fake.codes.set("code-other", "user-token-other");
  fake.userAccess.set("user-token-other", []);

  await expectCode(api(t.sam.id).github.connectUrl({ workspaceId: t.ws.id }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).github.connectUrl({ workspaceId: t.ws.id }), "NOT_FOUND");
  const urls = await api(t.owner.id).github.connectUrl({ workspaceId: t.ws.id });
  assert.match(urls.url, /^https:\/\/github\.com\/apps\/commons-test\/installations\/new\?state=/);
  assert.match(urls.existingUrl, /^https:\/\/github\.com\/login\/oauth\/authorize\?client_id=Iv1\.test&state=/);
  const state = new URL(urls.url).searchParams.get("state");
  const connections = () => prisma.gitHubConnection.count({ where: { workspaceId: t.ws.id } });

  // Forged, expired, someone else's session, an installation the user cannot reach.
  assert.deepEqual(await githubService.completeSetup({ userId: t.owner.id, state: `${state}x`, code: "code-ok", installationId: String(installationId) }), { kind: "failed", workspaceId: null, code: "confirm" });
  const expired = signInstallState({ workspaceId: t.ws.id, userId: t.owner.id }, process.env.JWT_SECRET, Date.now() - 11 * 60 * 1000);
  assert.equal((await githubService.completeSetup({ userId: t.owner.id, state: expired, code: "code-ok", installationId: String(installationId) })).kind, "failed");
  assert.equal((await githubService.completeSetup({ userId: t.sam.id, state, code: "code-ok", installationId: String(installationId) })).code, "confirm");
  const other = signInstallState({ workspaceId: t.ws.id, userId: t.owner.id }, process.env.JWT_SECRET);
  assert.equal((await githubService.completeSetup({ userId: t.owner.id, state: other, code: "code-other", installationId: String(installationId) })).code, "confirm");
  assert.equal(await connections(), 0);
  assert.equal(await prisma.gitHubInstallation.count({ where: { installationId: BigInt(installationId) } }), 0);

  // The real thing.
  const done = await githubService.completeSetup({ userId: t.owner.id, state, code: "code-ok", installationId: String(installationId) });
  assert.equal(done.kind, "done");
  assert.match(done.to, new RegExp(`^/workspace/${t.ws.id}/settings/github\\?connected=c`));
  const stored = await prisma.gitHubConnection.findFirstOrThrow({ where: { workspaceId: t.ws.id }, include: { installation: { include: { repositories: true } } } });
  assert.equal(stored.installation.accountLogin, "acme-org");
  assert.deepEqual(stored.installation.repositories.map((repo) => [repo.fullName, repo.canWriteContents]), [["acme-org/web", true]]);
  assert.equal(stored.connectedByLabel, "Olu Owner");
  const activity = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, kind: "GITHUB_CONNECTED" } });
  assert.equal(activity.subjectType, "INTEGRATION");
  assert.equal(activity.summary.account, "acme-org");

  // Single use: the same state again stores nothing new.
  assert.equal((await githubService.completeSetup({ userId: t.owner.id, state, code: "code-ok", installationId: String(installationId) })).kind, "failed");
  assert.equal(await connections(), 1);
  // The installer's token was used and dropped.
  const leaked = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "ActivityEvent" t WHERE row_to_json(t)::text LIKE $1`, "%user-token-ok%");
  assert.equal(leaked[0].n, 0);

  const view = await api(t.sam.id).github.connection({ workspaceId: t.ws.id });
  assert.equal(view.canManage, false);
  assert.equal(view.connections[0].repositories[0].fullName, "acme-org/web");
  assert.equal(view.connections[0].manageUrl, `https://github.com/organizations/acme-org/settings/installations/${installationId}`);
  assert.deepEqual((await api(t.sam.id).github.repositories({ workspaceId: t.ws.id })).map((repo) => repo.fullName), ["acme-org/web"]);
});

test("an existing installation connects from a choice, and a taken prefix is refused with nothing stored (FR-2, FR-48)", async () => {
  const t = await team();
  const [first, second] = [uniqueId(), uniqueId()];
  fake.installations = [
    { installationId: first, account: { login: "acme-a", type: "Organization" }, suspended: false },
    { installationId: second, account: { login: "ada-personal", type: "User" }, suspended: false },
  ];
  fake.repositories.set(first, []);
  fake.repositories.set(second, []);
  fake.codes.set("code-both", "token-both");
  fake.userAccess.set("token-both", [first, second]);
  const state = new URL((await api(t.owner.id).github.connectUrl({ workspaceId: t.ws.id })).existingUrl).searchParams.get("state");
  const offered = await githubService.completeSetup({ userId: t.owner.id, state, code: "code-both" });
  assert.equal(offered.kind, "done");
  const ticket = new URL(offered.to, ORIGIN).searchParams.get("choose");
  assert.ok(ticket);
  assert.equal(await prisma.gitHubConnection.count({ where: { workspaceId: t.ws.id } }), 0);
  assert.equal((await githubService.completeSetup({ userId: t.sam.id, ticket, pick: String(second) })).kind, "failed");
  assert.equal((await githubService.completeSetup({ userId: t.owner.id, ticket, pick: "999" })).kind, "failed");
  assert.equal((await githubService.completeSetup({ userId: t.owner.id, ticket, pick: String(second) })).kind, "done");
  const connection = await prisma.gitHubConnection.findFirstOrThrow({ where: { workspaceId: t.ws.id }, include: { installation: true } });
  assert.equal(connection.installation.accountLogin, "ada-personal");
  assert.equal(connection.installation.accountType, "User");

  // Another workspace with the same prefix cannot join that installation.
  const other = await team("Beta");
  await prisma.workspace.update({ where: { id: other.ws.id }, data: { taskPrefix: t.prefix } });
  fake.codes.set("code-beta", "token-beta");
  fake.userAccess.set("token-beta", [first, second]);
  const betaState = new URL((await api(other.owner.id).github.connectUrl({ workspaceId: other.ws.id })).url).searchParams.get("state");
  const refused = await githubService.completeSetup({ userId: other.owner.id, state: betaState, code: "code-beta", installationId: String(second) });
  assert.deepEqual(refused, { kind: "failed", workspaceId: other.ws.id, code: "prefix", prefix: t.prefix });
  assert.equal(await prisma.gitHubConnection.count({ where: { workspaceId: other.ws.id } }), 0);
  // The first installation has no clash and connects.
  const betaAgain = new URL((await api(other.owner.id).github.connectUrl({ workspaceId: other.ws.id })).url).searchParams.get("state");
  assert.equal((await githubService.completeSetup({ userId: other.owner.id, state: betaAgain, code: "code-beta", installationId: String(first) })).kind, "done");
});

test("the setup route hops once on this site, then asks a signed-out person to sign in (FR-48)", async () => {
  const first = await setupRoute.GET(new Request("http://localhost/api/github/setup?state=s&code=c&installation_id=1&setup_action=install"));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.match(await first.text(), /installation_id=1&amp;setup_action=install&amp;hop=1/);
  const second = await setupRoute.GET(new Request("http://localhost/api/github/setup?state=s&code=c&installation_id=1&hop=1"));
  assert.match(await second.text(), /\/login\?next=%2Fapi%2Fgithub%2Fsetup%3Fstate%3Ds/);
});

test("webhook deliveries need a valid signature, a new delivery id and a body under 5 MB; unknown events answer 204 (FR-50, NFR-2)", async () => {
  const t = await team();
  const conn = await connect(t);
  const payload = pullPayload(conn);
  assert.equal((await deliver("pull_request", payload, { signature: null })).status, 401);
  assert.equal((await deliver("pull_request", payload, { signature: "sha256=" + "0".repeat(64) })).status, 401);
  assert.equal((await deliver("pull_request", payload, { signature: signPayload(JSON.stringify(payload), "another-secret-0123456789") })).status, 401);
  // A rejected delivery is not remembered, so a correct retry is processed.
  const id = randomUUID();
  assert.equal((await deliver("pull_request", payload, { id, signature: "sha256=bad" })).status, 401);
  assert.equal(await prisma.gitHubDelivery.count({ where: { id } }), 0);
  assert.deepEqual(await deliver("pull_request", payload, { id }), { status: 200, body: { ok: true } });
  assert.deepEqual(await deliver("pull_request", payload, { id }), { status: 200, body: { duplicate: true } });
  assert.equal((await deliver("ping", { zen: "Keep it logically awesome." })).status, 204);
  // Too large: by its declared length (never read), or as it streams in.
  const declared = untouchedRequest({ "x-github-event": "pull_request", "content-length": String(6 * 1024 * 1024) });
  assert.equal((await handleGitHubWebhook(declared.request)).status, 413);
  assert.equal(declared.state.pulled, false);
  assert.equal((await deliver("pull_request", JSON.stringify({ padding: "x".repeat(5 * 1024 * 1024 + 10) }))).status, 413);
});

test("pull requests link the tasks their title, branch and body name and the decisions their body links, with closing flags, history, work events and live notices (FR-51, FR-52, FR-76)", async () => {
  const t = await team();
  const conn = await connect(t);
  const [byTitle, byBranch, byBody, unrelated] = [await makeTask(t), await makeTask(t), await makeTask(t), await makeTask(t)];
  const served = await decision(t);
  await prisma.task.update({ where: { id: byTitle.id }, data: { decisionId: served.id } });
  const linked = await decision(t);
  const elsewhere = await team("Beta");
  const foreign = await decision(elsewhere);
  const payload = pullPayload(conn, {
    title: `${keyOf(t, byTitle)} Add the search index`,
    branch: `feature/${keyOf(t, byBranch).toLowerCase()}-index`,
    body: `Also touches ${keyOf(t, byBody)}.\n\nFixes ${keyOf(t, byTitle)}\n\nDecision: ${ORIGIN}/workspace/${t.ws.id}/decisions/${linked.id} and ${ORIGIN}/workspace/${elsewhere.ws.id}/decisions/${foreign.id}`,
    requested_reviewers: [{ login: "sam", id: 7 }],
  });
  sent.length = 0;
  assert.deepEqual(await deliver("pull_request", payload), { status: 200, body: { ok: true } });

  const links = await linksOf({ workspaceId: t.ws.id });
  assert.deepEqual(links.map((link) => link.taskId ?? link.decisionId).sort(), [byTitle.id, byBranch.id, byBody.id, linked.id].sort());
  const titleLink = links.find((link) => link.taskId === byTitle.id);
  assert.equal(titleLink.origin, "WEBHOOK");
  assert.equal(titleLink.kind, "PULL_REQUEST");
  assert.equal(titleLink.repoFullName, conn.repo.toLowerCase());
  assert.equal(titleLink.number, 118);
  assert.equal(titleLink.state, "OPEN");
  assert.equal(titleLink.reviewRequested, true);
  assert.equal(titleLink.closing, true);
  assert.equal(titleLink.branch, `feature/${keyOf(t, byBranch).toLowerCase()}-index`);
  assert.equal(titleLink.authorLogin, "ada-gh");
  assert.equal(titleLink.authorGitHubId, 99n);
  assert.equal(links.find((link) => link.taskId === byBody.id).closing, false);
  assert.equal(await prisma.gitHubLink.count({ where: { taskId: unrelated.id } }), 0);
  assert.equal(await prisma.gitHubLink.count({ where: { decisionId: foreign.id } }), 0);

  // History (actor GitHub) and the work events rules react to.
  const history = await prisma.taskEvent.findMany({ where: { taskId: byTitle.id, field: "link_added" } });
  assert.equal(history.length, 1);
  assert.equal(history[0].actorLabel, "GitHub");
  assert.equal(history[0].actorId, null);
  assert.equal(history[0].toValue.number, 118);
  const events = await prisma.workEvent.findMany({ where: { workspaceId: t.ws.id }, orderBy: { id: "asc" } });
  const opened = events.filter((event) => event.kind === "PR_OPENED");
  assert.equal(opened.length, 3);
  assert.deepEqual(opened.find((event) => event.taskIds[0] === byTitle.id).payload, { closing: true, repo: conn.repo.toLowerCase(), prNumber: 118, authorGitHubId: "99" });
  assert.equal(events.filter((event) => event.kind === "LINKS_CHANGED").length, 1);

  // github.changed per task (with its decision) and for the linked decision; no `by`.
  const notices = published().filter((notice) => notice.k === "github.changed");
  assert.ok(notices.some((notice) => notice.w === t.ws.id && notice.i === byTitle.id && notice.x === served.id));
  assert.ok(notices.some((notice) => notice.i === byBranch.id));
  assert.ok(notices.some((notice) => notice.x === linked.id && !notice.i));
  assert.ok(notices.every((notice) => notice.by === undefined && notice.w === t.ws.id));

  const views = await api(t.sam.id).github.linksForTask({ workspaceId: t.ws.id, taskId: byTitle.id });
  assert.equal(views.length, 1);
  assert.deepEqual(views[0].viewer, { canRemove: false, canRefresh: true });
  assert.equal((await api(t.sam.id).github.linksForDecision({ workspaceId: t.ws.id, decisionId: linked.id })).length, 1);
  await expectCode(api(t.outsider.id).github.linksForTask({ workspaceId: t.ws.id, taskId: byTitle.id }), "NOT_FOUND");
  await expectCode(api(elsewhere.owner.id).github.linksForDecision({ workspaceId: t.ws.id, decisionId: linked.id }), "NOT_FOUND");
});

test("later events move the state, and a key removed from the pull request removes its webhook link while manual links stay (FR-52)", async () => {
  const t = await team();
  const conn = await connect(t);
  const [kept, dropped, manual] = [await makeTask(t), await makeTask(t), await makeTask(t)];
  const all = `${keyOf(t, kept)} ${keyOf(t, dropped)} ${keyOf(t, manual)} Search`;
  await deliver("pull_request", pullPayload(conn, { title: all, draft: true }));
  assert.equal((await linksOf({ taskId: kept.id }))[0].state, "DRAFT");
  // A member had added the same pull request to the third task by hand.
  await prisma.gitHubLink.updateMany({ where: { taskId: manual.id }, data: { origin: "MANUAL" } });

  await deliver("pull_request", pullPayload(conn, { action: "ready_for_review", title: all }));
  assert.equal((await linksOf({ taskId: kept.id }))[0].state, "OPEN");
  await deliver("pull_request", pullPayload(conn, { action: "edited", title: `${keyOf(t, kept)} Search` }));
  assert.equal(await prisma.gitHubLink.count({ where: { taskId: dropped.id } }), 0);
  assert.equal((await linksOf({ taskId: manual.id }))[0].origin, "MANUAL");
  assert.equal((await prisma.taskEvent.findMany({ where: { taskId: dropped.id, field: "link_removed" } })).length, 1);

  const mergedAt = new Date().toISOString();
  await deliver("pull_request", pullPayload(conn, { action: "closed", title: `${keyOf(t, kept)} Search`, state: "closed", merged: true, merged_at: mergedAt, closed_at: mergedAt, merge_commit_sha: "c".repeat(40) }));
  const merged = (await linksOf({ taskId: kept.id }))[0];
  assert.equal(merged.state, "MERGED");
  assert.equal(merged.mergeSha, "c".repeat(40));
  assert.equal(merged.mergedAt.toISOString(), mergedAt);
  // The manual link follows the item's state too.
  assert.equal((await linksOf({ taskId: manual.id }))[0].state, "MERGED");
  const stateLines = await prisma.taskEvent.findMany({ where: { taskId: kept.id, field: "link_state" }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(stateLines.map((line) => line.toValue.state), ["OPEN", "MERGED"]);
  const kinds = (await prisma.workEvent.findMany({ where: { workspaceId: t.ws.id, taskIds: { has: kept.id } }, orderBy: { id: "asc" } })).map((event) => event.kind);
  assert.deepEqual(kinds.filter((kind) => kind.startsWith("PR_")), ["PR_OPENED", "PR_READY", "PR_MERGED"]);

  // Closed without merging.
  await deliver("pull_request", pullPayload(conn, { action: "closed", number: 119, title: keyOf(t, dropped), state: "closed", merged: false, closed_at: mergedAt }));
  assert.equal((await linksOf({ taskId: dropped.id }))[0].state, "CLOSED");
  assert.ok(await prisma.workEvent.findFirst({ where: { kind: "PR_CLOSED", taskIds: { has: dropped.id } } }));
});

test("pushes link commits by their message and issues by title and body; aliases count; other workspaces' keys link nothing (FR-2, FR-51)", async () => {
  const t = await team();
  const conn = await connect(t);
  const task = await makeTask(t);
  const old = `O${letters()}`;
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { taskPrefixAliases: [old] } });
  const unconnected = await team("Gamma");
  const theirs = await makeTask(unconnected);

  const push = withRepo("push", conn);
  const sha = "d".repeat(40);
  push.commits = [
    { ...push.commits[0], id: sha, url: `https://github.com/${conn.repo}/commit/${sha}`, message: `${old}-${task.number} Wire the index\n\nDetails stay on GitHub.` },
    { ...push.commits[0], id: "e".repeat(40), message: `${keyOf(unconnected, theirs)} not ours` },
  ];
  await deliver("push", push);
  const commits = await linksOf({ taskId: task.id, kind: "COMMIT" });
  assert.equal(commits.length, 1);
  assert.equal(commits[0].sha, sha);
  assert.equal(commits[0].title, `${old}-${task.number} Wire the index`);
  assert.equal(commits[0].authorLogin, "ada-gh");
  assert.equal(commits[0].authorGitHubId, 99n);
  assert.equal(await prisma.gitHubLink.count({ where: { taskId: theirs.id } }), 0);
  // A later push without the key removes nothing.
  push.commits = [{ ...push.commits[0], id: "f".repeat(40), message: "Unrelated" }];
  await deliver("push", push);
  assert.equal((await linksOf({ taskId: task.id, kind: "COMMIT" })).length, 1);

  const issue = withRepo("issues.opened", conn);
  issue.issue.title = `Search is slow (${keyOf(t, task)})`;
  await deliver("issues", issue);
  issue.action = "closed";
  issue.issue.state = "closed";
  issue.issue.closed_at = new Date().toISOString();
  await deliver("issues", issue);
  const issues = await linksOf({ taskId: task.id, kind: "ISSUE" });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].number, 7);
  assert.equal(issues[0].state, "CLOSED");
  // Issues and pushes write no work events.
  assert.equal(await prisma.workEvent.count({ where: { workspaceId: t.ws.id } }), 0);
});

test("uninstalling, suspending and removing a repository stop new links and keep old ones as history (FR-49)", async () => {
  const t = await team();
  const conn = await connect(t);
  const task = await makeTask(t);
  await deliver("pull_request", pullPayload(conn, { title: keyOf(t, task) }));
  assert.equal((await linksOf({ taskId: task.id })).length, 1);

  // Repositories added and removed on GitHub.
  const added = fixture("installation_repositories.added");
  added.installation.id = conn.installationId;
  const newRepoId = uniqueId();
  added.repositories_added = [{ id: newRepoId, full_name: "Acme/Api-New", private: false }];
  sent.length = 0;
  await deliver("installation_repositories", added);
  assert.equal((await prisma.gitHubRepository.findUniqueOrThrow({ where: { repoId: BigInt(newRepoId) } })).fullName, "acme/api-new");
  assert.ok(published().some((notice) => notice.k === "github.changed" && notice.w === t.ws.id && !notice.i));
  await deliver("installation_repositories", { ...added, action: "removed", repositories_added: [], repositories_removed: [{ id: conn.repoId, full_name: conn.repo }] });
  const other = await makeTask(t);
  await deliver("pull_request", pullPayload(conn, { number: 200, title: keyOf(t, other) }));
  assert.equal(await prisma.gitHubLink.count({ where: { taskId: other.id } }), 0);
  await deliver("installation_repositories", { ...added, action: "added", repositories_added: [{ id: conn.repoId, full_name: conn.repo, private: true }], repositories_removed: [] });

  // Suspended: ignored until resumed.
  const installation = fixture("installation.deleted");
  installation.installation.id = conn.installationId;
  await deliver("installation", { ...installation, action: "suspend" });
  await deliver("pull_request", pullPayload(conn, { number: 201, title: keyOf(t, other) }));
  assert.equal(await prisma.gitHubLink.count({ where: { taskId: other.id } }), 0);
  assert.equal((await api(t.sam.id).github.status({ workspaceId: t.ws.id })).connections[0].suspended, true);
  await deliver("installation", { ...installation, action: "unsuspend" });
  await deliver("pull_request", pullPayload(conn, { number: 202, title: keyOf(t, other) }));
  assert.equal(await prisma.gitHubLink.count({ where: { taskId: other.id } }), 1);

  // Uninstalled: the connection goes; links stay with their last state.
  await deliver("installation", installation);
  assert.equal(await prisma.gitHubConnection.count({ where: { workspaceId: t.ws.id } }), 0);
  assert.equal(await prisma.gitHubInstallation.count({ where: { installationId: BigInt(conn.installationId) } }), 0);
  assert.equal((await linksOf({ taskId: task.id }))[0].state, "OPEN");
  assert.equal((await deliver("pull_request", pullPayload(conn, { number: 203, title: keyOf(t, task) }))).status, 200);
  assert.equal((await linksOf({ taskId: task.id })).length, 1);
});

test("authors match the member who signed in with that GitHub account, in this workspace only (FR-54)", async () => {
  const t = await team();
  const conn = await connect(t);
  const task = await makeTask(t);
  const githubUserId = uniqueId();
  await deliver("pull_request", pullPayload(conn, { title: keyOf(t, task), user: { login: "ada-gh", id: githubUserId } }));
  let [view] = await api(t.sam.id).github.linksForTask({ workspaceId: t.ws.id, taskId: task.id });
  assert.deepEqual(view.author, { login: "ada-gh", member: null });
  await prisma.oAuthAccount.create({ data: { userId: t.ada.id, provider: "GITHUB", providerUserId: String(githubUserId), email: `${suffix()}@example.test` } });
  [view] = await api(t.sam.id).github.linksForTask({ workspaceId: t.ws.id, taskId: task.id });
  assert.equal(view.author.login, "ada-gh");
  assert.deepEqual(view.author.member, { id: t.ada.id, label: "Ada Lovelace", avatarKey: null, member: true });
  // An outsider's GitHub identity never shows as a member here.
  await prisma.oAuthAccount.deleteMany({ where: { userId: t.ada.id } });
  await prisma.oAuthAccount.create({ data: { userId: t.outsider.id, provider: "GITHUB", providerUserId: String(githubUserId), email: `${suffix()}@example.test` } });
  [view] = await api(t.sam.id).github.linksForTask({ workspaceId: t.ws.id, taskId: task.id });
  assert.equal(view.author.member, null);
});

test("manual links: read through the App, no duplicates, 50 at most, removed by members, refreshed, and saved when GitHub is down (FR-53)", async () => {
  const t = await team();
  const conn = await connect(t);
  const task = await makeTask(t);
  const repo = conn.repo.toLowerCase();
  const pull = { number: 5, title: "Ship the index", state: "open", draft: false, merged: false, mergedAt: null, closedAt: null, mergeCommitSha: null, headRef: "ship", requestedReviewers: 0, author: { login: "sam-gh", id: 7 }, url: `https://github.com/${conn.repo}/pull/5` };
  fake.addPull(repo, pull);
  const link = await api(t.sam.id).github.addLink({ workspaceId: t.ws.id, taskId: task.id, url: `https://github.com/${conn.repo}/pull/5` });
  assert.equal(link.title, "Ship the index");
  assert.equal(link.state, "OPEN");
  assert.equal(link.origin, "MANUAL");
  assert.deepEqual(link.viewer, { canRemove: true, canRefresh: true });
  const added = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, field: "link_added" } });
  assert.equal(added.actorId, t.sam.id);
  assert.ok(published().some((notice) => notice.k === "github.changed" && notice.i === task.id && notice.by === t.sam.id));
  await expectCode(api(t.ada.id).github.addLink({ workspaceId: t.ws.id, taskId: task.id, url: `https://github.com/${conn.repo.toUpperCase()}/pull/5` }), "CONFLICT", /already here/);
  await expectCode(api(t.outsider.id).github.addLink({ workspaceId: t.ws.id, taskId: task.id, url: `https://github.com/${conn.repo}/pull/6` }), "NOT_FOUND");
  await expectCode(api(t.sam.id).github.addLink({ workspaceId: t.ws.id, taskId: task.id, url: "https://gitlab.com/acme/web/pull/6" }), "BAD_REQUEST");

  // GitHub down: the link saves with what the URL says.
  fake.down = true;
  const offline = await api(t.sam.id).github.addLink({ workspaceId: t.ws.id, taskId: task.id, url: `https://github.com/${conn.repo}/issues/9` });
  assert.equal(offline.state, "UNKNOWN");
  await expectCode(api(t.sam.id).github.refreshLink({ workspaceId: t.ws.id, linkId: offline.id }), "SERVICE_UNAVAILABLE");
  fake.down = false;

  // Refresh reads the new state and writes a history line.
  const now = new Date().toISOString();
  fake.addPull(repo, { ...pull, state: "closed", merged: true, mergedAt: now, closedAt: now, mergeCommitSha: "9".repeat(40) });
  assert.equal((await api(t.ada.id).github.refreshLink({ workspaceId: t.ws.id, linkId: link.id })).state, "MERGED");
  assert.ok(await prisma.taskEvent.findFirst({ where: { taskId: task.id, field: "link_state" } }));

  // Removing: manual yes, webhook no.
  await api(t.ada.id).github.removeLink({ workspaceId: t.ws.id, linkId: offline.id });
  assert.equal(await prisma.gitHubLink.count({ where: { id: offline.id } }), 0);
  assert.ok(await prisma.taskEvent.findFirst({ where: { taskId: task.id, field: "link_removed" } }));
  await deliver("pull_request", pullPayload(conn, { number: 77, title: keyOf(t, task) }));
  const webhookLink = (await linksOf({ taskId: task.id, origin: "WEBHOOK" }))[0];
  await expectCode(api(t.ada.id).github.removeLink({ workspaceId: t.ws.id, linkId: webhookLink.id }), "BAD_REQUEST", /Remove the key/);
  await expectCode(api(t.outsider.id).github.removeLink({ workspaceId: t.ws.id, linkId: link.id }), "NOT_FOUND");

  // On a decision, and the 50-link cap.
  const served = await decision(t);
  assert.equal((await api(t.sam.id).github.addLink({ workspaceId: t.ws.id, decisionId: served.id, url: `https://github.com/${conn.repo}/pull/5` })).state, "MERGED");
  await prisma.gitHubLink.createMany({ data: Array.from({ length: 49 }, (_, index) => ({ workspaceId: t.ws.id, decisionId: served.id, kind: "ISSUE", origin: "MANUAL", repoFullName: "acme/bulk", number: index + 1, url: `https://github.com/acme/bulk/issues/${index + 1}` })) });
  await expectCode(api(t.sam.id).github.addLink({ workspaceId: t.ws.id, decisionId: served.id, url: "https://github.com/acme/bulk/issues/999" }), "BAD_REQUEST", /up to 50/);
});

test("managers change the comment setting and disconnect; links stay (FR-49, FR-59)", async () => {
  const t = await team();
  const conn = await connect(t);
  const task = await makeTask(t);
  await deliver("pull_request", pullPayload(conn, { title: keyOf(t, task) }));
  await expectCode(api(t.sam.id).github.setOptions({ workspaceId: t.ws.id, connectionId: conn.connection.id, whyComments: true }), "FORBIDDEN");
  await api(t.owner.id).github.setOptions({ workspaceId: t.ws.id, connectionId: conn.connection.id, whyComments: true });
  assert.equal((await prisma.gitHubConnection.findUniqueOrThrow({ where: { id: conn.connection.id } })).whyComments, true);
  await expectCode(api(t.sam.id).github.disconnect({ workspaceId: t.ws.id, connectionId: conn.connection.id }), "FORBIDDEN");
  sent.length = 0;
  await api(t.owner.id).github.disconnect({ workspaceId: t.ws.id, connectionId: conn.connection.id });
  assert.equal(await prisma.gitHubConnection.count({ where: { workspaceId: t.ws.id } }), 0);
  const activity = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, kind: "GITHUB_DISCONNECTED" } });
  assert.equal(activity.summary.account, "acme");
  assert.ok(published().some((notice) => notice.k === "github.changed" && notice.w === t.ws.id));
  assert.equal((await linksOf({ taskId: task.id })).length, 1);
  // Events for the installation no longer reach the workspace.
  const other = await makeTask(t);
  await deliver("pull_request", pullPayload(conn, { number: 300, title: keyOf(t, other) }));
  assert.equal(await prisma.gitHubLink.count({ where: { taskId: other.id } }), 0);
  await expectCode(api(t.owner.id).github.disconnect({ workspaceId: t.ws.id, connectionId: conn.connection.id }), "NOT_FOUND");
});

test("no body text from GitHub reaches any table (NFR-3)", async () => {
  const t = await team();
  const conn = await connect(t);
  const task = await makeTask(t);
  const sentinel = `SENTINEL${suffix()}`;
  await deliver("pull_request", pullPayload(conn, { title: keyOf(t, task), body: `Fixes ${keyOf(t, task)}. ${sentinel}` }));
  const push = withRepo("push", conn);
  push.commits = [{ ...push.commits[0], id: "1".repeat(40), message: `${keyOf(t, task)} Subject\n\n${sentinel}` }];
  await deliver("push", push);
  const issue = withRepo("issues.opened", conn);
  issue.issue.body = `${keyOf(t, task)} ${sentinel}`;
  await deliver("issues", issue);
  assert.equal(await prisma.gitHubLink.count({ where: { taskId: task.id } }), 3);
  for (const table of ["GitHubLink", "TaskEvent", "WorkEvent", "ActivityEvent", "GitHubDelivery", "GitHubRepository", "GitHubInstallation"]) {
    const rows = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${table}" t WHERE row_to_json(t)::text LIKE $1`, `%${sentinel}%`);
    assert.equal(rows[0].n, 0, `${table} holds body text`);
  }
});

test("webhook timing: 100 deliveries, p95 under one second (TDD, Performance)", async () => {
  const t = await team();
  const conn = await connect(t);
  const tasks = [];
  for (let index = 0; index < 5; index += 1) tasks.push(await makeTask(t));
  const title = tasks.map((task) => keyOf(t, task)).join(" ");
  const durations = [];
  for (let index = 0; index < 100; index += 1) {
    const payload = pullPayload(conn, { action: index < 10 ? "opened" : "edited", number: 400 + (index % 10), title, body: `Run ${index}` });
    const started = performance.now();
    const result = await deliver("pull_request", payload);
    durations.push(performance.now() - started);
    assert.equal(result.status, 200);
  }
  durations.sort((a, b) => a - b);
  const p95 = durations[Math.ceil(durations.length * 0.95) - 1];
  assert.ok(p95 < 1000, `p95 ${p95.toFixed(0)} ms`);
  assert.equal(await prisma.gitHubLink.count({ where: { workspaceId: t.ws.id } }), 50);
});
