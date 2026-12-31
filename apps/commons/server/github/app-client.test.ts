// @vitest-environment node
import { createPublicKey, createVerify, generateKeyPairSync, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("../env", () => ({ env: {} }));
vi.mock("./publish", () => ({ publishFiles: vi.fn() }));

import { AppGitHubClient, appJwt, GITHUB_DOWN } from "./app-client";

// The real GitHub client (work TDD, Client; FRD NFR-3): the App's RS256 JWT,
// installation tokens, the REST calls Commons makes, and plain errors. fetch
// is replaced, so nothing reaches GitHub.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const config = { appId: "12345", slug: "commons-test", clientId: "Iv1.test", clientSecret: "client-secret", privateKey, webhookSecret: randomBytes(24).toString("hex") };
const urls = { api: "https://api.github.test", web: "https://github.test" };

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fakeFetch(routes: Record<string, (call: Call) => { status?: number; body?: unknown }>) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = { url: String(input), method: init?.method ?? "GET", headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const route = Object.entries(routes).find(([key]) => `${call.method} ${call.url}`.startsWith(key));
    if (!route) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    const answer = route[1](call);
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status ?? 200 });
  });
  return { fetcher: fetcher as unknown as typeof fetch, calls };
}

const token = { "POST https://api.github.test/app/installations/42/access_tokens": () => ({ status: 201, body: { token: "ghs_installation", permissions: { contents: "write", pull_requests: "write" } } }) };

describe("GitHub app client", () => {
  it("signs the App JWT with RS256: issued a minute early, valid nine minutes", () => {
    const now = Date.UTC(2027, 0, 2, 10, 0, 0);
    const jwt = appJwt(config, now);
    const [header, payload, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(payload!, "base64url").toString())).toEqual({ iat: now / 1000 - 60, exp: now / 1000 + 540, iss: "12345" });
    const verified = createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(createPublicKey(privateKey), Buffer.from(signature!, "base64url"));
    expect(verified).toBe(true);
  });

  it("reads a pull request with an installation token reused within the invocation", async () => {
    const { fetcher, calls } = fakeFetch({
      ...token,
      "GET https://api.github.test/repos/acme/web/pulls/7": () => ({
        body: {
          number: 7, title: "COM-1 Add search", state: "open", draft: false, merged: false, merged_at: null, closed_at: null, merge_commit_sha: null,
          head: { ref: "com-1-search" }, requested_reviewers: [{ id: 1 }], user: { login: "ada", id: 99 }, html_url: "https://github.com/acme/web/pull/7",
        },
      }),
    });
    const client = new AppGitHubClient(config, urls, fetcher);
    const pull = await client.getPull(42, "acme/web", 7);
    await client.getPull(42, "acme/web", 7);
    expect(pull).toMatchObject({ number: 7, state: "open", headRef: "com-1-search", requestedReviewers: 1, author: { login: "ada", id: 99 } });
    expect(calls.filter((call) => call.url.endsWith("/access_tokens"))).toHaveLength(1);
    const read = calls.find((call) => call.url.endsWith("/pulls/7"))!;
    expect(read.headers.authorization).toBe("token ghs_installation");
    expect(read.headers["x-github-api-version"]).toBe("2022-11-28");
    expect(read.headers["user-agent"]).toBe("Commons");
    expect(calls[0]!.headers.authorization).toMatch(/^Bearer ey/);
  });

  it("answers null for items it cannot see, and lists repositories with write access", async () => {
    const { fetcher } = fakeFetch({
      ...token,
      "GET https://api.github.test/installation/repositories": () => ({ body: { repositories: [{ id: 1, full_name: "Acme/Web", private: true, default_branch: "main" }] } }),
    });
    const client = new AppGitHubClient(config, urls, fetcher);
    expect(await client.getIssue(42, "acme/web", 3)).toBeNull();
    expect(await client.getCommit(42, "acme/web", "abcdef1")).toBeNull();
    expect(await client.installationRepositories(42)).toEqual([{ repoId: 1, fullName: "Acme/Web", isPrivate: true, defaultBranch: "main", canWriteContents: true }]);
  });

  it("exchanges the setup code once and lists the user's installations", async () => {
    const { fetcher, calls } = fakeFetch({
      "POST https://github.test/login/oauth/access_token": () => ({ body: { access_token: "ghu_user" } }),
      "GET https://api.github.test/user/installations": () => ({ body: { installations: [{ id: 42, account: { login: "acme", type: "Organization" }, suspended_at: null }] } }),
    });
    const client = new AppGitHubClient(config, urls, fetcher);
    const { userToken } = await client.exchangeCode("code-1");
    expect(calls[0]!.body).toEqual({ client_id: "Iv1.test", client_secret: "client-secret", code: "code-1" });
    expect(await client.userInstallations(userToken)).toEqual([{ installationId: 42, account: { login: "acme", type: "Organization" }, suspended: false }]);
    expect(calls[1]!.headers.authorization).toBe("Bearer ghu_user");
  });

  it("refuses a bad code and turns an unreachable GitHub into one plain message", async () => {
    const refused = fakeFetch({ "POST https://github.test/login/oauth/access_token": () => ({ body: { error: "bad_verification_code" } }) });
    await expect(new AppGitHubClient(config, urls, refused.fetcher).exchangeCode("stale")).rejects.toThrow(/refused the code/);
    const down = vi.fn(async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    await expect(new AppGitHubClient(config, urls, down).getPull(42, "acme/web", 1)).rejects.toThrow(GITHUB_DOWN);
  });
});
