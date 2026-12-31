import { appClientFor } from "./app-client";
import { githubAppConfig } from "./config";

// The GitHub client (work TDD, GitHub integration; FRD NFR-3, NFR-12): the
// handful of REST calls Commons makes as the GitHub App. Row 7 implements it
// with fetch and node:crypto (server/github/app-client.ts); tests use the
// fake (server/github/fake-client.ts). Installation tokens live for one
// invocation and are never stored or logged; the installer's user token is
// used once while connecting and dropped.

export type GitHubAccount = { login: string; type: "User" | "Organization" };

export type GitHubInstallationInfo = {
  installationId: number;
  account: GitHubAccount;
  suspended: boolean;
};

export type GitHubRepo = {
  repoId: number;
  // owner/name, as GitHub spells it (links store it lower-cased).
  fullName: string;
  isPrivate: boolean;
  defaultBranch: string | null;
  canWriteContents: boolean;
};

export type GitHubUser = { login: string; id: number };

export type GitHubPull = {
  number: number;
  title: string;
  state: "open" | "closed";
  draft: boolean;
  merged: boolean;
  mergedAt: string | null;
  closedAt: string | null;
  mergeCommitSha: string | null;
  headRef: string;
  requestedReviewers: number;
  author: GitHubUser | null;
  url: string;
};

export type GitHubIssue = {
  number: number;
  title: string;
  state: "open" | "closed";
  closedAt: string | null;
  author: GitHubUser | null;
  url: string;
};

export type GitHubCommit = {
  sha: string;
  // First line only (NFR-3).
  title: string;
  author: GitHubUser | null;
  url: string;
};

export type PublishFilesInput = {
  // The branch Commons owns (commons/adrs) and the base it starts from.
  branch: string;
  base: string;
  // The folder every file goes under; nothing outside it changes.
  path: string;
  files: { name: string; content: string }[];
  message: string;
  title: string;
  body: string;
};

export type PublishFilesResult = { pullUrl: string; pullNumber: number; createdPull: boolean; commitSha: string };

export interface GitHubClient {
  // Installations of the App (as the App).
  appInstallations(): Promise<GitHubInstallationInfo[]>;
  // Repositories one installation can reach, every page.
  installationRepositories(installationId: number): Promise<GitHubRepo[]>;
  // Installations the installer's user token can access (FR-48).
  userInstallations(userToken: string): Promise<GitHubInstallationInfo[]>;
  // The setup route's code for the installer's user token.
  exchangeCode(code: string): Promise<{ userToken: string }>;
  getPull(installationId: number, repo: string, number: number): Promise<GitHubPull | null>;
  getIssue(installationId: number, repo: string, number: number): Promise<GitHubIssue | null>;
  getCommit(installationId: number, repo: string, sha: string): Promise<GitHubCommit | null>;
  // Pull requests that contain a commit (FR-58).
  pullsForCommit(installationId: number, repo: string, sha: string): Promise<number[]>;
  createComment(installationId: number, repo: string, issueNumber: number, body: string): Promise<{ id: number }>;
  updateComment(installationId: number, repo: string, commentId: number, body: string): Promise<void>;
  // One commit on a branch and an open pull request for it (FR-75).
  publishFiles(installationId: number, repo: string, input: PublishFilesInput): Promise<PublishFilesResult>;
}

let override: GitHubClient | null = null;
let real: GitHubClient | null = null;

// Tests (and only tests) swap in the fake; null restores the real client.
export function setGitHubClientForTests(client: GitHubClient | null) {
  override = client;
}

// Replaces the real client (server/github/app-client.ts) for this process.
export function registerGitHubClient(client: GitHubClient) {
  real = client;
}

// The client to use, or null when the App is not configured (FR-47): every
// caller then falls back to what it can do without GitHub.
export function getGitHubClient(): GitHubClient | null {
  if (override) return override;
  const config = githubAppConfig();
  if (!config) return null;
  return real ?? appClientFor(config);
}
