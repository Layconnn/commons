import argon2 from "argon2";

import { redis } from "../cache/redis";
import { AppError } from "../errors/app-error";

// Confirming it's you before a sensitive action: changing email, closing the
// account, turning off two-step, adding a password (settings PRD, FR-18 and
// FR-20; Google and GitHub sign-in FRD, FR-18). An account with a password
// enters it; one without signs in again with a connected provider, which
// marks this session confirmed for 10 minutes.

export const REAUTH_TTL_SECONDS = 600;
export const reauthKey = (sessionId: string) => `auth:reauth:${sessionId}`;

export async function markConfirmed(sessionId: string): Promise<void> {
  await redis.set(reauthKey(sessionId), "1", "EX", REAUTH_TTL_SECONDS);
}

export async function isConfirmed(sessionId: string | undefined): Promise<boolean> {
  return Boolean(sessionId && (await redis.get(reauthKey(sessionId))));
}

export async function confirmIdentity(user: { passwordHash: string | null }, password: string | undefined, sessionId: string | undefined): Promise<void> {
  if (user.passwordHash) {
    if (!password || !(await argon2.verify(user.passwordHash, password))) throw new AppError("FORBIDDEN", "Your password is incorrect.");
    return;
  }
  if (!(await isConfirmed(sessionId))) throw new AppError("FORBIDDEN", "Confirm it's you first.");
}
