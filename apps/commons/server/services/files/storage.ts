import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { AwsClient } from "aws4fetch";

import { env } from "../../env";

// Where attachment files live (file uploads PRD). The app only ever hands the
// browser short-lived signed URLs; the bucket itself stays private (NFR-2).
export type StoredObject = { size: number; contentType: string | null };

export interface FileStorage {
  // A URL the browser can PUT exactly this file to, until it expires.
  signUpload(key: string, file: { contentType: string; size: number }, expiresInSeconds: number): Promise<{ url: string; headers: Record<string, string> }>;
  // A URL that serves the file with these response headers, until it expires.
  signDownload(key: string, response: { contentType: string; contentDisposition: string }, expiresInSeconds: number): Promise<string>;
  head(key: string): Promise<StoredObject | null>;
  // The first bytes, to check an image is what its name says.
  readStart(key: string, bytes: number): Promise<Uint8Array>;
  // Deleting a missing object succeeds.
  delete(key: string): Promise<void>;
  // Stores a file the server itself fetched (a provider photo, FR-5).
  put(key: string, body: Uint8Array, contentType: string): Promise<void> | void;
  // Stores a file the server is still building (an export), a part at a time,
  // so it never sits in memory whole. Returns its size. When the chunks
  // throw, nothing is stored and the error is the caller's.
  putStream(key: string, chunks: AsyncIterable<Uint8Array>, contentType: string): Promise<number>;
}

// R2 takes parts of at least 5 MB, all the same size but the last.
export const UPLOAD_PART_BYTES = 8 * 1024 * 1024;

async function* partsOf(chunks: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<Uint8Array> {
  let part = new Uint8Array(size);
  let filled = 0;
  for await (const chunk of chunks) {
    for (let offset = 0; offset < chunk.byteLength;) {
      const taken = chunk.subarray(offset, offset + size - filled);
      part.set(taken, filled);
      filled += taken.byteLength;
      offset += taken.byteLength;
      if (filled === size) {
        yield part;
        part = new Uint8Array(size);
        filled = 0;
      }
    }
  }
  if (filled) yield part.slice(0, filled);
}

export class StorageError extends Error {}

export function createR2Storage(options: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }): FileStorage {
  const client = new AwsClient({ accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey, service: "s3", region: "auto" });
  const objectUrl = (key: string) => new URL(`https://${options.accountId}.r2.cloudflarestorage.com/${options.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`);
  const call = async (key: string, init: RequestInit, okStatuses: number[], query: Record<string, string> = {}) => {
    const url = objectUrl(key);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const response = await client.fetch(url.toString(), init);
    if (!okStatuses.includes(response.status)) throw new StorageError(`Storage answered ${response.status} to ${init.method ?? "GET"}.`);
    return response;
  };

  return {
    async signUpload(key, file, expiresInSeconds) {
      const url = objectUrl(key);
      url.searchParams.set("X-Amz-Expires", String(expiresInSeconds));
      // Content type and length are signed, so the URL accepts only this file.
      const headers = { "content-type": file.contentType, "content-length": String(file.size) };
      const signed = await client.sign(url.toString(), { method: "PUT", headers, aws: { signQuery: true, allHeaders: true } });
      return { url: signed.url, headers: { "content-type": file.contentType } };
    },
    async signDownload(key, response, expiresInSeconds) {
      const url = objectUrl(key);
      url.searchParams.set("X-Amz-Expires", String(expiresInSeconds));
      url.searchParams.set("response-content-type", response.contentType);
      url.searchParams.set("response-content-disposition", response.contentDisposition);
      url.searchParams.set("response-cache-control", "private, max-age=300");
      const signed = await client.sign(url.toString(), { method: "GET", aws: { signQuery: true } });
      return signed.url;
    },
    async head(key) {
      const response = await call(key, { method: "HEAD" }, [200, 404]);
      if (response.status === 404) return null;
      return { size: Number(response.headers.get("content-length") ?? 0), contentType: response.headers.get("content-type") };
    },
    async readStart(key, bytes) {
      const response = await call(key, { method: "GET", headers: { range: `bytes=0-${bytes - 1}` } }, [200, 206]);
      return new Uint8Array(await response.arrayBuffer()).slice(0, bytes);
    },
    async delete(key) {
      await call(key, { method: "DELETE" }, [200, 204, 404]);
    },
    async put(key, body, contentType) {
      await call(key, { method: "PUT", body: new Blob([new Uint8Array(body)], { type: contentType }), headers: { "content-type": contentType } }, [200]);
    },
    async putStream(key, chunks, contentType) {
      const parts = partsOf(chunks, UPLOAD_PART_BYTES);
      const first = (await parts.next()).value ?? new Uint8Array();
      if (first.byteLength < UPLOAD_PART_BYTES) {
        await this.put(key, first, contentType);
        return first.byteLength;
      }
      const partCall = (query: Record<string, string>, init: RequestInit, okStatuses: number[]) => call(key, init, okStatuses, query);
      const started = await (await partCall({ uploads: "" }, { method: "POST", headers: { "content-type": contentType } }, [200])).text();
      const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(started)?.[1];
      if (!uploadId) throw new StorageError("Storage did not start the upload.");
      try {
        const etags: string[] = [];
        let size = 0;
        const send = async (part: Uint8Array) => {
          const response = await partCall({ partNumber: String(etags.length + 1), uploadId }, { method: "PUT", body: new Blob([new Uint8Array(part)]) }, [200]);
          const etag = response.headers.get("etag");
          if (!etag) throw new StorageError("Storage did not confirm a part.");
          etags.push(etag);
          size += part.byteLength;
        };
        await send(first);
        for await (const part of parts) await send(part);
        const list = etags.map((etag, index) => `<Part><PartNumber>${index + 1}</PartNumber><ETag>${etag}</ETag></Part>`).join("");
        const finished = await partCall({ uploadId }, { method: "POST", body: `<CompleteMultipartUpload>${list}</CompleteMultipartUpload>` }, [200]);
        // S3 may answer 200 and then say it failed.
        if ((await finished.text()).includes("<Error>")) throw new StorageError("Storage could not finish the upload.");
        return size;
      } catch (error) {
        await partCall({ uploadId }, { method: "DELETE" }, [204, 404]).catch(() => undefined);
        throw error;
      }
    },
  };
}

// For tests and local runs without R2: objects live in memory, and "signed"
// URLs are opaque strings the tests can inspect.
export function createMemoryStorage() {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();
  const storage: FileStorage & { objects: typeof objects } = {
    objects,
    put(key, body, contentType) {
      objects.set(key, { body, contentType });
    },
    async signUpload(key, file, expiresInSeconds) {
      return { url: `memory://upload/${key}?type=${encodeURIComponent(file.contentType)}&size=${file.size}&expires=${expiresInSeconds}`, headers: { "content-type": file.contentType } };
    },
    async signDownload(key, response, expiresInSeconds) {
      return `memory://download/${key}?type=${encodeURIComponent(response.contentType)}&disposition=${encodeURIComponent(response.contentDisposition)}&expires=${expiresInSeconds}`;
    },
    async head(key) {
      const object = objects.get(key);
      return object ? { size: object.body.byteLength, contentType: object.contentType } : null;
    },
    async readStart(key, bytes) {
      return (objects.get(key)?.body ?? new Uint8Array()).slice(0, bytes);
    },
    async delete(key) {
      objects.delete(key);
    },
    async putStream(key, chunks, contentType) {
      const body = new Uint8Array(Buffer.concat(await Array.fromAsync(chunks)));
      objects.set(key, { body, contentType });
      return body.byteLength;
    },
  };
  return storage;
}

// For local runs and end-to-end tests without R2: files on disk, served by
// app/api/files/local with URLs signed like R2's. Refused on Vercel.
// Attachment keys, profile photo keys (settings PRD, FR-3) and exports (H7
// FR-74); nothing else, so a key can never climb out of the folder.
const LOCAL_KEY = /^(files\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+|avatars\/[a-z0-9]+\/[a-f0-9]{32}\.(webp|jpg|png)|exports\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(zip|csv|jsonl))$/;

export function localSignature(secret: string, parts: string[]) {
  return createHmac("sha256", `commons:local-files:${secret}`).update(parts.join("\n")).digest("base64url");
}

export function verifyLocalSignature(secret: string, parts: string[], given: string) {
  const expected = Buffer.from(localSignature(secret, parts));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createLocalStorage(options: { dir: string; secret: string }) {
  const file = (key: string) => {
    if (!LOCAL_KEY.test(key)) throw new StorageError("Invalid key.");
    return path.join(options.dir, ...key.split("/"));
  };
  const expiry = (seconds: number) => String(Math.floor(Date.now() / 1000) + seconds);
  const storage: FileStorage & { dir: string; secret: string; path: typeof file } = {
    dir: options.dir,
    secret: options.secret,
    path: file,
    async signUpload(key, upload, expiresInSeconds) {
      const e = expiry(expiresInSeconds);
      const query = new URLSearchParams({ e, s: String(upload.size), ct: upload.contentType, t: localSignature(options.secret, ["PUT", key, e, String(upload.size), upload.contentType]) });
      return { url: `/api/files/local/${key}?${query}`, headers: { "content-type": upload.contentType } };
    },
    async signDownload(key, response, expiresInSeconds) {
      const e = expiry(expiresInSeconds);
      const query = new URLSearchParams({ e, ct: response.contentType, cd: response.contentDisposition, t: localSignature(options.secret, ["GET", key, e, response.contentType, response.contentDisposition]) });
      return `/api/files/local/${key}?${query}`;
    },
    async head(key) {
      try {
        const info = await stat(file(key));
        return { size: info.size, contentType: null };
      } catch {
        return null;
      }
    },
    async readStart(key, bytes) {
      return new Uint8Array(await readFile(file(key))).slice(0, bytes);
    },
    async delete(key) {
      await rm(file(key), { force: true });
    },
    async put(key, body) {
      const target = file(key);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, body);
    },
    async putStream(key, chunks) {
      const target = file(key);
      const partial = `${target}.partial`;
      await mkdir(path.dirname(target), { recursive: true });
      const handle = await open(partial, "w");
      let size = 0;
      try {
        for await (const chunk of chunks) {
          await handle.writeFile(chunk);
          size += chunk.byteLength;
        }
      } catch (error) {
        await handle.close();
        await rm(partial, { force: true });
        throw error;
      }
      await handle.close();
      await rename(partial, target);
      return size;
    },
  };
  return storage;
}

export async function writeLocalObject(storage: ReturnType<typeof createLocalStorage>, key: string, body: Uint8Array) {
  const target = storage.path(key);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, body);
}

let override: FileStorage | null | undefined;

// The storage in use: R2 when all four settings exist, a local folder when
// FILES_LOCAL_DIR is set (never on Vercel), otherwise none, and attaching is
// switched off (NFR-6). Tests swap in memory storage.
export function configuredStorage(): FileStorage | null {
  if (override !== undefined) return override;
  const local = configuredLocalStorage();
  if (local) return local;
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) return null;
  return createR2Storage({ accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET });
}

export function setStorageForTests(storage: FileStorage | null | undefined) {
  override = storage;
}

export function configuredLocalStorage() {
  if (!env.FILES_LOCAL_DIR || process.env.VERCEL) return null;
  return createLocalStorage({ dir: env.FILES_LOCAL_DIR, secret: env.JWT_SECRET });
}
