// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("./app-client", () => ({ installationRequest: vi.fn() }));

import { AppError } from "../errors/app-error";
import { publishWith, type InstallationRequest } from "./publish";

// Publishing through the Git Data API (work TDD, Client; FRD FR-75): one
// tree on the base commit's tree, one commit, the branch created or
// force-updated, and the open pull request reused or one opened.

class HttpError extends Error {
  constructor(public readonly status: number) {
    super(`HTTP ${status}`);
  }
}

type Call = { path: string; method: string; body?: unknown };

function fakeGitHub(options: { branchExists?: boolean; openPull?: boolean; refuseWrites?: boolean } = {}) {
  const calls: Call[] = [];
  const request: InstallationRequest = async <T,>(path: string, method = "GET", body?: unknown): Promise<T> => {
    calls.push({ path, method, body });
    const answer = (value: unknown) => value as T;
    if (options.refuseWrites && method !== "GET") throw new HttpError(403);
    if (method === "GET" && path === "/repos/acme/app") return answer({ default_branch: "main" });
    if (method === "GET" && path === "/repos/acme/app/git/ref/heads/main") return answer({ object: { sha: "base-sha" } });
    if (method === "GET" && path === "/repos/acme/app/git/commits/base-sha") return answer({ tree: { sha: "base-tree" } });
    if (method === "GET" && path === "/repos/acme/app/git/ref/heads/commons/adrs") {
      if (!options.branchExists) throw new HttpError(404);
      return answer({ object: { sha: "old-sha" } });
    }
    if (method === "POST" && path === "/repos/acme/app/git/trees") return answer({ sha: "new-tree" });
    if (method === "POST" && path === "/repos/acme/app/git/commits") return answer({ sha: "new-commit" });
    if (path.startsWith("/repos/acme/app/git/refs")) return answer({});
    if (method === "GET" && path.startsWith("/repos/acme/app/pulls?")) return answer(options.openPull ? [{ number: 5, html_url: "https://github.com/acme/app/pull/5" }] : []);
    if (method === "POST" && path === "/repos/acme/app/pulls") return answer({ number: 6, html_url: "https://github.com/acme/app/pull/6" });
    throw new Error(`Unexpected ${method} ${path}`);
  };
  return { calls, request };
}

const input = {
  branch: "commons/adrs",
  base: "",
  path: "docs/adr/",
  files: [{ name: "0001-use-postgres.md", content: "# 1. Use Postgres\n" }, { name: "README.md", content: "# Index\n" }],
  message: "Update architecture decision records from Commons",
  title: "Update architecture decision records from Commons",
  body: "Exported.",
};

describe("publishWith", () => {
  it("writes the files under the folder only, on the base commit, creates the branch and opens a pull request", async () => {
    const github = fakeGitHub();
    const result = await publishWith(github.request, "acme/app", input);
    expect(result).toEqual({ pullUrl: "https://github.com/acme/app/pull/6", pullNumber: 6, createdPull: true, commitSha: "new-commit" });
    const tree = github.calls.find((call) => call.path.endsWith("/git/trees"))!;
    expect(tree.body).toEqual({
      base_tree: "base-tree",
      tree: [
        { path: "docs/adr/0001-use-postgres.md", mode: "100644", type: "blob", content: "# 1. Use Postgres\n" },
        { path: "docs/adr/README.md", mode: "100644", type: "blob", content: "# Index\n" },
      ],
    });
    expect(github.calls.find((call) => call.path.endsWith("/git/commits") && call.method === "POST")!.body).toMatchObject({ tree: "new-tree", parents: ["base-sha"] });
    expect(github.calls.find((call) => call.path === "/repos/acme/app/git/refs")!.body).toEqual({ ref: "refs/heads/commons/adrs", sha: "new-commit" });
    expect(github.calls.find((call) => call.path === "/repos/acme/app/pulls" && call.method === "POST")!.body).toMatchObject({ head: "commons/adrs", base: "main" });
    expect(github.calls.filter((call) => call.method !== "GET")).toHaveLength(4);
  });

  it("force-updates an existing branch and reuses the open pull request", async () => {
    const github = fakeGitHub({ branchExists: true, openPull: true });
    const result = await publishWith(github.request, "acme/app", { ...input, base: "main" });
    expect(result).toMatchObject({ pullUrl: "https://github.com/acme/app/pull/5", createdPull: false });
    expect(github.calls.find((call) => call.method === "PATCH")).toEqual({ path: "/repos/acme/app/git/refs/heads/commons/adrs", method: "PATCH", body: { sha: "new-commit", force: true } });
    expect(github.calls.some((call) => call.path === "/repos/acme/app/pulls" && call.method === "POST")).toBe(false);
    expect(github.calls.some((call) => call.path === "/repos/acme/app")).toBe(false);
    expect(decodeURIComponent(github.calls.find((call) => call.path.startsWith("/repos/acme/app/pulls?"))!.path)).toContain("head=acme:commons/adrs");
  });

  it("explains a refused write as missing permission", async () => {
    const github = fakeGitHub({ refuseWrites: true });
    await expect(publishWith(github.request, "acme/app", input)).rejects.toSatisfy((error: unknown) => error instanceof AppError && error.code === "FORBIDDEN");
  });
});
