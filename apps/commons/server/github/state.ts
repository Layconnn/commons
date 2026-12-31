import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Signed values of the GitHub install flow (work TDD, Connect; FRD FR-48,
// NFR-13). Each is base64url(JSON) + "." + the base64url HMAC-SHA256 of a
// context string + the payload with JWT_SECRET, so a value made for one step
// is refused by another. Pure: the secret and the clock are arguments.
//
// - The install `state`: { w, u, exp, n } binds the flow to the manager who
//   started it and the workspace, expires in 10 minutes, and carries a nonce
//   the setup route spends once (Redis).
// - The pick ticket: when a manager connects an existing installation and
//   their GitHub account can reach several, the setup route lists them in a
//   ticket the settings page shows; choosing one comes back with it.

export const STATE_TTL_MS = 10 * 60 * 1000;
const STATE_CONTEXT = "github-install-v1";
const PICK_CONTEXT = "github-pick-v1";
const MAX_LENGTH = 4096;

export type InstallState = { w: string; u: string; exp: number; n: string };
export type PickChoice = { i: number; l: string; t: "User" | "Organization" };
export type PickTicket = { w: string; u: string; exp: number; c: PickChoice[] };

const mac = (context: string, payload: string, secret: string) => createHmac("sha256", secret).update(context + payload).digest("base64url");

function sign(context: string, value: object, secret: string): string {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${payload}.${mac(context, payload, secret)}`;
}

function verify(context: string, value: string | null | undefined, secret: string, now: number): Record<string, unknown> | null {
  if (!value || value.length > MAX_LENGTH || !secret) return null;
  const dot = value.indexOf(".");
  if (dot <= 0 || dot !== value.lastIndexOf(".")) return null;
  const payload = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1), "base64url");
  const expected = Buffer.from(mac(context, payload, secret), "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.w !== "string" || !record.w || typeof record.u !== "string" || !record.u) return null;
  if (typeof record.exp !== "number" || record.exp <= now) return null;
  return record;
}

export function signInstallState(input: { workspaceId: string; userId: string }, secret: string, now = Date.now()): string {
  const state: InstallState = { w: input.workspaceId, u: input.userId, exp: now + STATE_TTL_MS, n: randomBytes(16).toString("base64url") };
  return sign(STATE_CONTEXT, state, secret);
}

// The state's contents when the signature holds and it has not expired, else null.
export function verifyInstallState(value: string | null | undefined, secret: string, now = Date.now()): InstallState | null {
  const record = verify(STATE_CONTEXT, value, secret, now);
  if (!record || typeof record.n !== "string" || !record.n) return null;
  return { w: record.w as string, u: record.u as string, exp: record.exp as number, n: record.n };
}

export function signPickTicket(input: { workspaceId: string; userId: string; choices: PickChoice[] }, secret: string, now = Date.now()): string {
  const ticket: PickTicket = { w: input.workspaceId, u: input.userId, exp: now + STATE_TTL_MS, c: input.choices };
  return sign(PICK_CONTEXT, ticket, secret);
}

export function verifyPickTicket(value: string | null | undefined, secret: string, now = Date.now()): PickTicket | null {
  const record = verify(PICK_CONTEXT, value, secret, now);
  if (!record || !Array.isArray(record.c)) return null;
  const choices = record.c.filter((choice): choice is PickChoice => {
    const entry = choice as Record<string, unknown> | null;
    return Boolean(entry) && typeof entry!.i === "number" && typeof entry!.l === "string" && (entry!.t === "User" || entry!.t === "Organization");
  });
  if (!choices.length) return null;
  return { w: record.w as string, u: record.u as string, exp: record.exp as number, c: choices };
}
