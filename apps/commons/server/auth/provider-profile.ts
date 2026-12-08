import { randomInt } from "node:crypto";

import { PHOTO_LIMITS } from "@repo/validators/auth";

import type { ProviderIdentity } from "./providers";

// What a new person brings from Google or GitHub (Google and GitHub sign-in
// TDD): a suggested username (FR-4) and their photo (FR-5).

const MAX = 30;
const MIN = 3;

// Lower case, only letters, digits and underscores, 3 to 30 characters.
export function usernameBase(identity: Pick<ProviderIdentity, "login" | "name" | "email">): string {
  const clean = (value: string | null | undefined) =>
    (value ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, MAX).replace(/_$/, "");
  const base = clean(identity.login) || clean(identity.name) || clean(identity.email.split("@")[0]) || "member";
  return base.length < MIN ? `${base}_1` : base;
}

const withSuffix = (base: string, suffix: string) => `${base.slice(0, MAX - suffix.length)}${suffix}`;

// The base, or the first of base_2 … base_20 that is free, or the base with
// four random digits. `taken` answers for a batch of candidates at once.
export async function suggestUsername(identity: Pick<ProviderIdentity, "login" | "name" | "email">, taken: (candidates: string[]) => Promise<Set<string>>): Promise<string> {
  const base = usernameBase(identity);
  const candidates = [base, ...Array.from({ length: 19 }, (_, i) => withSuffix(base, `_${i + 2}`))];
  const used = await taken(candidates);
  return candidates.find((candidate) => !used.has(candidate)) ?? withSuffix(base, `_${randomInt(1000, 10000)}`);
}

// Only the providers' own photo hosts, over HTTPS (SSRF; TDD security table).
const PHOTO_HOSTS = new Set(["lh3.googleusercontent.com", "avatars.githubusercontent.com"]);
const PHOTO_TIMEOUT_MS = 5000;
const PIXELS = PHOTO_LIMITS.pixels;

// The provider's photo at the profile size, or null if it isn't one we fetch.
export function photoSource(url: string | null | undefined): URL | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !PHOTO_HOSTS.has(parsed.hostname) || parsed.username || parsed.password || parsed.port) return null;
  if (parsed.hostname === "avatars.githubusercontent.com") {
    parsed.searchParams.set("s", String(PIXELS));
  } else {
    // Google's size suffix: …=s96-c becomes …=s256-c.
    parsed.pathname = `${parsed.pathname.replace(/=[^/]*$/, "")}=s${PIXELS}-c`;
  }
  return parsed;
}

const TYPES = [
  { ext: "jpg", contentType: "image/jpeg", test: (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: "png", contentType: "image/png", test: (b: Uint8Array) => b[0] === 0x89 && String.fromCharCode(...b.slice(1, 4)) === "PNG" },
  { ext: "webp", contentType: "image/webp", test: (b: Uint8Array) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP" },
] as const;

export type ProviderPhoto = { body: Uint8Array; ext: (typeof TYPES)[number]["ext"]; contentType: string };

// Fetches the photo: no redirects, 5 seconds, the profile photo size cap, and
// a type the avatar pipeline serves. Any failure gives null (initials).
export async function fetchProviderPhoto(url: string | null | undefined): Promise<ProviderPhoto | null> {
  const source = photoSource(url);
  if (!source) return null;
  try {
    const response = await fetch(source, { redirect: "error", signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS) });
    if (!response.ok || !response.body) return null;
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > PHOTO_LIMITS.maxBytes) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PHOTO_LIMITS.maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const type = TYPES.find((candidate) => candidate.test(body));
    return type ? { body, ext: type.ext, contentType: type.contentType } : null;
  } catch {
    return null;
  }
}
