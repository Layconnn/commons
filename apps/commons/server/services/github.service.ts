import type { GitHubConnectionResult, GitHubConnectUrl, GitHubLinkView, GitHubRepositoryView } from "@repo/validators/github";

import { EMPTY_COPY } from "../../lib/work/labels";
import { MAX_LINKS_PER_ITEM } from "../../lib/work/limits";
import { parseGitHubUrl, type GitHubItemRef } from "../../lib/work/github-urls";
import { Prisma } from "../../app/generated/prisma/client";
import { redis } from "../cache/redis";
import { prisma } from "../db/prisma";
import { env } from "../env";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { getGitHubClient, type GitHubClient, type GitHubInstallationInfo } from "../github/client";
import { authorizeUrl, githubAppConfig, installUrl, manageInstallationUrl } from "../github/config";
import { membersForGitHubIds } from "../github/authors";
import {
  emitLinkChanges, issueState, LINK_SELECT, linkHistoryValue, linkViews, pullState, toLinkView, trimTitle, writeLinkHistory, type LinkItem,
} from "../github/links";
import { saveRepositories } from "../github/repositories";
import { signInstallState, signPickTicket, verifyInstallState, verifyPickTicket, type PickChoice } from "../github/state";
import { activityActorLabel, recordActivity } from "./activity.service";
import { requireIntegrationManager, requireTask, requireWorkMember } from "../work/work.access";
import { capabilityAuthority } from "../enterprise/capabilities";
import type { WorkActor } from "../work/actor";

// GitHub for a workspace (work TDD, GitHub integration; FRD FR-47 to FR-54):
// connecting an installation (managers), the connection's settings and
// repositories, and links on tasks and decisions (members). Everything
// works without the App (FR-47, NFR-12): manual links save with state
// Unknown, and a GitHub outage leaves the last known state.

const NONCE_PREFIX = "github:install-nonce:";
const NONCE_TTL_SECONDS = 10 * 60;

const notSetUp = () => new AppError("PRECONDITION_FAILED", EMPTY_COPY.githubNotSetUp);

async function memberActor(userId: string): Promise<WorkActor & { kind: "member" }> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  return { kind: "member", userId, label: user ? activityActorLabel(user) : "Unknown member" };
}

// ---------------------------------------------------------------------------
// Connecting (FR-48)
// ---------------------------------------------------------------------------

// "Connect GitHub" and "Use an existing installation": GitHub URLs carrying
// a signed state bound to this manager and workspace.
async function connectUrl(userId: string, workspaceId: string): Promise<GitHubConnectUrl & { existingUrl: string }> {
  await requireIntegrationManager(prisma, userId, workspaceId, "Only a workspace owner or admin can connect GitHub.");
  if (!githubAppConfig()) throw notSetUp();
  const state = signInstallState({ workspaceId, userId }, env.JWT_SECRET);
  return { url: installUrl(state)!, existingUrl: authorizeUrl(state)! };
}

// Another workspace on the same installation already uses this prefix
// (FR-2): its keys would link into both.
export async function prefixTakenOnInstallations(db: Prisma.TransactionClient, workspaceId: string, prefix: string, installationRefs?: string[]): Promise<boolean> {
  const refs = installationRefs ?? (await db.gitHubConnection.findMany({ where: { workspaceId }, select: { installationRef: true } })).map((row) => row.installationRef);
  if (!refs.length) return false;
  const clash = await db.gitHubConnection.findFirst({
    where: { installationRef: { in: refs }, workspaceId: { not: workspaceId }, workspace: { OR: [{ taskPrefix: prefix }, { taskPrefixAliases: { has: prefix } }] } },
    select: { id: true },
  });
  return Boolean(clash);
}

export type SetupInput = {
  // The signed-in user, or null.
  userId: string | null;
  state?: string | null;
  code?: string | null;
  installationId?: string | null;
  // The second step when the user's account reaches several installations.
  ticket?: string | null;
  pick?: string | null;
};

// Why connecting failed; the settings page words it (FRD, Errors and notices).
export type SetupFailure = "confirm" | "not-set-up" | "no-installation" | "prefix";

export type SetupOutcome =
  | { kind: "done"; to: string }
  | { kind: "failed"; workspaceId: string | null; code: SetupFailure; prefix?: string };

class PrefixTaken extends Error {
  constructor(public readonly prefix: string) {
    super("prefix taken");
  }
}

const settingsPath = (workspaceId: string, query: string) => `/workspace/${workspaceId}/settings/github?${query}`;

// The setup route's work (TDD, Connect step 3): the state is genuine,
// unexpired, unused, for this signed-in user who still manages the
// workspace; the code proves the installation is one their GitHub account
// can reach; then the installation, its repositories and the connection are
// stored. Any failed check stores nothing.
async function completeSetup(input: SetupInput): Promise<SetupOutcome> {
  const config = githubAppConfig();
  const client = getGitHubClient();
  const secret = env.JWT_SECRET;
  const failed = (workspaceId: string | null, code: SetupFailure = "confirm"): SetupOutcome => ({ kind: "failed", workspaceId, code });

  if (input.ticket) {
    const ticket = verifyPickTicket(input.ticket, secret);
    if (!ticket) return failed(null);
    if (!config || !client) return failed(ticket.w, "not-set-up");
    if (!input.userId || input.userId !== ticket.u) return failed(ticket.w);
    const choice = ticket.c.find((entry) => String(entry.i) === input.pick);
    if (!choice) return failed(ticket.w);
    return connect(client, ticket.w, input.userId, { installationId: choice.i, account: { login: choice.l, type: choice.t }, suspended: false });
  }

  const state = verifyInstallState(input.state, secret);
  if (!state) return failed(null);
  if (!config || !client) return failed(state.w, "not-set-up");
  if (!input.userId || input.userId !== state.u || !input.code) return failed(state.w);
  try {
    await requireIntegrationManager(prisma, input.userId, state.w);
  } catch {
    return failed(state.w);
  }
  // Single use: a replayed redirect stores nothing.
  const fresh = await redis.set(`${NONCE_PREFIX}${state.n}`, "1", "EX", NONCE_TTL_SECONDS, "NX");
  if (!fresh) return failed(state.w);

  let installations: GitHubInstallationInfo[];
  try {
    const { userToken } = await client.exchangeCode(input.code);
    installations = await client.userInstallations(userToken);
    // The token goes out of scope here; it is never stored or logged.
  } catch (error) {
    captureError(error, { area: "github-setup", step: "authorize" });
    return failed(state.w);
  }
  if (input.installationId) {
    const found = installations.find((entry) => String(entry.installationId) === input.installationId);
    return found ? connect(client, state.w, input.userId, found) : failed(state.w);
  }
  // "Use an existing installation": one connects, several are offered.
  if (!installations.length) return failed(state.w, "no-installation");
  if (installations.length === 1) return connect(client, state.w, input.userId, installations[0]!);
  const choices: PickChoice[] = installations.slice(0, 30).map((entry) => ({ i: entry.installationId, l: entry.account.login, t: entry.account.type }));
  const ticket = signPickTicket({ workspaceId: state.w, userId: input.userId, choices }, secret);
  return { kind: "done", to: settingsPath(state.w, `choose=${encodeURIComponent(ticket)}`) };
}

async function connect(client: GitHubClient, workspaceId: string, userId: string, info: GitHubInstallationInfo): Promise<SetupOutcome> {
  try {
    await requireIntegrationManager(prisma, userId, workspaceId);
  } catch {
    return { kind: "failed", workspaceId, code: "confirm" };
  }
  let repos;
  try {
    repos = await client.installationRepositories(info.installationId);
  } catch (error) {
    captureError(error, { area: "github-setup", step: "repositories" });
    return { kind: "failed", workspaceId, code: "confirm" };
  }
  const actor = await memberActor(userId);
  let connectionId: string;
  try {
    connectionId = await prisma.$transaction(async (tx) => {
      const installation = await tx.gitHubInstallation.upsert({
        where: { installationId: BigInt(info.installationId) },
        create: { installationId: BigInt(info.installationId), accountLogin: info.account.login, accountType: info.account.type, suspendedAt: info.suspended ? new Date() : null },
        update: { accountLogin: info.account.login, accountType: info.account.type, suspendedAt: info.suspended ? new Date() : null },
        select: { id: true },
      });
      const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { taskPrefix: true } });
      // Rolls the whole connection back: nothing is stored.
      if (workspace.taskPrefix && await prefixTakenOnInstallations(tx, workspaceId, workspace.taskPrefix, [installation.id])) throw new PrefixTaken(workspace.taskPrefix);
      await saveRepositories(tx, installation.id, repos);
      const existing = await tx.gitHubConnection.findUnique({ where: { workspaceId_installationRef: { workspaceId, installationRef: installation.id } }, select: { id: true } });
      if (existing) return existing.id;
      const connection = await tx.gitHubConnection.create({ data: { workspaceId, installationRef: installation.id, connectedById: userId, connectedByLabel: actor.label }, select: { id: true } });
      await recordActivity(tx, {
        workspaceId, actorUserId: userId, actorLabel: actor.label, kind: "GITHUB_CONNECTED", subjectType: "INTEGRATION", subjectId: connection.id,
        summary: { account: info.account.login, repositories: repos.length },
      });
      return connection.id;
    });
  } catch (error) {
    if (error instanceof PrefixTaken) return { kind: "failed", workspaceId, code: "prefix", prefix: error.prefix };
    throw error;
  }
  emitLive({ k: "github.changed", w: workspaceId, by: userId });
  return { kind: "done", to: settingsPath(workspaceId, `connected=${connectionId}`) };
}

// ---------------------------------------------------------------------------
// The connection (FR-49)
// ---------------------------------------------------------------------------

async function connection(userId: string, workspaceId: string): Promise<GitHubConnectionResult> {
  const role = await requireWorkMember(prisma, userId, workspaceId);
  const rows = await prisma.gitHubConnection.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true, whyComments: true, connectedByLabel: true, createdAt: true, adrRepoId: true, adrPath: true, adrPullUrl: true, adrPublishedAt: true,
      installation: {
        select: {
          installationId: true, accountLogin: true, accountType: true, suspendedAt: true,
          repositories: { where: { removedAt: null }, orderBy: { fullName: "asc" }, select: { id: true, repoId: true, fullName: true, isPrivate: true, canWriteContents: true } },
        },
      },
    },
  });
  return {
    configured: Boolean(githubAppConfig()),
    canManage: Boolean(role) && Boolean(await capabilityAuthority(prisma, workspaceId, userId, "MANAGE_INTEGRATIONS")),
    connections: rows.map((row) => ({
      id: row.id,
      accountLogin: row.installation.accountLogin,
      accountType: row.installation.accountType,
      suspended: Boolean(row.installation.suspendedAt),
      whyComments: row.whyComments,
      connectedBy: row.connectedByLabel,
      createdAt: row.createdAt,
      repositories: row.installation.repositories.map((repo) => ({ id: repo.id, repoId: String(repo.repoId), fullName: repo.fullName, isPrivate: repo.isPrivate, canWriteContents: repo.canWriteContents })),
      manageUrl: manageInstallationUrl(row.installation.installationId, row.installation.accountType, row.installation.accountLogin),
      adr: { repoId: row.adrRepoId === null ? null : String(row.adrRepoId), path: row.adrPath, pullUrl: row.adrPullUrl, publishedAt: row.adrPublishedAt },
    })),
  };
}

async function requireConnection(userId: string, workspaceId: string, connectionId: string) {
  await requireIntegrationManager(prisma, userId, workspaceId, "Only a workspace owner or admin can change the GitHub connection.");
  const row = await prisma.gitHubConnection.findFirst({ where: { id: connectionId, workspaceId }, select: { id: true, installation: { select: { accountLogin: true } } } });
  if (!row) throw new AppError("NOT_FOUND", "This GitHub connection was removed.");
  return row;
}

// Post "Why is this here?" comments on pull requests (F12.3; row 8 posts them).
async function setOptions(userId: string, input: { workspaceId: string; connectionId: string; whyComments: boolean }) {
  await requireConnection(userId, input.workspaceId, input.connectionId);
  await prisma.gitHubConnection.update({ where: { id: input.connectionId }, data: { whyComments: input.whyComments } });
  emitLive({ k: "github.changed", w: input.workspaceId, by: userId });
  return { ok: true as const };
}

// Disconnect (FR-49): the connection goes; links stay as history with their
// last state, and the installation's events no longer reach this workspace.
async function disconnect(userId: string, input: { workspaceId: string; connectionId: string }) {
  const row = await requireConnection(userId, input.workspaceId, input.connectionId);
  const actor = await memberActor(userId);
  await prisma.$transaction(async (tx) => {
    await tx.gitHubConnection.delete({ where: { id: row.id } });
    await recordActivity(tx, {
      workspaceId: input.workspaceId, actorUserId: userId, actorLabel: actor.label, kind: "GITHUB_DISCONNECTED", subjectType: "INTEGRATION", subjectId: row.id,
      summary: { account: row.installation.accountLogin },
    });
  });
  return { ok: true as const };
}

// Repositories of the workspace's connections that are not suspended.
async function repositories(userId: string, workspaceId: string): Promise<GitHubRepositoryView[]> {
  await requireWorkMember(prisma, userId, workspaceId);
  const connections = await prisma.gitHubConnection.findMany({
    where: { workspaceId, installation: { suspendedAt: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, installation: { select: { repositories: { where: { removedAt: null }, orderBy: { fullName: "asc" }, select: { repoId: true, fullName: true, isPrivate: true, canWriteContents: true } } } } },
  });
  const seen = new Set<string>();
  const result: GitHubRepositoryView[] = [];
  for (const row of connections) {
    for (const repo of row.installation.repositories) {
      const repoId = String(repo.repoId);
      if (seen.has(repoId)) continue;
      seen.add(repoId);
      result.push({ repoId, fullName: repo.fullName, isPrivate: repo.isPrivate, canWriteContents: repo.canWriteContents, connectionId: row.id });
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Links (FR-53, FR-54)
// ---------------------------------------------------------------------------

// The installation of one of the workspace's connections that covers a
// repository, or null.
async function installationFor(workspaceId: string, repoFullName: string): Promise<number | null> {
  const repo = await prisma.gitHubRepository.findFirst({
    where: { fullName: repoFullName, removedAt: null, installation: { suspendedAt: null, connections: { some: { workspaceId } } } },
    select: { installation: { select: { installationId: true } } },
  });
  return repo ? Number(repo.installation.installationId) : null;
}

// Repositories the App can read for this workspace, for "Refresh".
async function refreshable(workspaceId: string): Promise<(repoFullName: string) => boolean> {
  if (!getGitHubClient()) return () => false;
  const repos = await prisma.gitHubRepository.findMany({
    where: { removedAt: null, installation: { suspendedAt: null, connections: { some: { workspaceId } } } },
    select: { fullName: true },
  });
  const names = new Set(repos.map((repo) => repo.fullName));
  return (repoFullName) => names.has(repoFullName);
}

// The item as GitHub reports it now, or null (no App, no access, not found
// or GitHub unreachable: the caller keeps what it has).
async function readItem(workspaceId: string, ref: Pick<GitHubItemRef, "kind" | "repoFullName" | "number" | "sha">): Promise<Omit<LinkItem, "sha"> | null> {
  const client = getGitHubClient();
  if (!client) return null;
  const installationId = await installationFor(workspaceId, ref.repoFullName);
  if (installationId === null) return null;
  const author = (user: { login: string; id: number } | null) => ({ authorLogin: user?.login ?? null, authorGitHubId: user ? BigInt(user.id) : null });
  try {
    if (ref.kind === "PULL_REQUEST") {
      const pull = await client.getPull(installationId, ref.repoFullName, ref.number!);
      if (!pull) return null;
      return {
        kind: ref.kind, repoFullName: ref.repoFullName, number: pull.number, url: pull.url, title: trimTitle(pull.title),
        state: pullState({ state: pull.state, merged: pull.merged, draft: pull.draft }), reviewRequested: pull.requestedReviewers > 0,
        branch: pull.headRef || null, ...author(pull.author), mergeSha: pull.merged ? pull.mergeCommitSha : null,
        mergedAt: pull.mergedAt ? new Date(pull.mergedAt) : null, closedAt: pull.closedAt ? new Date(pull.closedAt) : null,
      };
    }
    if (ref.kind === "ISSUE") {
      const issue = await client.getIssue(installationId, ref.repoFullName, ref.number!);
      if (!issue) return null;
      return {
        kind: ref.kind, repoFullName: ref.repoFullName, number: issue.number, url: issue.url, title: trimTitle(issue.title), state: issueState(issue),
        reviewRequested: false, branch: null, ...author(issue.author), mergeSha: null, mergedAt: null, closedAt: issue.closedAt ? new Date(issue.closedAt) : null,
      };
    }
    const commit = await client.getCommit(installationId, ref.repoFullName, ref.sha!);
    if (!commit) return null;
    return {
      kind: ref.kind, repoFullName: ref.repoFullName, number: null, url: commit.url, title: trimTitle(commit.title), state: "UNKNOWN",
      reviewRequested: false, branch: null, ...author(commit.author), mergeSha: null, mergedAt: null, closedAt: null,
    };
  } catch (error) {
    captureError(error, { area: "github-links", repo: ref.repoFullName });
    return null;
  }
}

type Target = { taskId: string; decisionId: null; workspaceId: string } | { taskId: null; decisionId: string; workspaceId: string };

async function requireTarget(userId: string, input: { workspaceId: string; taskId?: string; decisionId?: string }): Promise<Target> {
  if (input.taskId) {
    const { task } = await requireTask(prisma, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
    return { taskId: task.id, decisionId: null, workspaceId: task.workspaceId };
  }
  await requireWorkMember(prisma, userId, input.workspaceId);
  const decision = await prisma.decision.findFirst({ where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null }, select: { id: true } });
  if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
  return { taskId: null, decisionId: decision.id, workspaceId: input.workspaceId };
}

async function viewOf(workspaceId: string, row: Prisma.GitHubLinkGetPayload<{ select: typeof LINK_SELECT }>): Promise<GitHubLinkView> {
  const [members, canRefresh] = await Promise.all([membersForGitHubIds(prisma, workspaceId, [row.authorGitHubId]), refreshable(workspaceId)]);
  return toLinkView(row, members, { canRefresh });
}

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

// Add link (FR-53): any pull request, issue or commit URL; with the App and
// access to the repository its title and state are read, otherwise it shows
// the repository and number (or short SHA) with state Unknown.
async function addLink(userId: string, input: { workspaceId: string; taskId?: string; decisionId?: string; url: string }): Promise<GitHubLinkView> {
  const target = await requireTarget(userId, input);
  const ref = parseGitHubUrl(input.url);
  if (!ref) throw new AppError("BAD_REQUEST", "Paste a GitHub pull request, issue or commit link.");
  const where = target.taskId ? { taskId: target.taskId } : { decisionId: target.decisionId! };
  const [count, duplicate] = await Promise.all([
    prisma.gitHubLink.count({ where }),
    prisma.gitHubLink.findFirst({ where: { ...where, kind: ref.kind, repoFullName: ref.repoFullName, ...(ref.number !== null ? { number: ref.number } : { sha: ref.sha }) }, select: { id: true } }),
  ]);
  if (duplicate) throw new AppError("CONFLICT", "This link is already here.");
  if (count >= MAX_LINKS_PER_ITEM) throw new AppError("BAD_REQUEST", `A ${target.taskId ? "task" : "decision"} can hold up to ${MAX_LINKS_PER_ITEM} GitHub links.`);
  const read = await readItem(target.workspaceId, ref);
  const actor = await memberActor(userId);
  let row;
  try {
    row = await prisma.$transaction(async (tx) => {
      const created = await tx.gitHubLink.create({
        data: {
          workspaceId: target.workspaceId, taskId: target.taskId, decisionId: target.decisionId, origin: "MANUAL", kind: ref.kind, repoFullName: ref.repoFullName,
          number: ref.number, sha: ref.sha, url: read?.url ?? ref.url, title: read?.title ?? null, state: read?.state ?? "UNKNOWN",
          reviewRequested: read?.reviewRequested ?? false, branch: read?.branch ?? null, authorLogin: read?.authorLogin ?? null,
          authorGitHubId: read?.authorGitHubId ?? null, mergeSha: read?.mergeSha ?? null, mergedAt: read?.mergedAt ?? null, closedAt: read?.closedAt ?? null,
        },
        select: LINK_SELECT,
      });
      if (target.taskId) await writeLinkHistory(tx, [{ workspaceId: target.workspaceId, taskId: target.taskId, field: "link_added", from: null, to: linkHistoryValue(created) }], actor);
      await emitLinkChanges(tx, target.workspaceId, { taskIds: target.taskId ? [target.taskId] : [], decisionIds: target.decisionId ? [target.decisionId] : [] }, actor);
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("CONFLICT", "This link is already here.");
    throw error;
  }
  return viewOf(target.workspaceId, row);
}

async function requireLink(userId: string, workspaceId: string, linkId: string) {
  await requireWorkMember(prisma, userId, workspaceId);
  const row = await prisma.gitHubLink.findFirst({ where: { id: linkId, workspaceId }, select: LINK_SELECT });
  if (!row) throw new AppError("NOT_FOUND", "This link was removed.");
  return row;
}

// Remove a manual link (Permissions): webhook links go when the key leaves
// the pull request or issue on GitHub.
async function removeLink(userId: string, input: { workspaceId: string; linkId: string }) {
  const row = await requireLink(userId, input.workspaceId, input.linkId);
  if (row.origin !== "MANUAL") throw new AppError("BAD_REQUEST", "GitHub added this link. Remove the key from the pull request or issue on GitHub to remove it.");
  const actor = await memberActor(userId);
  await prisma.$transaction(async (tx) => {
    const deleted = await tx.gitHubLink.deleteMany({ where: { id: row.id } });
    if (!deleted.count) return;
    if (row.taskId) await writeLinkHistory(tx, [{ workspaceId: row.workspaceId, taskId: row.taskId, field: "link_removed", from: linkHistoryValue(row), to: null }], actor);
    await emitLinkChanges(tx, row.workspaceId, { taskIds: row.taskId ? [row.taskId] : [], decisionIds: row.decisionId ? [row.decisionId] : [] }, actor);
  });
  return { ok: true as const };
}

// Refresh (FR-53): read the item again through the App.
async function refreshLink(userId: string, input: { workspaceId: string; linkId: string }): Promise<GitHubLinkView> {
  const row = await requireLink(userId, input.workspaceId, input.linkId);
  if (!getGitHubClient()) throw notSetUp();
  if ((await installationFor(row.workspaceId, row.repoFullName)) === null) {
    throw new AppError("PRECONDITION_FAILED", `The Commons GitHub app can't read ${row.repoFullName}. Add the repository in Manage on GitHub.`);
  }
  const read = await readItem(row.workspaceId, { kind: row.kind, repoFullName: row.repoFullName, number: row.number, sha: row.sha });
  if (!read) throw new AppError("SERVICE_UNAVAILABLE", "GitHub didn't answer. Try again.");
  const actor = await memberActor(userId);
  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.gitHubLink.update({
      where: { id: row.id },
      data: {
        url: read.url, title: read.title, state: read.state, reviewRequested: read.reviewRequested, branch: read.branch, authorLogin: read.authorLogin,
        authorGitHubId: read.authorGitHubId, mergeSha: read.mergeSha, mergedAt: read.mergedAt, closedAt: read.closedAt,
      },
      select: LINK_SELECT,
    });
    const stateChanged = row.state !== next.state || row.reviewRequested !== next.reviewRequested;
    if (stateChanged && row.taskId) {
      await writeLinkHistory(tx, [{ workspaceId: row.workspaceId, taskId: row.taskId, field: "link_state", from: linkHistoryValue(row), to: linkHistoryValue(next) }], actor);
    }
    await emitLinkChanges(tx, row.workspaceId, { taskIds: row.taskId ? [row.taskId] : [], decisionIds: row.decisionId ? [row.decisionId] : [] }, actor);
    return next;
  });
  return viewOf(row.workspaceId, updated);
}

async function linksForTask(userId: string, input: { workspaceId: string; taskId: string }): Promise<GitHubLinkView[]> {
  const { task } = await requireTask(prisma, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
  return linkViews(prisma, task.workspaceId, { taskId: task.id }, { canRefresh: await refreshable(task.workspaceId) });
}

async function linksForDecision(userId: string, input: { workspaceId: string; decisionId: string }): Promise<GitHubLinkView[]> {
  const target = await requireTarget(userId, input);
  return linkViews(prisma, target.workspaceId, { decisionId: target.decisionId! }, { canRefresh: await refreshable(target.workspaceId) });
}

export const githubService = {
  connectUrl,
  completeSetup,
  connection,
  setOptions,
  disconnect,
  repositories,
  addLink,
  removeLink,
  refreshLink,
  linksForTask,
  linksForDecision,
};
