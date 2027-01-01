import { beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for the server: the cookie's token and account, and every request
// that reached it. Each call in a batch is refused unless the header matches.
const server = { token: "current" as string | null, userId: "ada", tokenRequests: 0, sent: [] as Array<string | null> };
const refusedCall = { error: { json: { message: "Invalid CSRF token.", data: { code: "FORBIDDEN", csrfRefused: true } } } };
const ranCall = { result: { data: { json: "saved" } } };
let reply: (token: string | null) => Response;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const save = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
const URL = "/api/trpc/profile.update?batch=1";

let csrf: typeof import("./csrf");

beforeEach(async () => {
  sessionStorage.clear();
  Object.assign(server, { token: "current", userId: "ada", tokenRequests: 0, sent: [] });
  reply = (token) => token === server.token ? json(200, [ranCall]) : json(403, [refusedCall]);
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    // The cookies go with the request; the answer comes later.
    const { token: cookie, userId } = server;
    await Promise.resolve();
    if (input === "/api/auth/csrf") {
      server.tokenRequests += 1;
      return cookie ? json(200, { csrfToken: cookie, userId }) : new Response(null, { status: 204 });
    }
    const token = new Headers(init?.headers).get("x-csrf-token");
    server.sent.push(token);
    return reply(token);
  }));
  vi.resetModules();
  csrf = await import("./csrf");
});

describe("csrfFetch", () => {
  it("leaves queries alone", async () => {
    await csrf.csrfFetch("/api/trpc/auth.me", { method: "GET" });
    expect(server).toMatchObject({ tokenRequests: 0, sent: [null] });
  });

  it("gets the token before the first change of a tab that has none", async () => {
    expect((await csrf.csrfFetch(URL, save)).status).toBe(200);
    expect(server).toMatchObject({ tokenRequests: 1, sent: ["current"] });
    await csrf.csrfFetch(URL, save);
    expect(server).toMatchObject({ tokenRequests: 1, sent: ["current", "current"] });
  });

  it("asks once for changes made at the same time", async () => {
    const all = await Promise.all([1, 2, 3].map(() => csrf.csrfFetch(URL, save)));
    expect(all.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(server.tokenRequests).toBe(1);
  });

  it("repeats a change refused for an old token, once, with the same request", async () => {
    csrf.storeCsrfToken("old");
    expect((await csrf.csrfFetch(URL, { ...save, body: "draft" })).status).toBe(200);
    expect(server).toMatchObject({ tokenRequests: 1, sent: ["old", "current"] });
    const bodies = vi.mocked(fetch).mock.calls.filter(([input]) => input === URL).map(([, init]) => init?.body);
    expect(bodies).toEqual(["draft", "draft"]);
    expect(csrf.readCsrfToken()).toBe("current");
  });

  it("shares one new token between changes refused at the same time", async () => {
    csrf.storeCsrfToken("old");
    const all = await Promise.all([1, 2, 3].map(() => csrf.csrfFetch(URL, save)));
    expect(all.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(server.tokenRequests).toBe(1);
  });

  it("gives up after one repeat, and leaves the answer readable", async () => {
    csrf.storeCsrfToken("old");
    reply = () => json(403, [refusedCall]);
    const response = await csrf.csrfFetch(URL, save);
    expect(await response.json()).toEqual([refusedCall]);
    expect(server.sent).toEqual(["old", "current"]);
  });

  it("does not repeat when the current token was the one refused", async () => {
    csrf.storeCsrfToken("current");
    reply = () => json(403, [refusedCall]);
    await csrf.csrfFetch(URL, save);
    expect(server.sent).toEqual(["current"]);
  });

  it.each([
    ["one call ran", 207, [refusedCall, ranCall]],
    ["one call was refused for something else", 403, [refusedCall, { error: { json: { data: { code: "FORBIDDEN", csrfRefused: false } } } }]],
    ["the refusal is not about the token", 403, [{ error: { json: { data: { code: "FORBIDDEN", csrfRefused: false } } } }]],
    ["the batch is empty", 403, []],
  ])("never repeats a batch when %s", async (_, status, body) => {
    csrf.storeCsrfToken("old");
    reply = () => json(status, body);
    const response = await csrf.csrfFetch(URL, save);
    expect(await response.json()).toEqual(body);
    expect(server).toMatchObject({ tokenRequests: 0, sent: ["old"] });
  });

  it("never repeats a request that failed on the way", async () => {
    csrf.storeCsrfToken("old");
    reply = () => { throw new TypeError("Failed to fetch"); };
    await expect(csrf.csrfFetch(URL, save)).rejects.toThrow("Failed to fetch");
    expect(server.sent).toEqual(["old"]);
  });

  it("sends a signed-out change, such as signing in, without a token", async () => {
    server.token = null;
    await csrf.csrfFetch(URL, save);
    expect(server.sent[0]).toBeNull();
    expect(csrf.readCsrfToken()).toBeNull();
  });

  it("still sends the change when the token cannot be fetched", async () => {
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (input === "/api/auth/csrf") throw new TypeError("Failed to fetch");
      return real(input, init);
    });
    expect((await csrf.csrfFetch(URL, save)).status).toBe(403);
    expect(server.sent).toEqual([null]);
  });

  it("does not bring back a token after signing out", async () => {
    const waiting = csrf.csrfFetch(URL, save);
    server.token = null;
    csrf.clearCsrfToken();
    await waiting;
    expect(csrf.readCsrfToken()).toBeNull();
  });

  it("does not replace the token of a sign-in with an earlier answer", async () => {
    const waiting = csrf.csrfFetch(URL, save);
    csrf.storeCsrfToken("from-sign-in");
    await waiting;
    expect(server.sent[0]).toBe("from-sign-in");
  });

  it("does not save as another account than the one the tab shows", async () => {
    csrf.storeCsrfToken("old");
    csrf.rememberAccount("ada");
    csrf.rememberAccount("ben");
    server.userId = "ben";
    await expect(csrf.csrfFetch(URL, save)).rejects.toThrow("different account");
    expect(server.sent).toEqual(["old"]);
    expect(csrf.readCsrfToken()).toBe("old");

    // Signing in here makes the tab that account's.
    csrf.storeCsrfToken("old");
    csrf.rememberAccount("ben");
    expect((await csrf.csrfFetch(URL, save)).status).toBe(200);
  });
});
