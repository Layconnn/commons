import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ list: { entries: [] as unknown[] } }));
vi.mock("@/server/premises/list", () => ({ premiseList: async () => mocks.list }));

import { GET } from "@/app/api/premises/match/route";

const ask = (headers: Record<string, string> = {}) => GET(new Request("https://commons.test/api/premises/match", { headers }));

describe("the list of premises that forms match against", () => {
  beforeEach(() => { mocks.list = { entries: [{ number: 60 }] }; });

  it("is public, asked for again each time, and answers 304 while it is the same", async () => {
    const first = await ask();
    expect(await first.json()).toEqual({ entries: [{ number: 60 }] });
    expect(first.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    const etag = first.headers.get("etag")!;
    const same = await ask({ "if-none-match": `W/${etag}` });
    expect([same.status, await same.text(), same.headers.get("etag")]).toEqual([304, "", etag]);
    mocks.list = { entries: [{ number: 60 }, { number: 61 }] };
    expect((await ask({ "if-none-match": etag })).status).toBe(200);
  });
});
