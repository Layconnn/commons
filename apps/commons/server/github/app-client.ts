import { createSign } from "node:crypto";

import { env } from "../env";
import { AppError } from "../errors/app-error";
import type {
  GitHubClient,
  GitHubCommit,
  GitHubInstallationInfo,
  GitHubIssue,
  GitHubPull,
  GitHubRepo,
  GitHubUser,
  PublishFilesInput,
  PublishFilesResult,
} from "./client";
import { githubAppConfig, type GitHubAppConfig } from "./config";
import { publishFiles } from "./publish";

// The real GitHub client (work TDD, Client; FRD NFR-3, NFR-8): the App signs
// a JWT with its private key (RS256, node:crypto), exchanges it for an
// installation token per installation, and calls a handful of REST
// endpoints with fetch. Installation tokens are kept in memory for a few
// minutes at most and never stored or logged; the installer's user token is
// used once and dropped by the caller. Every failure becomes one plain
// message, so a GitHub outage never shows a GitHub error to members.

export const GITHUB_TIMEOUT_MS = 5000;
const API_VERSION = "2022-11-28";
const PER_PAGE = 100;
// Installations with more repositories than this are read up to it.
const MAX_PAGES = 30;
const TOKEN_REUSE_MS = 5 * 60 * 1000;

export const GITHUB_DOWN = "GitHub didn't answer. Try again.";

export class GitHubHttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

type Endpoints = { api: string; web: string };

// Production talks to GitHub. The end-to-end suite points the client at its
// stand-in (the same OAUTH_TEST_ISSUER as sign-in), so CI never calls GitHub.
function endpoints(): Endpoints {
  const issuer = env.OAUTH_TEST_ISSUER;
  if (issuer) {
    if (process.env.VERCEL_ENV === "production") throw new Error("OAUTH_TEST_ISSUER is not allowed in production.");
    const base = `${issuer.replace(/\/$/, "")}/github-app`;
    return { api: `${base}/api`, web: base };
  }
  return { api: "https://api.github.com", web: "https://github.com" };
}

// The App's JWT: issued a minute in the past for clock drift, valid 9 minutes.
export function appJwt(config: Pick<GitHubAppConfig, "appId" | "privateKey">, now = Date.now()): string {
  const seconds = Math.floor(now / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: config.appId })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(config.privateKey).toString("base64url");
  return `${unsigned}.${signature}`;
}

type RequestOptions = { method?: string; body?: unknown; token: string; scheme?: "Bearer" | "token" };

type RawUser = { login?: string; id?: number } | null | undefined;
const user = (raw: RawUser): GitHubUser | null => (raw && typeof raw.login === "string" && typeof raw.id === "number" ? { login: raw.login, id: raw.id } : null);
const firstLine = (text: string) => text.split(/\r?\n/, 1)[0]!.trim().slice(0, 256);

type RawInstallation = { id: number; account?: { login?: string; type?: string } | null; suspended_at?: string | null };
const installation = (raw: RawInstallation): GitHubInstallationInfo => ({
  installationId: raw.id,
  account: { login: raw.account?.login ?? "unknown", type: raw.account?.type === "Organization" ? "Organization" : "User" },
  suspended: Boolean(raw.suspended_at),
});

export class AppGitHubClient implements GitHubClient {
  private readonly tokens = new Map<number, { token: string; until: number; canWriteContents: boolean }>();

  constructor(private readonly config: GitHubAppConfig, private readonly urls: Endpoints = endpoints(), private readonly fetcher: typeof fetch = fetch) {}

  // One request with the timeout; JSON in and out. 404 and other HTTP
  // errors throw GitHubHttpError, network failures AppError.
  async request<T>(path: string, options: RequestOptions): Promise<T> {
    const url = path.startsWith("http") ? path : `${this.urls.api}${path}`;
    let response: Response;
    try {
      response = await this.fetcher(url, {
        method: options.method ?? "GET",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `${options.scheme ?? "Bearer"} ${options.token}`,
          "x-github-api-version": API_VERSION,
          "user-agent": "Commons",
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (error) {
      throw new AppError("SERVICE_UNAVAILABLE", GITHUB_DOWN, { cause: error instanceof Error ? error.name : "fetch" });
    }
    if (!response.ok) throw new GitHubHttpError(response.status, `GitHub answered ${response.status} for ${options.method ?? "GET"} ${path.split("?")[0]}`);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private async asApp<T>(path: string, method = "GET"): Promise<T> {
    return this.request<T>(path, { method, token: appJwt(this.config) });
  }

  // An installation token for this invocation (and a few minutes after).
  async installationToken(installationId: number): Promise<{ token: string; canWriteContents: boolean }> {
    const cached = this.tokens.get(installationId);
    if (cached && cached.until > Date.now()) return cached;
    const created = await this.asApp<{ token: string; permissions?: Record<string, string> }>(`/app/installations/${installationId}/access_tokens`, "POST");
    const entry = { token: created.token, until: Date.now() + TOKEN_REUSE_MS, canWriteContents: created.permissions?.contents === "write" };
    this.tokens.set(installationId, entry);
    return entry;
  }

  // A request as the installation (row 10's publishing uses it too).
  async asInstallation<T>(installationId: number, path: string, method = "GET", body?: unknown): Promise<T> {
    const { token } = await this.installationToken(installationId);
    return this.request<T>(path, { method, body, token, scheme: "token" });
  }

  // null for a missing item (deleted, or a repository the App cannot read).
  private async orNull<T>(load: () => Promise<T>): Promise<T | null> {
    try {
      return await load();
    } catch (error) {
      if (error instanceof GitHubHttpError && (error.status === 404 || error.status === 403 || error.status === 410 || error.status === 422)) return null;
      throw error;
    }
  }

  async appInstallations(): Promise<GitHubInstallationInfo[]> {
    const found: GitHubInstallationInfo[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const rows = await this.asApp<RawInstallation[]>(`/app/installations?per_page=${PER_PAGE}&page=${page}`);
      found.push(...rows.map(installation));
      if (rows.length < PER_PAGE) break;
    }
    return found;
  }

  async installationRepositories(installationId: number): Promise<GitHubRepo[]> {
    const { canWriteContents } = await this.installationToken(installationId);
    const found: GitHubRepo[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await this.asInstallation<{ repositories: { id: number; full_name: string; private: boolean; default_branch?: string | null }[] }>(
        installationId, `/installation/repositories?per_page=${PER_PAGE}&page=${page}`,
      );
      found.push(...body.repositories.map((repo) => ({ repoId: repo.id, fullName: repo.full_name, isPrivate: repo.private, defaultBranch: repo.default_branch ?? null, canWriteContents })));
      if (body.repositories.length < PER_PAGE) break;
    }
    return found;
  }

  async userInstallations(userToken: string): Promise<GitHubInstallationInfo[]> {
    const found: GitHubInstallationInfo[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await this.request<{ installations: RawInstallation[] }>(`/user/installations?per_page=${PER_PAGE}&page=${page}`, { token: userToken });
      found.push(...body.installations.map(installation));
      if (body.installations.length < PER_PAGE) break;
    }
    return found;
  }

  async exchangeCode(code: string): Promise<{ userToken: string }> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.urls.web}/login/oauth/access_token`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json", "user-agent": "Commons" },
        body: JSON.stringify({ client_id: this.config.clientId, client_secret: this.config.clientSecret, code }),
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (error) {
      throw new AppError("SERVICE_UNAVAILABLE", GITHUB_DOWN, { cause: error instanceof Error ? error.name : "fetch" });
    }
    const body = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string };
    if (!response.ok || !body.access_token) throw new GitHubHttpError(response.status, `GitHub refused the code (${body.error ?? response.status})`);
    return { userToken: body.access_token };
  }

  async getPull(installationId: number, repo: string, number: number): Promise<GitHubPull | null> {
    type Raw = {
      number: number; title: string; state: "open" | "closed"; draft?: boolean; merged?: boolean; merged_at: string | null; closed_at: string | null;
      merge_commit_sha: string | null; head: { ref: string }; requested_reviewers?: unknown[]; user: RawUser; html_url: string;
    };
    const raw = await this.orNull(() => this.asInstallation<Raw>(installationId, `/repos/${repo}/pulls/${number}`));
    if (!raw) return null;
    return {
      number: raw.number, title: raw.title, state: raw.state, draft: Boolean(raw.draft), merged: Boolean(raw.merged ?? raw.merged_at), mergedAt: raw.merged_at,
      closedAt: raw.closed_at, mergeCommitSha: raw.merge_commit_sha, headRef: raw.head.ref, requestedReviewers: raw.requested_reviewers?.length ?? 0,
      author: user(raw.user), url: raw.html_url,
    };
  }

  async getIssue(installationId: number, repo: string, number: number): Promise<GitHubIssue | null> {
    type Raw = { number: number; title: string; state: "open" | "closed"; closed_at: string | null; user: RawUser; html_url: string };
    const raw = await this.orNull(() => this.asInstallation<Raw>(installationId, `/repos/${repo}/issues/${number}`));
    if (!raw) return null;
    return { number: raw.number, title: raw.title, state: raw.state, closedAt: raw.closed_at, author: user(raw.user), url: raw.html_url };
  }

  async getCommit(installationId: number, repo: string, sha: string): Promise<GitHubCommit | null> {
    type Raw = { sha: string; commit: { message: string }; author: RawUser; html_url: string };
    const raw = await this.orNull(() => this.asInstallation<Raw>(installationId, `/repos/${repo}/commits/${sha}`));
    if (!raw) return null;
    return { sha: raw.sha, title: firstLine(raw.commit.message), author: user(raw.author), url: raw.html_url };
  }

  async pullsForCommit(installationId: number, repo: string, sha: string): Promise<number[]> {
    const rows = await this.orNull(() => this.asInstallation<{ number: number }[]>(installationId, `/repos/${repo}/commits/${sha}/pulls?per_page=${PER_PAGE}`));
    return (rows ?? []).map((row) => row.number);
  }

  async createComment(installationId: number, repo: string, issueNumber: number, body: string): Promise<{ id: number }> {
    const created = await this.asInstallation<{ id: number }>(installationId, `/repos/${repo}/issues/${issueNumber}/comments`, "POST", { body });
    return { id: created.id };
  }

  async updateComment(installationId: number, repo: string, commentId: number, body: string): Promise<void> {
    await this.asInstallation(installationId, `/repos/${repo}/issues/comments/${commentId}`, "PATCH", { body });
  }

  async publishFiles(installationId: number, repo: string, input: PublishFilesInput): Promise<PublishFilesResult> {
    return publishFiles(installationId, repo, input);
  }
}

let shared: { config: GitHubAppConfig; client: AppGitHubClient } | null = null;
const sameApp = (a: GitHubAppConfig, b: GitHubAppConfig) => a.appId === b.appId && a.privateKey === b.privateKey && a.clientId === b.clientId && a.clientSecret === b.clientSecret;

// The client for a configuration, made once per instance (so installation
// tokens are reused within it).
export function appClientFor(config: GitHubAppConfig): AppGitHubClient {
  if (!shared || !sameApp(shared.config, config)) shared = { config, client: new AppGitHubClient(config) };
  return shared.client;
}

// A request as an installation through the configured App (row 10's
// publishing uses it), or SERVICE_UNAVAILABLE when the App is not set up.
export async function installationRequest<T>(installationId: number, path: string, method = "GET", body?: unknown): Promise<T> {
  const config = githubAppConfig();
  if (!config) throw new AppError("SERVICE_UNAVAILABLE", "GitHub isn't set up on this server yet.");
  return appClientFor(config).asInstallation<T>(installationId, path, method, body);
}
