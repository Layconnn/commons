import type { WorkEventKind } from "../../app/generated/prisma/client";

import { findClosingKeys, findDecisionUrls, findKeys } from "../../lib/work/keys";
import { WEBHOOK_MAX_BYTES } from "../../lib/work/limits";
import { prisma } from "../db/prisma";
import { env } from "../env";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { GITHUB_ACTOR } from "../work/actor";
import { recordWorkEvent, scheduleWorkProcessing } from "../work/events";
import { getGitHubClient } from "./client";
import { githubAppConfig } from "./config";
import { issueState, pullState, syncItemLinks, trimTitle, type LinkItem, type LinkTargets } from "./links";
import { saveRepositories } from "./repositories";
import { verifySignature } from "./signature";

// The GitHub webhook (work TDD, Webhook; FRD FR-49 to FR-52, NFR-2, NFR-3):
// one endpoint for every installation. In order: 503 without the App (the
// body is never read), 413 over 5 MB, 401 unless X-Hub-Signature-256 is the
// HMAC of the raw bytes, 200 { duplicate: true } for a delivery id already
// seen, then the event: installation changes, repository changes, and pull
// requests, pushes and issues turned into links on the tasks their keys name
// and the decisions their Commons links name, in every workspace connected
// to that installation. Bodies are read in memory for keys and links only;
// nothing GitHub sends beyond titles, states, branches and authors is kept.
// No GitHub API call on the path (except refreshing repositories after a
// permission change), so it answers well within GitHub's 10 seconds.

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const MAX_COMMITS = 100;
const DELIVERY_ID = /^[A-Za-z0-9-]{1,100}$/;

// The raw body up to the cap, or null when it is larger.
async function readCapped(request: Request, max: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const raw = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    raw.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return raw;
}

export async function handleGitHubWebhook(request: Request, options: { origin?: string } = {}): Promise<Response> {
  const config = githubAppConfig();
  if (!config) return json(503, { error: "GitHub isn't set up on this server." });
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > WEBHOOK_MAX_BYTES) return json(413, { error: "Payload too large." });
  const raw = await readCapped(request, WEBHOOK_MAX_BYTES);
  if (!raw) return json(413, { error: "Payload too large." });
  if (!verifySignature(raw, request.headers.get("x-hub-signature-256"), config.webhookSecret)) return json(401, { error: "Bad signature." });

  const deliveryId = request.headers.get("x-github-delivery") ?? "";
  const event = (request.headers.get("x-github-event") ?? "").slice(0, 60);
  if (!DELIVERY_ID.test(deliveryId) || !event) return json(400, { error: "Missing delivery headers." });
  const inserted = await prisma.$queryRaw<{ id: string }[]>`
    INSERT INTO "GitHubDelivery" ("id", "event") VALUES (${deliveryId}, ${event}) ON CONFLICT DO NOTHING RETURNING "id"`;
  if (!inserted.length) return json(200, { duplicate: true });

  let payload: Payload;
  try {
    payload = JSON.parse(Buffer.from(raw).toString("utf8")) as Payload;
  } catch {
    return json(400, { error: "Body is not JSON." });
  }
  if (!payload || typeof payload !== "object") return json(400, { error: "Body is not JSON." });

  const origin = options.origin ?? env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
  try {
    switch (event) {
      case "installation": await onInstallation(payload); break;
      case "installation_repositories": await onInstallationRepositories(payload); break;
      case "pull_request": await onPullRequest(payload, origin); break;
      case "push": await onPush(payload); break;
      case "issues": await onIssue(payload, origin); break;
      default: return new Response(null, { status: 204 });
    }
  } catch (error) {
    // Forget the delivery, so GitHub's redelivery is processed, not skipped.
    await prisma.gitHubDelivery.deleteMany({ where: { id: deliveryId } }).catch(() => undefined);
    captureError(error, { area: "github-webhook", event, deliveryId });
    return json(500, { error: "Could not process this delivery." });
  }
  return json(200, { ok: true });
}

// ---------------------------------------------------------------------------
// Payload shapes (only the fields Commons reads)
// ---------------------------------------------------------------------------

type GhUser = { login?: string; id?: number } | null | undefined;
type GhRepo = { id: number; full_name: string; private?: boolean; default_branch?: string | null };
type Payload = {
  action?: string;
  installation?: { id: number; account?: { login?: string; type?: string } | null; suspended_at?: string | null };
  repository?: GhRepo;
  sender?: GhUser;
  repositories_added?: GhRepo[];
  repositories_removed?: GhRepo[];
  pull_request?: {
    number: number; title?: string; body?: string | null; state: string; draft?: boolean; merged?: boolean; merged_at?: string | null;
    closed_at?: string | null; merge_commit_sha?: string | null; head?: { ref?: string }; requested_reviewers?: unknown[];
    requested_teams?: unknown[]; user?: GhUser; html_url: string;
  };
  issue?: { number: number; title?: string; body?: string | null; state: string; closed_at?: string | null; user?: GhUser; html_url: string; pull_request?: unknown };
  commits?: { id: string; message?: string; url?: string; author?: { username?: string } | null }[];
};

const githubId = (user: GhUser) => (user && typeof user.id === "number" ? BigInt(user.id) : null);
const githubLogin = (user: GhUser) => (user && typeof user.login === "string" ? user.login.slice(0, 100) : null);
const dateOf = (value: string | null | undefined) => (value ? new Date(value) : null);

// ---------------------------------------------------------------------------
// Installations and repositories (FR-49)
// ---------------------------------------------------------------------------

async function installationRow(installationId: number) {
  return prisma.gitHubInstallation.findUnique({ where: { installationId: BigInt(installationId) }, select: { id: true, connections: { select: { workspaceId: true } } } });
}

function emitForWorkspaces(workspaceIds: Iterable<string>) {
  for (const workspaceId of new Set(workspaceIds)) emitLive({ k: "github.changed", w: workspaceId });
}

async function onInstallation(payload: Payload) {
  const info = payload.installation;
  if (!info) return;
  const row = await installationRow(info.id);
  if (!row) return;
  const workspaces = row.connections.map((connection) => connection.workspaceId);
  switch (payload.action) {
    // Uninstalled: the connections go; links stay with their last state.
    case "deleted":
      await prisma.gitHubInstallation.delete({ where: { id: row.id } });
      break;
    case "suspend":
      await prisma.gitHubInstallation.update({ where: { id: row.id }, data: { suspendedAt: dateOf(info.suspended_at) ?? new Date() } });
      break;
    case "unsuspend":
      await prisma.gitHubInstallation.update({ where: { id: row.id }, data: { suspendedAt: null } });
      break;
    case "new_permissions_accepted": {
      const client = getGitHubClient();
      if (client) {
        try {
          await saveRepositories(prisma, row.id, await client.installationRepositories(info.id));
        } catch (error) {
          captureError(error, { area: "github-webhook", installationId: info.id });
        }
      }
      break;
    }
    default:
      if (info.account?.login) await prisma.gitHubInstallation.update({ where: { id: row.id }, data: { accountLogin: info.account.login.slice(0, 100) } });
      return;
  }
  emitForWorkspaces(workspaces);
}

async function onInstallationRepositories(payload: Payload) {
  const info = payload.installation;
  if (!info) return;
  const row = await installationRow(info.id);
  if (!row) return;
  const added = payload.repositories_added ?? [];
  const removed = payload.repositories_removed ?? [];
  for (const repo of added) {
    const data = { installationRef: row.id, fullName: repo.full_name.toLowerCase(), isPrivate: Boolean(repo.private), removedAt: null };
    await prisma.gitHubRepository.upsert({ where: { repoId: BigInt(repo.id) }, create: { ...data, repoId: BigInt(repo.id) }, update: data });
  }
  if (removed.length) {
    await prisma.gitHubRepository.updateMany({ where: { installationRef: row.id, repoId: { in: removed.map((repo) => BigInt(repo.id)) } }, data: { removedAt: new Date() } });
  }
  emitForWorkspaces(row.connections.map((connection) => connection.workspaceId));
}

// ---------------------------------------------------------------------------
// Links (FR-51, FR-52)
// ---------------------------------------------------------------------------

type ConnectedWorkspace = { id: string; prefixes: string[] };

// The workspaces an event may link into: connected to this installation,
// which is not suspended, for a repository it still covers.
async function connectedWorkspaces(payload: Payload): Promise<ConnectedWorkspace[]> {
  const installationId = payload.installation?.id;
  const repo = payload.repository;
  if (!installationId || !repo) return [];
  const installation = await prisma.gitHubInstallation.findUnique({
    where: { installationId: BigInt(installationId) },
    select: {
      suspendedAt: true,
      repositories: { where: { repoId: BigInt(repo.id) }, select: { removedAt: true } },
      connections: { select: { workspace: { select: { id: true, taskPrefix: true, taskPrefixAliases: true } } } },
    },
  });
  if (!installation || installation.suspendedAt) return [];
  if (installation.repositories.some((known) => known.removedAt)) return [];
  return installation.connections.map(({ workspace }) => ({
    id: workspace.id,
    prefixes: [workspace.taskPrefix, ...workspace.taskPrefixAliases].filter((prefix): prefix is string => Boolean(prefix)),
  }));
}

// The tasks and decisions of one workspace a text names.
async function targetsIn(workspace: ConnectedWorkspace, text: string, closingText: string | null, decisionText: string | null, origin: string): Promise<LinkTargets> {
  const keys = findKeys(text, workspace.prefixes);
  const closing = new Set(closingText ? findClosingKeys(closingText, workspace.prefixes).map((key) => key.number) : []);
  const numbers = [...new Set(keys.map((key) => key.number))];
  const decisionIds = decisionText ? findDecisionUrls(decisionText, origin).filter((found) => found.workspaceId === workspace.id).map((found) => found.decisionId) : [];
  const [tasks, decisions] = await Promise.all([
    numbers.length ? prisma.task.findMany({ where: { workspaceId: workspace.id, number: { in: numbers } }, select: { id: true, number: true } }) : [],
    decisionIds.length ? prisma.decision.findMany({ where: { id: { in: decisionIds }, workspaceId: workspace.id, deletedAt: null }, select: { id: true } }) : [],
  ]);
  const byNumber = new Map(tasks.map((task) => [task.number, task.id]));
  return {
    tasks: numbers.filter((number) => byNumber.has(number)).map((number) => ({ taskId: byNumber.get(number)!, closing: closing.has(number) })),
    decisionIds: decisions.map((decision) => decision.id),
  };
}

const PR_EVENTS: Record<string, WorkEventKind | undefined> = { opened: "PR_OPENED", reopened: "PR_OPENED", ready_for_review: "PR_READY" };
const PR_ACTIONS = new Set(["opened", "edited", "reopened", "synchronize", "ready_for_review", "converted_to_draft", "closed", "review_requested", "review_request_removed"]);

async function onPullRequest(payload: Payload, origin: string) {
  const pull = payload.pull_request;
  if (!pull || !payload.repository || !PR_ACTIONS.has(payload.action ?? "")) return;
  const workspaces = await connectedWorkspaces(payload);
  if (!workspaces.length) return;
  const repoFullName = payload.repository.full_name.toLowerCase();
  const title = pull.title ?? "";
  const body = pull.body ?? "";
  const branch = pull.head?.ref ?? "";
  const item: LinkItem = {
    kind: "PULL_REQUEST", repoFullName, number: pull.number, sha: null, url: pull.html_url, title: trimTitle(title), state: pullState(pull),
    reviewRequested: Boolean(pull.requested_reviewers?.length || pull.requested_teams?.length), branch: branch ? branch.slice(0, 255) : null,
    authorLogin: githubLogin(pull.user), authorGitHubId: githubId(pull.user), mergeSha: pull.merged_at ? pull.merge_commit_sha ?? null : null,
    mergedAt: dateOf(pull.merged_at), closedAt: dateOf(pull.closed_at),
  };
  const kind = payload.action === "closed" ? (item.state === "MERGED" ? "PR_MERGED" : "PR_CLOSED") : PR_EVENTS[payload.action ?? ""];
  for (const workspace of workspaces) {
    const targets = await targetsIn(workspace, `${title} ${branch} ${body}`, `${title} ${body}`, body, origin);
    await prisma.$transaction(async (tx) => {
      const result = await syncItemLinks(tx, workspace.id, item, targets);
      const taskLinks = result.linked.filter((link) => link.taskId);
      // Rules react per linked task (FR-63).
      if (kind) {
        for (const link of taskLinks) {
          await recordWorkEvent(tx, {
            workspaceId: workspace.id, kind, taskIds: [link.taskId!], linkId: link.id, actor: GITHUB_ACTOR,
            payload: { closing: link.closing, repo: repoFullName, prNumber: pull.number, authorGitHubId: item.authorGitHubId === null ? null : String(item.authorGitHubId) },
          });
        }
      }
      // "Why is this here?" comments follow the pull request's links (row 8).
      if (result.changed || result.stateChanged.length) {
        const taskIds = [...new Set([...result.linked, ...result.removed].map((link) => link.taskId).filter((id): id is string => Boolean(id)))];
        await recordWorkEvent(tx, { workspaceId: workspace.id, kind: "LINKS_CHANGED", taskIds, actor: GITHUB_ACTOR, payload: { repo: repoFullName, prNumber: pull.number } });
      }
    });
    scheduleWorkProcessing(workspace.id);
  }
}

const ISSUE_ACTIONS = new Set(["opened", "edited", "closed", "reopened"]);

async function onIssue(payload: Payload, origin: string) {
  const issue = payload.issue;
  if (!issue || issue.pull_request || !payload.repository || !ISSUE_ACTIONS.has(payload.action ?? "")) return;
  const workspaces = await connectedWorkspaces(payload);
  if (!workspaces.length) return;
  const title = issue.title ?? "";
  const body = issue.body ?? "";
  const item: LinkItem = {
    kind: "ISSUE", repoFullName: payload.repository.full_name.toLowerCase(), number: issue.number, sha: null, url: issue.html_url, title: trimTitle(title),
    state: issueState(issue), reviewRequested: false, branch: null, authorLogin: githubLogin(issue.user), authorGitHubId: githubId(issue.user),
    mergeSha: null, mergedAt: null, closedAt: dateOf(issue.closed_at),
  };
  for (const workspace of workspaces) {
    const targets = await targetsIn(workspace, `${title} ${body}`, `${title} ${body}`, body, origin);
    await prisma.$transaction((tx) => syncItemLinks(tx, workspace.id, item, targets));
  }
}

const SHA40 = /^[0-9a-f]{40}$/i;

async function onPush(payload: Payload) {
  const commits = (payload.commits ?? []).slice(0, MAX_COMMITS);
  if (!commits.length || !payload.repository) return;
  const workspaces = await connectedWorkspaces(payload);
  if (!workspaces.length) return;
  const repo = payload.repository;
  const repoFullName = repo.full_name.toLowerCase();
  const sender = payload.sender;
  for (const commit of commits) {
    if (!SHA40.test(commit.id)) continue;
    const message = commit.message ?? "";
    const login = commit.author?.username ? commit.author.username.slice(0, 100) : null;
    const item: LinkItem = {
      kind: "COMMIT", repoFullName, number: null, sha: commit.id.toLowerCase(), url: commit.url ?? `https://github.com/${repo.full_name}/commit/${commit.id}`,
      // The first line only (NFR-3).
      title: trimTitle(message.split(/\r?\n/, 1)[0]), state: "UNKNOWN", reviewRequested: false, branch: null, authorLogin: login,
      // A push names commit authors by login; the pusher's id matches when they are the author.
      authorGitHubId: login && githubLogin(sender) === login ? githubId(sender) : null,
      mergeSha: null, mergedAt: null, closedAt: null,
    };
    for (const workspace of workspaces) {
      const targets = await targetsIn(workspace, message, null, null, "");
      if (!targets.tasks.length) continue;
      // Commits are added, never removed by a later push.
      await prisma.$transaction((tx) => syncItemLinks(tx, workspace.id, item, targets, { prune: false }));
    }
  }
}
