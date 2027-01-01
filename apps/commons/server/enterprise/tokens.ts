import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { ApiToken, ApiTokenKind, Prisma } from "../../app/generated/prisma/client";
import { redis } from "../cache/redis";
import { prismaTx } from "../db/prisma";
import { captureError } from "../observability/sentry";

// Bearer tokens (H7 TDD, Foundation; FRD FR-32 to FR-34, FR-64, NFR-3).
// "cmns_<pat|ws|scim>_<id>_<secret>": a 12-character id (9 random bytes,
// the public part, the row's primary key) and a 43-character secret (32
// random bytes), both base64url. Only the SHA-256 hash of the secret and its
// last four characters are stored. Verification looks the row up by id and
// compares hashes in constant time; positive results are never cached, so a
// revocation applies to the next request.

type Db = Prisma.TransactionClient;

export const TOKEN_PREFIX: Readonly<Record<ApiTokenKind, "pat" | "ws" | "scim">> = { PERSONAL: "pat", WORKSPACE: "ws", SCIM: "scim" };
const KIND_BY_PREFIX: Readonly<Record<string, ApiTokenKind>> = { pat: "PERSONAL", ws: "WORKSPACE", scim: "SCIM" };

// Fixed lengths, since base64url may itself contain "_".
const TOKEN_PATTERN = /^cmns_(pat|ws|scim)_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/;
// Anything that looks like a token, for redacting logs and error reports.
export const TOKEN_REDACT_PATTERN = /cmns_(?:pat|ws|scim)_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}/g;

export type MintedToken = { id: string; secret: string; display: string; secretHash: string; lastFour: string };

export function hashTokenSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function mintToken(kind: ApiTokenKind): MintedToken {
  const id = randomBytes(9).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  return { id, secret, display: `cmns_${TOKEN_PREFIX[kind]}_${id}_${secret}`, secretHash: hashTokenSecret(secret), lastFour: secret.slice(-4) };
}

// The shown prefix in lists ("cmns_pat_ab12…").
export function tokenPrefix(kind: ApiTokenKind, id: string): string {
  return `cmns_${TOKEN_PREFIX[kind]}_${id.slice(0, 4)}…`;
}

export function parseToken(raw: string): { kind: ApiTokenKind; id: string; secret: string } | null {
  const match = TOKEN_PATTERN.exec(raw.trim());
  if (!match) return null;
  const [, prefix, id, secret] = match;
  const kind = KIND_BY_PREFIX[prefix!];
  return kind && id && secret ? { kind, id, secret } : null;
}

export function redactTokens(text: string): string {
  return text.replace(TOKEN_REDACT_PATTERN, "cmns_[redacted]");
}

export type TokenRefusal = "malformed" | "unknown" | "wrong_kind" | "revoked" | "expired";
export type VerifiedToken = { ok: true; token: ApiToken } | { ok: false; reason: TokenRefusal };

export async function verifyToken(db: Db, raw: string, expectedKinds: readonly ApiTokenKind[], now = new Date()): Promise<VerifiedToken> {
  const parsed = parseToken(raw);
  if (!parsed) return { ok: false, reason: "malformed" };
  if (!expectedKinds.includes(parsed.kind)) return { ok: false, reason: "wrong_kind" };
  const token = await db.apiToken.findUnique({ where: { id: parsed.id } });
  // Compare even when the row is missing, so timing does not tell ids apart.
  const expected = Buffer.from(token?.secretHash ?? "0".repeat(64), "hex");
  const actual = Buffer.from(hashTokenSecret(parsed.secret), "hex");
  const matches = expected.length === actual.length && timingSafeEqual(expected, actual);
  if (!token || !matches) return { ok: false, reason: "unknown" };
  if (token.kind !== parsed.kind) return { ok: false, reason: "wrong_kind" };
  if (token.revokedAt) return { ok: false, reason: "revoked" };
  if (token.expiresAt && token.expiresAt <= now) return { ok: false, reason: "expired" };
  return { ok: true, token };
}

// lastUsedAt at most once a minute per token (a Redis guard); never an IP.
export async function touchToken(id: string, db: Db = prismaTx): Promise<void> {
  try {
    const first = await redis.set(`tok:touch:${id}`, "1", "EX", 60, "NX");
    if (first !== "OK") return;
  } catch {
    // Without Redis, write every time.
  }
  await db.apiToken.update({ where: { id }, data: { lastUsedAt: new Date() } }).catch((error: unknown) => captureError(error, { area: "tokens" }));
}
