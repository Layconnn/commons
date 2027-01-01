// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createClient, LIMITS, parseRepository, readNotice, readRepository } from "./read-repository";

const answer = (body: unknown, init?: ResponseInit) => new Response(typeof body === "string" ? body : JSON.stringify(body), init);
const redirect = (location: string) => new Response(null, { status: 301, headers: { location } });
type Call = { url: string; method?: string; headers: Record<string, string>; body?: string };

function client(reply: (call: Call) => Response, token: string | null = "sign-in", limits = LIMITS) {
  const calls: Call[] = [];
  const send = vi.fn(async (url: string, init: RequestInit) => {
    const call = { url, method: init.method, headers: init.headers as Record<string, string>, body: init.body as string | undefined };
    calls.push(call);
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    return reply(call);
  });
  return { calls, client: createClient({ token, fetch: send as unknown as typeof fetch, limits }) };
}

describe("the client", () => {
  it("asks two hosts only, over https", async () => {
    const { client: it, calls } = client(() => answer({}));
    for (const url of ["https://example.com/a", "http://api.github.com/a", "https://api.github.com:8443/a", "https://api.github.com.example.com/", "https://me:x@api.github.com/", "file:///etc/passwd"]) {
      await expect(it.get(url)).rejects.toThrow("may read");
    }
    expect(calls).toEqual([]);
  });

  it("sends the sign-in to GitHub and never to npm", async () => {
    const { client: it, calls } = client(() => answer({}));
    await it.json("https://api.github.com/repos/a/b");
    await it.json("https://registry.npmjs.org/a");
    expect(calls.map((call) => "Authorization" in call.headers)).toEqual([true, false]);
  });

  it("follows a redirect on the same host, twice at most, and none to another", async () => {
    const same = client((call) => (call.url.endsWith("/old") ? redirect("/new") : answer({ ok: 1 })));
    expect(await same.client.json("https://api.github.com/old")).toEqual({ ok: 1 });
    const other = client(() => redirect("https://registry.npmjs.org/a"));
    expect(await other.client.json("https://api.github.com/old")).toBeNull();
    expect(other.calls).toHaveLength(1);
    const loop = client(() => redirect("/again"));
    expect(await loop.client.json("https://api.github.com/old")).toBeNull();
    expect(loop.calls).toHaveLength(3);
  });

  it("tries a dropped connection once more, then says so", async () => {
    let drops = 1;
    const reply = () => {
      if (drops-- > 0) throw new TypeError("fetch failed");
      return answer({ ok: 1 });
    };
    expect(await client(reply).client.json("https://api.github.com/a")).toEqual({ ok: 1 });
    drops = 5;
    const down = client(reply);
    await expect(down.client.json("https://api.github.com/a")).rejects.toThrow("api.github.com could not be reached");
    expect(down.calls).toHaveLength(2);
  });

  it("stops at the size limit", async () => {
    const { client: it } = client(() => answer("x".repeat(200)), null, { ...LIMITS, responseBytes: 100 });
    await expect(it.json("https://api.github.com/a")).rejects.toThrow("larger");
  });
});

describe("reading a repository", () => {
  const sha = "a".repeat(40);
  const blob = (n: number) => String(n).padStart(40, "0");
  const files = [
    { path: "docs/adr/0001-a.md", type: "blob", mode: "100644", sha: blob(1), size: 10 },
    { path: "package.json", type: "blob", mode: "100644", sha: blob(2), size: 10 },
    { path: "src/index.ts", type: "blob", mode: "100644", sha: blob(3), size: 10 },
    { path: "adr/link.md", type: "blob", mode: "120000", sha: blob(4), size: 10 },
    { path: "adr/large.md", type: "blob", mode: "100644", sha: blob(5), size: LIMITS.fileBytes + 1 },
  ];
  const texts: Record<string, string> = { [blob(1)]: "We use https://github.com/some/tool.", [blob(2)]: '{"dependencies":{"old":"^1.0.0"}}' };

  function reply(call: Call): Response {
    const { pathname, hostname } = new URL(call.url);
    if (hostname === "registry.npmjs.org") return pathname === "/old/latest" ? answer({ repository: { url: "git+https://github.com/some/old.git" } }) : answer({ versions: { "1.0.0": { deprecated: "gone" }, "1.0.1": {} } });
    if (pathname === "/repos/me/mine") return answer({ private: false, full_name: "me/mine", default_branch: "main" });
    if (pathname === "/repos/me/secret") return answer({ private: true, full_name: "me/secret", default_branch: "main" });
    if (pathname.includes("/commits/")) return answer({ sha });
    if (pathname.includes("/git/trees/")) return answer({ truncated: true, tree: files });
    if (pathname.endsWith("/readme")) return answer({ content: Buffer.from("# Tool\n\nThis project is **no longer maintained**.").toString("base64") });
    if (pathname === "/graphql") {
      const { query, variables } = JSON.parse(call.body as string) as { query: string; variables: Record<string, string> };
      if (query.includes("isArchived")) return answer({ data: Object.fromEntries(Object.keys(variables).filter((key) => key.startsWith("a")).map((key) => [`r${key.slice(1)}`, { isArchived: variables[`b${key.slice(1)}`] === "tool" }])) });
      return answer({ data: { repository: Object.fromEntries(Object.entries(variables).filter(([key]) => /^o\d/.test(key)).map(([key, id]) => [`f${key.slice(1)}`, { text: texts[id], isTruncated: false }])) } });
    }
    return answer({}, { status: 404 });
  }

  it("reads records and manifests, and what was said about what they name", async () => {
    const { client: it, calls } = client(reply);
    const reading = await readRepository(it, { owner: "me", name: "mine" });
    expect(reading.files.map((file) => file.path)).toEqual(["docs/adr/0001-a.md", "package.json"]);
    expect(reading.upstream["npm:old"]?.releases).toEqual([{ version: "1.0.0", deprecated: true }, { version: "1.0.1", deprecated: false }]);
    expect(reading.upstream["github:some/tool"]).toEqual({ archived: true, notice: "This project is **no longer maintained**.", moved: false });
    expect(reading.notes).toEqual(["GitHub gave only part of the file list: some files were not read.", "1 files were too large and were not read."]);
    expect(calls.every((call) => call.method === "GET" || (call.url === "https://api.github.com/graphql" && !(call.body as string).includes("mutation")))).toBe(true);
  });

  it("refuses a private repository before it reads a file", async () => {
    const { client: it, calls } = client(reply);
    await expect(readRepository(it, { owner: "me", name: "secret" })).rejects.toThrow("private");
    expect(calls).toHaveLength(1);
  });
});

it("takes owner/repo and nothing else", () => {
  expect(parseRepository("a-b/c.d_e")).toEqual({ owner: "a-b", name: "c.d_e" });
  for (const text of ["a", "a/b/c", "https://github.com/a/b", "a/..", "-a/b", "a/b?x", "a/b\n", ""]) expect(parseRepository(text)).toBeNull();
});

it("tells an end from a move", () => {
  expect(readNotice("# A\n\nDevelopment has been moved to B. This project is discontinued.")).toEqual({ notice: "Development has been moved to B. This project is discontinued.", moved: false });
  expect(readNotice("# A\n\nThis project has moved to https://codeberg.org/a/a")).toEqual({ notice: null, moved: true });
  expect(readNotice("# A\n\nA small library.")).toEqual({ notice: null, moved: false });
});
