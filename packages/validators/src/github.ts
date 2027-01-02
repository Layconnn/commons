import { z } from "zod";

import type { MemberRef } from "./task";

const id = z.string().cuid();

// GitHub (work FRD, FR-47 to FR-55, FR-60): the App connection, links on
// tasks and decisions, and their state. Everything works without the App
// (FR-47): manual links save and show "Unknown".

export const GITHUB_LINK_KINDS = ["PULL_REQUEST", "ISSUE", "COMMIT"] as const;
export type GitHubLinkKindValue = (typeof GITHUB_LINK_KINDS)[number];
export const GITHUB_LINK_STATES = ["OPEN", "DRAFT", "MERGED", "CLOSED", "UNKNOWN"] as const;
export type GitHubLinkStateValue = (typeof GITHUB_LINK_STATES)[number];
export const GITHUB_LINKS_MAX = 50;
export const GITHUB_TITLE_MAX = 256;

// https://github.com/<owner>/<repo>/pull/<n>, /issues/<n> or /commit/<sha>
// (7 to 40 hex), with an optional trailing path, query or fragment (FR-53).
// lib/work/github-urls.ts parses it.
export const GITHUB_ITEM_URL_PATTERN = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}\/(?:pull\/[1-9]\d{0,8}|issues\/[1-9]\d{0,8}|commit\/[0-9a-fA-F]{7,40})(?:[/?#].*)?$/;

export const githubUrlSchema = z.string().trim().max(500).regex(GITHUB_ITEM_URL_PATTERN, "Paste a GitHub pull request, issue or commit link.");

export const githubStatusInputSchema = z.object({ workspaceId: id });
export const githubConnectUrlInputSchema = z.object({ workspaceId: id });
export const githubConnectionInputSchema = z.object({ workspaceId: id });
export const githubSetOptionsInputSchema = z.object({ workspaceId: id, connectionId: id, whyComments: z.boolean() });
export const githubDisconnectInputSchema = z.object({ workspaceId: id, connectionId: id });
export const githubRepositoriesInputSchema = z.object({ workspaceId: id });

// A link on a task or on a decision: exactly one target.
export const githubAddLinkInputSchema = z.object({
  workspaceId: id,
  taskId: id.optional(),
  decisionId: id.optional(),
  url: githubUrlSchema,
}).refine((value) => Boolean(value.taskId) !== Boolean(value.decisionId), { message: "Add the link to a task or a decision." });

export const githubLinkRefInputSchema = z.object({ workspaceId: id, linkId: id });
export const githubLinksForTaskInputSchema = z.object({ workspaceId: id, taskId: id });
export const githubLinksForDecisionInputSchema = z.object({ workspaceId: id, decisionId: id });

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

// FR-47: configured is false when the server has no GitHub App settings.
export type GitHubStatus = {
  configured: boolean;
  connections: { id: string; accountLogin: string; accountType: string; suspended: boolean; repositoryCount: number }[];
  canManage: boolean;
};

export type GitHubConnectionView = {
  id: string;
  accountLogin: string;
  accountType: string;
  suspended: boolean;
  whyComments: boolean;
  connectedBy: string;
  createdAt: Date;
  repositories: { id: string; repoId: string; fullName: string; isPrivate: boolean; canWriteContents: boolean }[];
  manageUrl: string;
  adr: { repoId: string | null; path: string; pullUrl: string | null; publishedAt: Date | null };
};

export type GitHubConnectionResult = { configured: boolean; connections: GitHubConnectionView[]; canManage: boolean };

export type GitHubRepositoryView = { repoId: string; fullName: string; isPrivate: boolean; canWriteContents: boolean; connectionId: string };

export type GitHubLinkView = {
  id: string;
  kind: GitHubLinkKindValue;
  origin: "WEBHOOK" | "MANUAL";
  repoFullName: string;
  number: number | null;
  sha: string | null;
  url: string;
  title: string | null;
  state: GitHubLinkStateValue;
  reviewRequested: boolean;
  closing: boolean;
  branch: string | null;
  // The member matched through their GitHub sign-in (FR-54), else the login.
  author: { login: string | null; member: MemberRef | null };
  mergedAt: Date | null;
  closedAt: Date | null;
  updatedAt: Date;
  viewer: { canRemove: boolean; canRefresh: boolean };
};

// "Connect GitHub" installs the App; "Use an existing installation" only
// authorizes it, for an App already installed on the account (TDD, Connect).
export type GitHubConnectUrl = { url: string; existingUrl: string };
