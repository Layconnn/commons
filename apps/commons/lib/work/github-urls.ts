import { GITHUB_ITEM_URL_PATTERN } from "@repo/validators/github";

// GitHub pull request, issue and commit URLs (work FRD, FR-53, FR-57):
// what manual links and "Why is this here?" accept. Pure and server-safe.

export type GitHubItemRef =
  | { kind: "PULL_REQUEST" | "ISSUE"; owner: string; repo: string; repoFullName: string; number: number; sha: null; url: string }
  | { kind: "COMMIT"; owner: string; repo: string; repoFullName: string; number: null; sha: string; url: string };

const SHA = /^[0-9a-f]{7,40}$/i;

// A commit SHA or a prefix of one: 7 to 40 hex characters.
export function isSha(text: string): boolean {
  return SHA.test(text.trim());
}

// The parts of a GitHub URL, or null. The repository is lower-cased for
// matching (links store it that way); the canonical URL drops any extra path.
export function parseGitHubUrl(text: string): GitHubItemRef | null {
  const input = text.trim();
  if (!GITHUB_ITEM_URL_PATTERN.test(input)) return null;
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(pull|issues|commit)\/([^/?#]+)/.exec(input);
  if (!match) return null;
  const owner = match[1]!;
  const repo = match[2]!.replace(/\.git$/i, "");
  const repoFullName = `${owner}/${repo}`.toLowerCase();
  const segment = match[3]!;
  const value = match[4]!;
  if (segment === "commit") {
    if (!SHA.test(value)) return null;
    const sha = value.toLowerCase();
    return { kind: "COMMIT", owner, repo, repoFullName, number: null, sha, url: `https://github.com/${owner}/${repo}/commit/${sha}` };
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const kind = segment === "pull" ? "PULL_REQUEST" : "ISSUE";
  return { kind, owner, repo, repoFullName, number, sha: null, url: `https://github.com/${owner}/${repo}/${segment}/${number}` };
}

// How a link reads without its title (FR-53): "owner/repo#12" or a short SHA.
export function githubRefLabel(ref: { repoFullName: string; number: number | null; sha: string | null }): string {
  if (ref.number !== null) return `${ref.repoFullName}#${ref.number}`;
  return `${ref.repoFullName}@${(ref.sha ?? "").slice(0, 7)}`;
}
