import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import { strFromU8, unzipSync } from "fflate";
import createJiti from "jiti";

// Work: ADR export (H5 TDD, test plan; FRD FR-71 to FR-75, NFR-14) against
// a real database: download one (members only, names on and off), the zip
// (files, README index, filters, relative links, deleted and foreign
// decisions left out, private sources generic), "decision 7" lookups, and
// publishing with the fake GitHub client (one commit under the folder, names
// off by default, the connection updated and announced, branch and pull
// request reuse, the permission message, managers only, once a minute and
// one at a time, and GitHub not set up).
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
// CI has no GitHub App: every GitHub App variable stays unset (NFR-12).
for (const name of ["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "GITHUB_APP_PRIVATE_KEY", "GITHUB_WEBHOOK_SECRET"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { nextTaskNumber } = jiti("../work/numbering.ts");
const { setWorkSchedulerForTests } = jiti("../work/events.ts");
const { setGitHubClientForTests } = jiti("../github/client.ts");
const { FakeGitHubClient } = jiti("../github/fake-client.ts");
const { adrService } = jiti("../services/adr.service.ts");
const downloadRoute = jiti("../../app/api/decisions/[decisionId]/adr/route.ts");
const zipRoute = jiti("../../app/api/workspaces/[workspaceId]/adr/route.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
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
beforeEach(() => { sent.length = 0; setGitHubClientForTests(null); });

const ORIGIN = "https://commons.example";
const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
let nextGitHubId = BigInt(Date.now()) * 1000n;
const githubId = () => (nextGitHubId += 1n);

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `adr-${suffix()}`, headers: new Headers({ host: "commons.example", "x-forwarded-proto": "https" }),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `adr_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `adr-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Storage", body: "Where do we keep data?" } });
  return { ws, owner, ada, outsider, discussion };
}

// A decision created through the service (so it has its number), finalized
// by the owner unless it should stay a proposal.
async function decision(t, { question, finalize = true, ...overrides }) {
  const created = await api(t.ada.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question, outcome: "Use PostgreSQL", rationale: "One database to run", ...overrides,
  });
  if (finalize) await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version });
  return prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
}

async function supersede(t, previous, replacement) {
  await prisma.decision.update({ where: { id: previous.id }, data: { status: "SUPERSEDED", supersededAt: new Date("2027-02-01T00:00:00Z") } });
  await prisma.decisionSupersession.create({ data: { workspaceId: t.ws.id, previousDecisionId: previous.id, replacementDecisionId: replacement.id, reason: "We outgrew it.", authorizedById: t.owner.id, authorizedByLabel: "Olu Owner" } });
}

async function zipFiles(userId, workspaceId, filter) {
  const { stream } = await adrService.zip(userId, { workspaceId, filter: { types: [], statuses: ["DECIDED", "SUPERSEDED"], names: true, ...filter }, origin: ORIGIN });
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, content]) => [name, strFromU8(content)]));
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

async function connectRepo(t, { canWriteContents = true, fullName = `acme/app-${suffix().slice(0, 6)}` } = {}) {
  const installation = await prisma.gitHubInstallation.create({ data: { installationId: githubId(), accountLogin: "acme", accountType: "Organization" } });
  const repo = await prisma.gitHubRepository.create({ data: { installationRef: installation.id, repoId: githubId(), fullName, isPrivate: true, defaultBranch: "main", canWriteContents } });
  const connection = await prisma.gitHubConnection.create({ data: { workspaceId: t.ws.id, installationRef: installation.id, connectedById: t.owner.id, connectedByLabel: "Olu Owner" } });
  return { installation, repo, connection };
}

after(async () => {
  setLiveDriverForTests(undefined);
  setWorkSchedulerForTests(null);
  setGitHubClientForTests(null);
  const workspaces = await prisma.workspace.findMany({ where: { ownerId: { in: createdUserIds } }, select: { id: true } });
  const installationRefs = (await prisma.gitHubConnection.findMany({ where: { workspaceId: { in: workspaces.map((ws) => ws.id) } }, select: { installationRef: true } })).map((row) => row.installationRef);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  await prisma.gitHubInstallation.deleteMany({ where: { id: { in: installationRefs } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("Download as ADR: NNNN-slug.md for members, names on or off, nothing for outsiders (FR-72, FR-74)", async () => {
  const t = await team();
  const first = await decision(t, { question: "Which database do we run on?" });
  await prisma.decision.update({ where: { id: first.id }, data: { ownerId: t.ada.id } });
  await prisma.decisionDissent.create({ data: { workspaceId: t.ws.id, decisionId: first.id, authorId: t.owner.id, authorLabel: "Olu Owner", body: "MySQL is what we know." } });
  const task = await prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    return tx.task.create({ data: { workspaceId: t.ws.id, number, title: "Provision Neon", position: "a0", status: "DONE", decisionId: first.id, createdById: t.ada.id, createdByLabel: "Ada Lovelace" } });
  });
  await prisma.gitHubLink.create({ data: { workspaceId: t.ws.id, taskId: task.id, kind: "PULL_REQUEST", origin: "MANUAL", repoFullName: "acme/app", number: 118, url: "https://github.com/acme/app/pull/118", title: "Switch to Neon", state: "MERGED" } });
  const prefix = (await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id }, select: { taskPrefix: true } })).taskPrefix;

  const withNames = await api(t.ada.id).adr.preview({ workspaceId: t.ws.id, decisionId: first.id });
  assert.equal(withNames.fileName, `${String(first.number).padStart(4, "0")}-which-database-do-we-run-on.md`);
  assert.match(withNames.markdown, new RegExp(`^---\\nnumber: ${first.number}\\ntitle: "Which database do we run on\\?"\\nstatus: "Accepted"`));
  assert.match(withNames.markdown, /deciders:\n {2}- "Ada Lovelace"/);
  assert.match(withNames.markdown, /> \(Olu Owner\)/);
  assert.ok(withNames.markdown.includes(`- ${prefix}-${task.number} Provision Neon (Done)`));
  assert.ok(withNames.markdown.includes("- [acme/app#118](https://github.com/acme/app/pull/118) Switch to Neon (Merged)"));
  assert.ok(withNames.markdown.includes(`commons: "https://commons.example/workspace/${t.ws.id}/decisions/${first.id}"`));
  assert.ok(withNames.markdown.includes(`- Source: [Storage](https://commons.example/workspace/${t.ws.id}/discussions/${t.discussion.id})`));

  const withoutNames = await adrService.fileByDecision(t.ada.id, { decisionId: first.id, names: false, origin: ORIGIN });
  assert.equal(withoutNames.fileName, withNames.fileName);
  assert.doesNotMatch(withoutNames.markdown, /Ada Lovelace|Olu Owner/);
  assert.match(withoutNames.markdown, /> MySQL is what we know\./);

  await expectCode(api(t.outsider.id).adr.preview({ workspaceId: t.ws.id, decisionId: first.id }), "NOT_FOUND");
  await expectCode(adrService.fileByDecision(t.outsider.id, { decisionId: first.id, names: true, origin: ORIGIN }), "NOT_FOUND");
  await prisma.decision.update({ where: { id: first.id }, data: { deletedAt: new Date() } });
  await expectCode(api(t.ada.id).adr.preview({ workspaceId: t.ws.id, decisionId: first.id }), "NOT_FOUND");
});

test("the download and zip routes send signed-out readers to sign in and refuse bad addresses", async () => {
  const t = await team();
  const one = await decision(t, { question: "Route check?" });
  const signedOut = await downloadRoute.GET(new Request(`${ORIGIN}/api/decisions/${one.id}/adr`), { params: Promise.resolve({ decisionId: one.id }) });
  assert.equal(signedOut.status, 303);
  assert.match(signedOut.headers.get("location"), /\/login\?next=/);
  const bad = await downloadRoute.GET(new Request(`${ORIGIN}/api/decisions/nope/adr`), { params: Promise.resolve({ decisionId: "nope" }) });
  assert.equal(bad.status, 404);
  const zipSignedOut = await zipRoute.GET(new Request(`${ORIGIN}/api/workspaces/${t.ws.id}/adr?names=1`), { params: Promise.resolve({ workspaceId: t.ws.id }) });
  assert.equal(zipSignedOut.status, 303);
  const zipBad = await zipRoute.GET(new Request(`${ORIGIN}/api/workspaces/${t.ws.id}/adr?names=yes`), { params: Promise.resolve({ workspaceId: t.ws.id }) });
  assert.equal(zipBad.status, 400);
});

test("the zip holds one file per matching decision and a README, links decisions exported together, and leaves the rest out (FR-73, FR-74, NFR-14)", async () => {
  const t = await team();
  const other = await team("Beta");
  const sqlite = await decision(t, { question: "Use SQLite for now" });
  const postgres = await decision(t, { question: "Move to PostgreSQL" });
  await supersede(t, sqlite, postgres);
  const rfc = await decision(t, { question: "One event bus", type: "RFC", rationale: undefined, templateFields: { summary: "Use NATS." } });
  const proposal = await decision(t, { question: "Adopt GraphQL?", finalize: false });
  const gone = await decision(t, { question: "Deleted one" });
  await prisma.decision.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
  await prisma.decisionLink.create({ data: { workspaceId: t.ws.id, fromId: rfc.id, toId: postgres.id, type: "DEPENDS_ON", createdByLabel: "Ada Lovelace" } });
  await prisma.decisionLink.create({ data: { workspaceId: t.ws.id, fromId: postgres.id, toId: proposal.id, type: "RELATES_TO", createdByLabel: "Ada Lovelace" } });
  // From a private page: the zip names it only as "A private page" (NFR-14).
  const page = await prisma.page.create({ data: { workspaceId: t.ws.id, position: "a0", title: "Secret roadmap", access: "PRIVATE", createdById: t.ada.id, createdByLabel: "Ada Lovelace" } });
  await prisma.decision.update({ where: { id: rfc.id }, data: { sourcePageId: page.id, sourceWorkspaceId: null, sourceDiscussionId: null, sourceDiscussionTitle: "Secret roadmap" } });
  await decision(other, { question: "Beta's own decision" });

  const pad = (row) => String(row.number).padStart(4, "0");
  const file = (row, slug) => `adr/${pad(row)}-${slug}.md`;
  const files = await zipFiles(t.ada.id, t.ws.id, {});
  assert.deepEqual(Object.keys(files).sort(), [file(sqlite, "use-sqlite-for-now"), file(postgres, "move-to-postgresql"), file(rfc, "one-event-bus"), "adr/README.md"].sort());
  assert.match(files[file(sqlite, "use-sqlite-for-now")], new RegExp(`status: "Superseded by ${pad(postgres)}"`));
  assert.ok(files[file(sqlite, "use-sqlite-for-now")].includes(`- Superseded by: [${pad(postgres)}. Move to PostgreSQL](./${pad(postgres)}-move-to-postgresql.md)`));
  assert.ok(files[file(postgres, "move-to-postgresql")].includes(`- Supersedes: [${pad(sqlite)}. Use SQLite for now](./${pad(sqlite)}-use-sqlite-for-now.md)`));
  assert.ok(files[file(rfc, "one-event-bus")].includes(`- Depends on: [${pad(postgres)}. Move to PostgreSQL](./${pad(postgres)}-move-to-postgresql.md)`));
  // The proposal is not in this export, so its link goes to Commons.
  assert.ok(files[file(postgres, "move-to-postgresql")].includes(`- Relates to: [${pad(proposal)}. Adopt GraphQL?](${ORIGIN}/workspace/${t.ws.id}/decisions/${proposal.id})`));
  assert.ok(files[file(rfc, "one-event-bus")].includes("- Source: A private page"));
  assert.doesNotMatch(Object.values(files).join("\n"), /Secret roadmap|Beta's own decision|Deleted one/);
  const readme = files["adr/README.md"];
  assert.ok(readme.includes(`| [${pad(sqlite)}](./${pad(sqlite)}-use-sqlite-for-now.md) | Use SQLite for now | Superseded by ${pad(postgres)} |`));
  assert.ok(readme.indexOf(pad(sqlite)) < readme.indexOf(pad(rfc)));

  const onlyRfc = await zipFiles(t.ada.id, t.ws.id, { types: ["RFC"], statuses: ["DECIDED"] });
  assert.deepEqual(Object.keys(onlyRfc).sort(), [file(rfc, "one-event-bus"), "adr/README.md"].sort());
  const proposals = await zipFiles(t.ada.id, t.ws.id, { statuses: ["PROPOSED"], names: false });
  assert.deepEqual(Object.keys(proposals).sort(), [file(proposal, "adopt-graphql"), "adr/README.md"].sort());
  assert.doesNotMatch(proposals[file(proposal, "adopt-graphql")], /Ada Lovelace|Olu Owner/);

  await expectCode(adrService.zip(t.outsider.id, { workspaceId: t.ws.id, filter: { types: [], statuses: ["DECIDED"], names: true }, origin: ORIGIN }), "NOT_FOUND");
});

test("decision numbers open their decision for members only (FR-71)", async () => {
  const t = await team();
  const one = await decision(t, { question: "Numbered?" });
  assert.deepEqual(await api(t.ada.id).adr.byNumber({ workspaceId: t.ws.id, number: one.number }), { decisionId: one.id });
  await expectCode(api(t.outsider.id).adr.byNumber({ workspaceId: t.ws.id, number: one.number }), "NOT_FOUND");
  await expectCode(api(t.ada.id).adr.byNumber({ workspaceId: t.ws.id, number: one.number + 50 }), "NOT_FOUND", /not found/);
  const record = await api(t.ada.id).decision.getById({ workspaceId: t.ws.id, decisionId: one.id });
  assert.equal(record.number, one.number);
});

test("publishing writes one commit under the folder, names off, and updates and announces the connection (FR-75)", async () => {
  const t = await team();
  const github = new FakeGitHubClient();
  setGitHubClientForTests(github);
  const { repo, connection } = await connectRepo(t);
  const { repo: readOnly } = await connectRepo(t, { canWriteContents: false, fullName: "acme/docs" });
  const first = await decision(t, { question: "Which database do we run on?" });
  await prisma.decision.update({ where: { id: first.id }, data: { ownerId: t.ada.id } });
  await decision(t, { question: "Still a proposal", finalize: false });

  const targets = await api(t.owner.id).adr.publishTargets({ workspaceId: t.ws.id });
  assert.deepEqual(targets.map((target) => [target.fullName, target.canWrite]).sort(), [[repo.fullName, true], ["acme/docs", false]].sort());
  assert.match(targets.find((target) => !target.canWrite).missing, /needs Contents and Pull requests write access to acme\/docs\. Change it in Manage on GitHub\./);
  await expectCode(api(t.ada.id).adr.publishTargets({ workspaceId: t.ws.id }), "FORBIDDEN");
  await expectCode(api(t.ada.id).adr.publish({ workspaceId: t.ws.id, repoId: repo.repoId.toString() }), "FORBIDDEN");
  await expectCode(api(t.owner.id).adr.publish({ workspaceId: t.ws.id, repoId: readOnly.repoId.toString() }), "FORBIDDEN", /write access to acme\/docs/);
  await expectCode(api(t.owner.id).adr.publish({ workspaceId: t.ws.id, repoId: "123" }), "NOT_FOUND");
  await expectCode(api(t.owner.id).adr.publish({ workspaceId: t.ws.id, repoId: repo.repoId.toString(), path: "../etc" }), "BAD_REQUEST");
  assert.equal(github.published.length, 0);

  const result = await withLiveChanges(() => api(t.owner.id).adr.publish({ workspaceId: t.ws.id, repoId: repo.repoId.toString(), path: "architecture/decisions" }));
  assert.equal(result.createdPull, true);
  assert.equal(result.files, 2);
  assert.equal(github.published.length, 1);
  const call = github.published[0];
  assert.equal(call.repo, repo.fullName.toLowerCase());
  assert.equal(call.installationId, Number((await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: repo.installationRef } })).installationId));
  assert.equal(call.input.branch, "commons/adrs");
  assert.equal(call.input.base, "main");
  assert.equal(call.input.path, "architecture/decisions");
  assert.equal(call.input.title, "Update architecture decision records from Commons");
  assert.deepEqual(call.input.files.map((entry) => entry.name).sort(), [`${String(first.number).padStart(4, "0")}-which-database-do-we-run-on.md`, "README.md"].sort());
  assert.ok(call.input.files.every((entry) => !entry.name.includes("/")), "file names stay inside the folder");
  assert.doesNotMatch(call.input.files.map((entry) => entry.content).join("\n"), /Ada Lovelace|deciders:/);

  const saved = await prisma.gitHubConnection.findUniqueOrThrow({ where: { id: connection.id } });
  assert.equal(saved.adrRepoId, repo.repoId);
  assert.equal(saved.adrPath, "architecture/decisions");
  assert.equal(saved.adrPullUrl, result.pullUrl);
  assert.ok(saved.adrPublishedAt);
  assert.ok(published().some((notice) => notice.k === "github.changed" && notice.channel === `ws:${t.ws.id}`));
  const status = await api(t.ada.id).adr.publishStatus({ workspaceId: t.ws.id });
  assert.deepEqual({ ...status, publishedAt: Boolean(status.publishedAt) }, { connected: true, repoId: repo.repoId.toString(), path: "architecture/decisions", pullUrl: result.pullUrl, publishedAt: true });

  // At most once a minute per workspace.
  await expectCode(api(t.owner.id).adr.publish({ workspaceId: t.ws.id, repoId: repo.repoId.toString() }), "TOO_MANY_REQUESTS");
  assert.equal(github.published.length, 1);

  // A minute later: the same branch and the open pull request are reused.
  await prisma.gitHubConnection.update({ where: { id: connection.id }, data: { adrPublishedAt: new Date(Date.now() - 61_000) } });
  const again = await api(t.owner.id).adr.publish({ workspaceId: t.ws.id, repoId: repo.repoId.toString(), names: true });
  assert.equal(again.createdPull, false);
  assert.equal(again.pullUrl, result.pullUrl);
  assert.equal(github.published[1].input.path, "docs/adr");
  assert.match(github.published[1].input.files.map((entry) => entry.content).join("\n"), /deciders:\n {2}- "Ada Lovelace"/);
});

test("publishing runs one at a time per workspace, and says so without the GitHub App (FR-75, NFR-12)", async () => {
  const t = await team();
  const { repo } = await connectRepo(t);
  await decision(t, { question: "Only once?" });

  await expectCode(api(t.owner.id).adr.publish({ workspaceId: t.ws.id, repoId: repo.repoId.toString() }), "SERVICE_UNAVAILABLE", /isn't set up/);
  const status = await api(t.owner.id).adr.publishStatus({ workspaceId: t.ws.id });
  assert.equal(status.pullUrl, null);

  const github = new FakeGitHubClient();
  setGitHubClientForTests(github);
  const runs = await Promise.allSettled([0, 1, 2].map(() => api(t.owner.id).adr.publish({ workspaceId: t.ws.id, repoId: repo.repoId.toString() })));
  assert.equal(runs.filter((run) => run.status === "fulfilled").length, 1);
  for (const run of runs.filter((entry) => entry.status === "rejected")) assert.ok(["CONFLICT", "TOO_MANY_REQUESTS"].includes(run.reason.code), run.reason.message);
  assert.equal(github.published.length, 1);
});
