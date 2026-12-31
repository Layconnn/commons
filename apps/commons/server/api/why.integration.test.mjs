import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Work, row 8 (H5 TDD, test plan; FRD FR-56 to FR-59, NFR-7) against a real
// database: the Why chain of a task (decision data, delivery, sources with
// private ones generic), the lookup by pull request URL, issue URL, commit
// URL, SHA prefix and merge SHA, never returning another workspace's links,
// a commit resolved through pullsForCommit (the fake GitHub) and cached, and
// the pull request comment: created once, edited at most once a minute,
// turned into the unlinked text, never for tasks without a decision and
// never when comments are off.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
process.env.NEXT_PUBLIC_APP_URL = "https://commons.test";
for (const name of ["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "GITHUB_APP_PRIVATE_KEY", "GITHUB_WEBHOOK_SECRET"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { nextTaskNumber } = jiti("../work/numbering.ts");
const { processWorkEvents, recordWorkEvent, setWorkSchedulerForTests } = jiti("../work/events.ts");
const { whyCommentHandler, refreshWhyComment } = jiti("../work/handlers/why-comments.ts");
const { setGitHubClientForTests } = jiti("../github/client.ts");
const { FakeGitHubClient } = jiti("../github/fake-client.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (name, payload, options) => ({ id: options.jobId });

setLiveDriverForTests({ name: "local", publish: async () => undefined, revokeUser: async () => undefined, publishDoc: async () => undefined });
setWorkSchedulerForTests(() => undefined);

let fake = new FakeGitHubClient();
beforeEach(() => {
  fake = new FakeGitHubClient();
  setGitHubClientForTests(fake);
});

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const installationRefs = [];
const MINUTE = 60_000;

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `why-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `why_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(prefix = "WHY") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `why-${suffix().slice(0, 20)}` });
  for (const who of [ada, sam]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: who.id, role: "MEMBER" });
  await prisma.workspace.update({ where: { id: ws.id }, data: { taskPrefix: prefix } });
  return { ws, owner, ada, sam, outsider };
}

async function decision(t, extra = {}) {
  return prisma.decision.create({
    data: {
      workspaceId: t.ws.id, question: "Use Postgres for search", sourceDiscussionTitle: "Search options", createdById: t.owner.id, createdByLabel: "Olu Owner",
      idempotencyKey: `why-${suffix()}`, status: "DECIDED", outcome: "Postgres full-text search.", rationale: `One **database** is cheaper. ${"Long reasons. ".repeat(40)}`,
      decidedAt: new Date(), ownerId: t.ada.id, ...extra,
    },
  });
}

async function task(t, extra = {}) {
  return prisma.$transaction(async (tx) => {
    const { number } = await nextTaskNumber(tx, t.ws.id);
    return tx.task.create({
      data: { workspaceId: t.ws.id, number, title: `Task ${number}`, position: String(1000 + number), createdById: t.ada.id, createdByLabel: "Ada Lovelace", assigneeId: t.sam.id, ...extra },
    });
  });
}

const repoName = () => `acme-${suffix().slice(0, 10)}/app`;

async function link(t, data) {
  return prisma.gitHubLink.create({
    data: { workspaceId: t.ws.id, kind: "PULL_REQUEST", origin: "WEBHOOK", state: "OPEN", url: `https://github.com/${data.repoFullName}/pull/${data.number ?? 1}`, ...data },
  });
}

// An installation covering the repository, connected to the workspace.
async function connect(t, repoFullName, whyComments = true) {
  const installation = await prisma.gitHubInstallation.create({ data: { installationId: BigInt(randomInt(1, 2 ** 31)), accountLogin: repoFullName.split("/")[0], accountType: "Organization" } });
  installationRefs.push(installation.id);
  await prisma.gitHubRepository.create({ data: { installationRef: installation.id, repoId: BigInt(randomInt(1, 2 ** 47)), fullName: repoFullName, isPrivate: false } });
  await prisma.gitHubConnection.create({ data: { workspaceId: t.ws.id, installationRef: installation.id, connectedById: t.owner.id, connectedByLabel: "Olu Owner", whyComments } });
  return Number(installation.installationId);
}

async function linksChanged(t, repoFullName, prNumber, extra = {}) {
  await prisma.$transaction((tx) => recordWorkEvent(tx, { workspaceId: t.ws.id, kind: "LINKS_CHANGED", payload: { repo: repoFullName, prNumber, ...extra } }));
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const sha40 = () => [...Array(40)].map(() => "0123456789abcdef"[randomInt(16)]).join("");
const calls = (method) => fake.calls.filter((call) => call.method === method);

after(async () => {
  setLiveDriverForTests(undefined);
  setWorkSchedulerForTests(null);
  setGitHubClientForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  await prisma.gitHubInstallation.deleteMany({ where: { id: { in: installationRefs } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("the Why chain: decision data, delivery and sources, generic for a private conversation; a task without one; outsiders see nothing (FR-56, NFR-7)", async () => {
  const t = await team();
  const channel = await prisma.conversation.create({ data: { workspaceId: t.ws.id, kind: "PRIVATE_CHANNEL", name: `secret-${suffix().slice(0, 8)}`, createdById: t.ada.id, createdByLabel: "Ada", memberCount: 1 } });
  await prisma.conversationMember.create({ data: { conversationId: channel.id, workspaceId: t.ws.id, userId: t.ada.id } });
  const d = await decision(t, { sourceConversationId: channel.id, sourceDiscussionTitle: `#${channel.name}` });
  const served = await task(t, { decisionId: d.id, status: "DONE", sourceKind: "FOLLOW_UP", sourceQuote: "Add the search index" });
  await task(t, { decisionId: d.id, status: "TODO" });

  const forAda = await api(t.ada.id).why.forTask({ workspaceId: t.ws.id, taskId: served.id });
  assert.equal(forAda.task.key, `WHY-${served.number}`);
  assert.equal(forAda.task.assignee.label, "Sam Okoro");
  assert.equal(forAda.decision.question, "Use Postgres for search");
  assert.equal(forAda.decision.number, d.number);
  assert.equal(forAda.decision.outcome, "Postgres full-text search.");
  assert.equal(forAda.decision.owner.label, "Ada Lovelace");
  assert.ok(forAda.decision.excerpt.startsWith("One database is cheaper."), "the excerpt is plain text");
  assert.ok(forAda.decision.excerpt.length <= 280);
  assert.deepEqual([forAda.decision.delivery.total, forAda.decision.delivery.done, forAda.decision.delivery.delivered], [2, 1, false]);
  assert.deepEqual(forAda.decisionSource, { kind: "message", title: `#${channel.name}`, href: `/workspace/${t.ws.id}/c/${channel.id}`, readable: true });
  assert.deepEqual(forAda.taskSource, { kind: "FOLLOW_UP", quote: "Add the search index", decisionId: d.id });

  // Sam is not in the private channel: its name never reaches him.
  const forSam = await api(t.sam.id).why.forTask({ workspaceId: t.ws.id, taskId: served.id });
  assert.deepEqual(forSam.decisionSource, { kind: "message", title: "A private conversation", href: null, readable: false });
  assert.doesNotMatch(JSON.stringify(forSam), new RegExp(channel.name));

  // A proposal shows no outcome yet.
  const proposal = await decision(t, { status: "PROPOSED", decidedAt: null, rationale: null, outcome: "Maybe" });
  const proposed = await task(t, { decisionId: proposal.id });
  const chain = await api(t.ada.id).why.forTask({ workspaceId: t.ws.id, taskId: proposed.id });
  assert.equal(chain.decision.outcome, null);
  assert.equal(chain.decision.excerpt, null);
  assert.equal(chain.decision.status, "PROPOSED");

  const loose = await task(t);
  const none = await api(t.ada.id).why.forTask({ workspaceId: t.ws.id, taskId: loose.id });
  assert.equal(none.decision, null);
  assert.equal(none.decisionSource, null);

  await expectCode(api(t.outsider.id).why.forTask({ workspaceId: t.ws.id, taskId: served.id }), "NOT_FOUND");
  const other = await team("OTH");
  await expectCode(api(other.owner.id).why.forTask({ workspaceId: other.ws.id, taskId: served.id }), "NOT_FOUND");
});

test("lookup: pull request and issue URLs, commit URL, SHA prefix and merge SHA, only in the member's workspaces (FR-57, NFR-7)", async () => {
  const t = await team();
  const other = await team("OTH");
  const repo = repoName();
  const d = await decision(t);
  const served = await task(t, { decisionId: d.id, title: "Add search index" });
  const second = await task(t, { title: "Reindex nightly" });
  const merge = sha40();
  await link(t, { taskId: served.id, repoFullName: repo, number: 118, title: "Add the search index", mergeSha: merge, state: "MERGED" });
  await link(t, { taskId: second.id, repoFullName: repo, number: 118, title: "Add the search index", mergeSha: merge, state: "MERGED" });
  await link(t, { decisionId: d.id, repoFullName: repo, number: 120, kind: "ISSUE", url: `https://github.com/${repo}/issues/120` });
  const commit = sha40();
  await link(t, { taskId: served.id, kind: "COMMIT", repoFullName: repo, number: null, sha: commit, url: `https://github.com/${repo}/commit/${commit}` });
  // A manual link kept a short SHA as given.
  const short = sha40();
  await link(t, { taskId: second.id, kind: "COMMIT", origin: "MANUAL", repoFullName: repo, number: null, sha: short.slice(0, 7), url: `https://github.com/${repo}/commit/${short.slice(0, 7)}` });
  // The same pull request linked in a workspace Ada is not in.
  const theirs = await task(other, { title: "Their secret task" });
  await link(other, { taskId: theirs.id, repoFullName: repo, number: 118, title: "Add the search index" });

  const pull = await api(t.ada.id).why.lookup({ text: `https://github.com/${repo.toUpperCase()}/pull/118/files` });
  assert.deepEqual(pull.input, { kind: "PULL_REQUEST", repoFullName: repo, number: 118, sha: null });
  assert.equal(pull.matches.length, 2);
  assert.ok(pull.matches.every((match) => match.workspace.id === t.ws.id));
  assert.deepEqual(pull.matches.map((match) => match.chains[0].task.title).sort(), ["Add search index", "Reindex nightly"]);
  const withDecision = pull.matches.find((match) => match.chains[0].task.id === served.id);
  assert.equal(withDecision.chains[0].decision.id, d.id);
  assert.equal(withDecision.link.state, "MERGED");
  assert.doesNotMatch(JSON.stringify(pull), /Their secret task/);

  // The other workspace's owner sees only theirs.
  const theirView = await api(other.owner.id).why.lookup({ text: `https://github.com/${repo}/pull/118` });
  assert.deepEqual(theirView.matches.map((match) => match.chains[0].task.title), ["Their secret task"]);

  // An issue linked to a decision directly: the decision chain without a task.
  const issue = await api(t.ada.id).why.lookup({ text: `https://github.com/${repo}/issues/120` });
  assert.equal(issue.matches.length, 1);
  assert.equal(issue.matches[0].chains[0].task, null);
  assert.equal(issue.matches[0].chains[0].decision.id, d.id);

  const byCommitUrl = await api(t.ada.id).why.lookup({ text: `https://github.com/${repo}/commit/${commit}` });
  assert.deepEqual(byCommitUrl.matches.map((match) => match.link.kind), ["COMMIT"]);
  const byPrefix = await api(t.ada.id).why.lookup({ text: commit.slice(0, 7) });
  assert.equal(byPrefix.input.kind, "SHA");
  assert.deepEqual(byPrefix.matches.map((match) => match.link.sha), [commit]);
  const byMerge = await api(t.ada.id).why.lookup({ text: merge.slice(0, 10).toUpperCase() });
  assert.equal(byMerge.matches.length, 2, "the merge commit finds the pull request's links");
  const byFullForShort = await api(t.ada.id).why.lookup({ text: short, repo });
  assert.deepEqual(byFullForShort.matches.map((match) => match.link.sha), [short.slice(0, 7)]);

  const outsider = await api(t.outsider.id).why.lookup({ text: `https://github.com/${repo}/pull/118` });
  assert.deepEqual(outsider.matches, []);
  const nothing = await api(t.ada.id).why.lookup({ text: `https://github.com/${repo}/pull/999` });
  assert.deepEqual(nothing.matches, []);
  assert.equal(nothing.githubConfigured, false);

  await expectCode(api(t.ada.id).why.lookup({ text: "not a link at all" }), "BAD_REQUEST", /Paste a pull request, issue or commit link/);
});

test("lookup: a commit no link names is resolved through the pull requests that contain it, cached for 10 minutes; skipped without the App (FR-58)", async () => {
  const t = await team();
  const repo = repoName();
  const installationId = await connect(t, repo, false);
  const served = await task(t, { decisionId: (await decision(t)).id, title: "Add search index" });
  await link(t, { taskId: served.id, repoFullName: repo, number: 118, title: "Add the search index" });
  const commit = sha40();
  fake.commitPulls.set(`${repo}@${commit}`, [118]);

  const first = await api(t.ada.id).why.lookup({ text: `https://github.com/${repo}/commit/${commit}` });
  assert.deepEqual(first.resolvedThrough, { repoFullName: repo, numbers: [118] });
  assert.deepEqual(first.matches.map((match) => match.chains[0].task.id), [served.id]);
  assert.deepEqual(calls("pullsForCommit").map((call) => call.args), [[installationId, repo, commit]]);

  // A bare SHA with the repository named; the answer comes from the cache.
  const second = await api(t.ada.id).why.lookup({ text: commit, repo });
  assert.deepEqual(second.resolvedThrough, { repoFullName: repo, numbers: [118] });
  assert.equal(calls("pullsForCommit").length, 1, "cached for 10 minutes");
  const ttl = await redis.ttl(`why:${repo}:${commit}`);
  assert.ok(ttl > 500 && ttl <= 600, `ttl ${ttl}`);

  // Someone outside the connected workspace never reaches GitHub through it.
  const outsiderCommit = sha40();
  fake.commitPulls.set(`${repo}@${outsiderCommit}`, [118]);
  const outsider = await api(t.outsider.id).why.lookup({ text: outsiderCommit, repo });
  assert.deepEqual(outsider.matches, []);
  assert.equal(outsider.resolvedThrough, null);
  assert.equal(calls("pullsForCommit").length, 1);

  // GitHub down: no match, no error.
  fake.down = true;
  const down = await api(t.ada.id).why.lookup({ text: sha40(), repo });
  assert.deepEqual(down.matches, []);

  // Without the App the step is skipped.
  setGitHubClientForTests(null);
  const without = await api(t.ada.id).why.lookup({ text: `https://github.com/${repo}/commit/${sha40()}` });
  assert.deepEqual(without.matches, []);
  assert.equal(without.resolvedThrough, null);
});

test("pull request comment: posted once, edited at most once a minute, unlinked text, reused when linked again (FR-59)", async () => {
  const t = await team();
  const repo = repoName();
  const installationId = await connect(t, repo);
  const d = await decision(t, { rationale: "Secret rationale text", outcome: "Secret outcome text" });
  const served = await task(t, { decisionId: d.id, title: "Add search index" });
  const plain = await task(t, { title: "Tidy logs" });
  await link(t, { taskId: served.id, repoFullName: repo, number: 118 });
  await link(t, { taskId: plain.id, repoFullName: repo, number: 118 });
  const pull = { workspaceId: t.ws.id, repoFullName: repo, number: 118 };

  await linksChanged(t, repo, 118);
  await processWorkEvents(t.ws.id);
  assert.equal(fake.comments.size, 1);
  const [[commentId, comment]] = [...fake.comments];
  assert.equal(comment.repo, repo);
  assert.equal(comment.issueNumber, 118);
  assert.match(comment.body, /^\*\*Why is this here\?\*\* This pull request delivers:/);
  assert.match(comment.body, new RegExp(`WHY-${served.number} Add search index, for decision ${d.number} "Use Postgres for search" \\(Decided\\)`));
  assert.match(comment.body, new RegExp(`WHY-${plain.number} Tidy logs · \\[Open in Commons\\]\\(https://commons\\.test/workspace/${t.ws.id}/tasks/WHY-${plain.number}\\)`));
  // FR-59: never rationale, outcome text or names.
  assert.doesNotMatch(comment.body, /Secret rationale|Secret outcome|Ada|Sam|Olu/);
  const rows = await prisma.gitHubLink.findMany({ where: { workspaceId: t.ws.id, number: 118 }, select: { whyCommentId: true, whyCommentAt: true } });
  assert.ok(rows.every((row) => row.whyCommentId === BigInt(commentId) && row.whyCommentAt), "every link row keeps the comment");
  assert.deepEqual(calls("createComment")[0].args.slice(0, 3), [installationId, repo, 118]);

  // A change within the minute waits: the event stays for a later run.
  await prisma.task.update({ where: { id: plain.id }, data: { title: "Tidy the logs" } });
  await linksChanged(t, repo, 118);
  const report = await processWorkEvents(t.ws.id);
  assert.equal(report.failed, 0, "waiting is not a failure");
  assert.equal(calls("updateComment").length, 0);
  const waiting = await prisma.workEvent.findFirst({ where: { workspaceId: t.ws.id, kind: "LINKS_CHANGED", processedAt: null }, select: { id: true, attempts: true } });
  assert.ok(waiting, "the event waits");
  assert.equal(waiting.attempts, 0);

  // A minute later the edit goes through, once.
  assert.equal(await refreshWhyComment(pull, { since: new Date(), now: new Date(Date.now() + 2 * MINUTE) }), "updated");
  assert.match(fake.comments.get(commentId).body, /Tidy the logs/);
  // The waiting event is already reflected: processed without another edit.
  await processWorkEvents(t.ws.id);
  assert.equal(calls("updateComment").length, 1);
  assert.equal(await prisma.workEvent.count({ where: { workspaceId: t.ws.id, processedAt: null } }), 0);
  assert.equal(fake.comments.size, 1, "one comment per pull request");

  // Every link removed: the comment says so (the id survives in Redis).
  await prisma.gitHubLink.deleteMany({ where: { workspaceId: t.ws.id, number: 118 } });
  assert.equal(await refreshWhyComment(pull, { since: new Date(Date.now() + 3 * MINUTE), now: new Date(Date.now() + 4 * MINUTE) }), "updated");
  assert.equal(fake.comments.get(commentId).body, "**Why is this here?** This pull request is no longer linked to Commons.");

  // Linked again: the same comment is edited, not a second one posted.
  await link(t, { taskId: served.id, repoFullName: repo, number: 118 });
  assert.equal(await refreshWhyComment(pull, { since: new Date(Date.now() + 5 * MINUTE), now: new Date(Date.now() + 6 * MINUTE) }), "updated");
  assert.equal(fake.comments.size, 1);
  assert.match(fake.comments.get(commentId).body, /^\*\*Why is this here\?\*\* This pull request delivers WHY-/);

  // Without the Redis memory, a removed row's id in the event payload still edits.
  await redis.del(`why:comment:${t.ws.id}:${repo}#118`);
  await prisma.gitHubLink.deleteMany({ where: { workspaceId: t.ws.id, number: 118 } });
  assert.equal(await refreshWhyComment(pull, { since: new Date(), commentId: String(commentId), now: new Date(Date.now() + 8 * MINUTE) }), "updated");
  assert.match(fake.comments.get(commentId).body, /no longer linked/);
});

test("pull request comment: never for tasks without a decision, never when off or without the App; decisions refresh their pull requests (FR-59)", async () => {
  const t = await team();
  const repo = repoName();
  await connect(t, repo);
  const plain = await task(t, { title: "Tidy logs" });
  await link(t, { taskId: plain.id, repoFullName: repo, number: 5 });
  await linksChanged(t, repo, 5);
  await processWorkEvents(t.ws.id);
  assert.equal(fake.comments.size, 0, "a task without a decision gets no comment");

  // Comments off: nothing, even for a task with a decision.
  const off = await team("OFF");
  const offRepo = repoName();
  await connect(off, offRepo, false);
  const offTask = await task(off, { decisionId: (await decision(off)).id });
  await link(off, { taskId: offTask.id, repoFullName: offRepo, number: 6 });
  await linksChanged(off, offRepo, 6);
  await processWorkEvents(off.ws.id);
  assert.equal(calls("createComment").length + calls("updateComment").length, 0);
  // On, but without the App: nothing either.
  await prisma.gitHubConnection.updateMany({ where: { workspaceId: off.ws.id }, data: { whyComments: true } });
  setGitHubClientForTests(null);
  await linksChanged(off, offRepo, 6);
  await processWorkEvents(off.ws.id);
  setGitHubClientForTests(fake);
  assert.equal(fake.comments.size, 0, "without the App nothing is posted");

  // A decision finalized or replaced refreshes the pull requests linked to it or its tasks.
  const d = await decision(t, { status: "PROPOSED", decidedAt: null });
  const served = await task(t, { decisionId: d.id });
  await link(t, { taskId: served.id, repoFullName: repo, number: 7 });
  await link(t, { decisionId: d.id, repoFullName: repo, number: 8 });
  await whyCommentHandler({
    id: 0n, workspaceId: t.ws.id, kind: "DECISION_FINALIZED", taskIds: [], decisionId: d.id, cycleId: null, linkId: null,
    actorId: null, ruleId: null, depth: 0, payload: {}, attempts: 0, createdAt: new Date(),
  });
  const queued = await prisma.workEvent.findMany({ where: { workspaceId: t.ws.id, kind: "LINKS_CHANGED", processedAt: null }, select: { payload: true } });
  assert.deepEqual(queued.map((event) => event.payload.prNumber).sort(), [7, 8]);
  await processWorkEvents(t.ws.id);
  assert.deepEqual([...fake.comments.values()].map((comment) => comment.issueNumber).sort(), [7, 8]);
  assert.ok([...fake.comments.values()].every((comment) => /\(Proposal\)/.test(comment.body)));
});
