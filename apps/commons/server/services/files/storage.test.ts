// @vitest-environment node
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../env", () => ({ env: {} }));

import { createLocalStorage, createR2Storage, UPLOAD_PART_BYTES } from "./storage";

// Storing a file while it is built (H7 FR-74): one request when it is small,
// equal parts when it is large, and nothing left behind when it fails.
const KEY = "exports/ws1/export1.zip";
async function* bytes(total: number, size = 1_000_000) {
  for (let left = total; left > 0; left -= size) yield new Uint8Array(Math.min(size, left)).fill(7);
}
async function* broken() {
  yield* bytes(UPLOAD_PART_BYTES + 10);
  throw new Error("too slow");
}

describe("R2", () => {
  const calls: { method: string; query: string; size: number; body: string }[] = [];
  const storage = createR2Storage({ accountId: "acc", accessKeyId: "id", secretAccessKey: "not-a-secret", bucket: "files" });
  let finish = "<CompleteMultipartUploadResult/>";
  beforeEach(() => {
    calls.length = 0;
    finish = "<CompleteMultipartUploadResult/>";
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const body = Buffer.from(await request.arrayBuffer());
      calls.push({ method: request.method, query: url.search, size: body.byteLength, body: body.byteLength < 1_000 ? body.toString() : "" });
      if (url.searchParams.has("uploads")) return new Response("<R><UploadId>up1</UploadId></R>");
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      if (request.method === "POST") return new Response(finish);
      return new Response(null, { headers: { etag: `"e${url.searchParams.get("partNumber")}"` } });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends a small file at once", async () => {
    expect(await storage.putStream(KEY, bytes(2_500_000), "application/zip")).toBe(2_500_000);
    expect(calls.map(({ method, query, size }) => [method, query, size])).toEqual([["PUT", "", 2_500_000]]);
  });

  it("sends a large file in equal parts, then joins them", async () => {
    const total = UPLOAD_PART_BYTES * 2 + 5;
    expect(await storage.putStream(KEY, bytes(total), "application/zip")).toBe(total);
    expect(calls.map(({ method, query, size }) => [method, query, method === "PUT" ? size : 0])).toEqual([
      ["POST", "?uploads=", 0],
      ["PUT", "?partNumber=1&uploadId=up1", UPLOAD_PART_BYTES],
      ["PUT", "?partNumber=2&uploadId=up1", UPLOAD_PART_BYTES],
      ["PUT", "?partNumber=3&uploadId=up1", 5],
      ["POST", "?uploadId=up1", 0],
    ]);
    expect(calls.at(-1)!.body).toContain('<Part><PartNumber>3</PartNumber><ETag>"e3"</ETag></Part>');
  });

  it("drops the parts when the file fails, or cannot be joined", async () => {
    await expect(storage.putStream(KEY, broken(), "application/zip")).rejects.toThrow("too slow");
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", query: "?uploadId=up1" });
    finish = "<Error><Code>InternalError</Code></Error>";
    await expect(storage.putStream(KEY, bytes(UPLOAD_PART_BYTES + 1), "application/zip")).rejects.toThrow("could not finish");
    expect(calls.at(-1)!.method).toBe("DELETE");
  });
});

describe("the local folder", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "commons-files-")); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("keeps exports, refuses other keys, and leaves no half-written file", async () => {
    const storage = createLocalStorage({ dir, secret: "s" });
    expect(await storage.putStream(KEY, bytes(1_200_000), "application/zip")).toBe(1_200_000);
    expect((await readFile(storage.path(KEY))).byteLength).toBe(1_200_000);
    await expect(storage.putStream("exports/ws1/export2.zip", broken(), "application/zip")).rejects.toThrow("too slow");
    expect(await readdir(path.join(dir, "exports", "ws1"))).toEqual(["export1.zip"]);
    for (const key of ["exports/../secret.zip", "exports/ws1/export1.html", "exports/ws1/a/b.zip"]) await expect(storage.putStream(key, bytes(1), "x")).rejects.toThrow("Invalid key.");
  });
});
