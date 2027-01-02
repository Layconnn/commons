import argon2 from "argon2";

import type { AddPasswordInput, Provider } from "@repo/validators/auth";

import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { assertSignInAllowed } from "../sso/enforcement";
import { isConfirmed } from "./confirm.service";
import { recordSecurityEvent, type Client } from "./session.service";

// Connected accounts in Settings → Security (Google and GitHub sign-in FRD,
// FR-13 to FR-17). Connecting goes through the provider (auth.providerStart
// with intent "connect"); these list, disconnect and add a password. Each
// change records a security event, which refreshes open tabs (FR-24).

type Options = { client?: Client; sessionId?: string };

const PROVIDER = { google: "GOOGLE", github: "GITHUB" } as const;
const NAME = { GOOGLE: "google", GITHUB: "github" } as const;

export const LAST_WAY_IN = "Add a password or connect another account first.";

export const connectionsService = {
  // confirmed: this session confirmed it's you in the last 10 minutes (FR-18).
  async list(userId: string, sessionId?: string) {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true, oauthAccounts: { select: { provider: true, email: true, createdAt: true }, orderBy: { createdAt: "asc" } } },
    });
    return {
      hasPassword: Boolean(user.passwordHash),
      confirmed: await isConfirmed(sessionId),
      connections: user.oauthAccounts.map((row) => ({ provider: NAME[row.provider] as Provider, email: row.email, connectedAt: row.createdAt })),
    };
  },

  // Never the last way in (FR-15), checked with the delete in one transaction.
  // Sessions already signed in stay signed in (FR-16).
  async disconnect(userId: string, provider: Provider, options: Options = {}) {
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true, oauthAccounts: { select: { provider: true } } } });
      if (!user.oauthAccounts.some((row) => row.provider === PROVIDER[provider])) throw new AppError("NOT_FOUND", "That account isn't connected.");
      const otherWays = user.oauthAccounts.length - 1 + (user.passwordHash ? 1 : 0);
      if (otherWays < 1) throw new AppError("FORBIDDEN", LAST_WAY_IN);
      await tx.oAuthAccount.delete({ where: { userId_provider: { userId, provider: PROVIDER[provider] } } });
    });
    await recordSecurityEvent(userId, "PROVIDER_DISCONNECTED", { ...options, method: PROVIDER[provider] });
    return { provider };
  },

  // Only for an account without a password, after confirming it's you with a
  // connected provider (FR-17, FR-18).
  async addPassword(userId: string, input: AddPasswordInput, options: Options = {}) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    if (user.passwordHash) throw new AppError("CONFLICT", "Your account already has a password. Change it instead.");
    if (!(await isConfirmed(options.sessionId))) throw new AppError("FORBIDDEN", "Confirm it's you first.");
    // A workspace may require SSO for this email's domain (H7 FR-62).
    await assertSignInAllowed(userId, "PASSWORD");
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    const { count } = await prisma.user.updateMany({ where: { id: userId, passwordHash: null }, data: { passwordHash } });
    if (!count) throw new AppError("CONFLICT", "Your account already has a password. Change it instead.");
    await recordSecurityEvent(userId, "PASSWORD_ADDED", options);
    return { hasPassword: true as const };
  },
};
