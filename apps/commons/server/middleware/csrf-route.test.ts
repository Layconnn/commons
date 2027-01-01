import { beforeEach, describe, expect, it, vi } from "vitest";

const sessions = vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://postgres:postgres@localhost:5432/my_platform_test";
  process.env.REDIS_URL ??= "redis://localhost:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
  return new Map<string, string>();
});
vi.mock("../cache/redis", () => ({ redis: { get: async (key: string) => sessions.get(key) ?? null } }));

import { GET } from "@/app/api/auth/csrf/route";

const userId = "ckv7z4v8m0000k8u7r4h4c9a1";
const signedIn = "session_token=s1; csrf_token=the-token";
const ask = (headers: Record<string, string>) => GET(new Request("https://commons.test/api/auth/csrf", { headers }));

describe("GET /api/auth/csrf", () => {
  beforeEach(() => {
    sessions.clear();
    sessions.set("auth:session:s1", JSON.stringify({ userId, sessionId: "sid-1" }));
  });

  it("gives a signed-in page its own token", async () => {
    const response = await ask({ cookie: signedIn, "sec-fetch-site": "same-origin" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ csrfToken: "the-token", userId });
  });

  it("answers a browser that does not send Sec-Fetch-Site", async () => {
    expect((await ask({ cookie: signedIn })).status).toBe(200);
  });

  it.each(["cross-site", "same-site", "none"])("refuses a %s request", async (site) => {
    const response = await ask({ cookie: signedIn, "sec-fetch-site": site });
    expect([response.status, await response.text()]).toEqual([403, ""]);
  });

  it.each([
    ["signed out", ""],
    ["the session has ended", "session_token=ended; csrf_token=the-token"],
    ["only the token cookie is left", "csrf_token=the-token"],
    ["the session has no token cookie", "session_token=s1"],
  ])("gives nothing when %s", async (_, cookie) => {
    const response = await ask({ cookie, "sec-fetch-site": "same-origin" });
    expect([response.status, await response.text()]).toEqual([204, ""]);
  });

  it("is never cached or shared with another site, and sets no cookie", async () => {
    const answers = [
      await ask({ cookie: signedIn, origin: "https://evil.test" }),
      await ask({ cookie: signedIn, "sec-fetch-site": "cross-site" }),
      await ask({}),
    ];
    for (const { headers } of answers) {
      expect(headers.get("cache-control")).toBe("no-store");
      expect([...headers.keys()].filter((name) => name.startsWith("access-control-") || name === "set-cookie")).toEqual([]);
    }
  });
});
