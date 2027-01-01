import { AppError } from "../errors/app-error";
import { installationRequest } from "./app-client";
import type { PublishFilesInput, PublishFilesResult } from "./client";

// Publishing ADRs to a repository (work FRD, FR-75; TDD, Client): with the
// Git Data API and an installation token, get the base branch's commit,
// create a tree with the files inline under input.path (base_tree is the
// base commit's tree, so files outside the folder stay), create a commit,
// create or force-update refs/heads/<branch>, then find the open pull
// request from that branch or open one. The real client's publishFiles
// delegates here; requests go through row 7's installation token helper.

// One REST call as the installation: JSON in and out; HTTP errors carry
// their status (server/github/app-client.ts GitHubHttpError).
export type InstallationRequest = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

export const PUBLISH_PERMISSION_MISSING = "The Commons GitHub App can't write to this repository.";

const statusOf = (error: unknown) => (error && typeof error === "object" && "status" in error && typeof error.status === "number" ? error.status : null);

// Each path segment encoded, slashes kept (branch names like commons/adrs).
const refPath = (ref: string) => ref.split("/").map(encodeURIComponent).join("/");

async function orNull<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    if (statusOf(error) === 404) return null;
    throw error;
  }
}

// Writes refused for missing permissions (403, or 404 on a repository the
// App can read but not write) become one message the caller can explain.
async function writing<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const status = statusOf(error);
    if (status === 403 || status === 404) throw new AppError("FORBIDDEN", PUBLISH_PERMISSION_MISSING);
    throw error;
  }
}

export async function publishWith(request: InstallationRequest, repo: string, input: PublishFilesInput): Promise<PublishFilesResult> {
  const [owner] = repo.split("/");
  const base = input.base || (await request<{ default_branch: string }>(`/repos/${repo}`)).default_branch;
  const baseRef = await request<{ object: { sha: string } }>(`/repos/${repo}/git/ref/heads/${refPath(base)}`);
  const baseCommit = await request<{ tree: { sha: string } }>(`/repos/${repo}/git/commits/${baseRef.object.sha}`);
  const folder = input.path.replace(/^\/+|\/+$/g, "");
  const tree = await writing(() => request<{ sha: string }>(`/repos/${repo}/git/trees`, "POST", {
    base_tree: baseCommit.tree.sha,
    tree: input.files.map((file) => ({ path: `${folder}/${file.name}`, mode: "100644", type: "blob", content: file.content })),
  }));
  const commit = await writing(() => request<{ sha: string }>(`/repos/${repo}/git/commits`, "POST", { message: input.message, tree: tree.sha, parents: [baseRef.object.sha] }));
  const existing = await orNull(() => request<{ object: { sha: string } }>(`/repos/${repo}/git/ref/heads/${refPath(input.branch)}`));
  if (existing) await writing(() => request(`/repos/${repo}/git/refs/heads/${refPath(input.branch)}`, "PATCH", { sha: commit.sha, force: true }));
  else await writing(() => request(`/repos/${repo}/git/refs`, "POST", { ref: `refs/heads/${input.branch}`, sha: commit.sha }));

  type Pull = { number: number; html_url: string };
  const open = await request<Pull[]>(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${input.branch}`)}&base=${encodeURIComponent(base)}&per_page=1`);
  if (open[0]) return { pullUrl: open[0].html_url, pullNumber: open[0].number, createdPull: false, commitSha: commit.sha };
  const created = await writing(() => request<Pull>(`/repos/${repo}/pulls`, "POST", { title: input.title, head: input.branch, base, body: input.body, maintainer_can_modify: false }));
  return { pullUrl: created.html_url, pullNumber: created.number, createdPull: true, commitSha: commit.sha };
}

export async function publishFiles(installationId: number, repo: string, input: PublishFilesInput): Promise<PublishFilesResult> {
  return publishWith((path, method, body) => installationRequest(installationId, path, method, body), repo, input);
}
