import { randomBytes, timingSafeEqual } from "node:crypto";

import argon2 from "argon2";
import { generateCodeVerifier, generateState } from "arctic";

import type { CompleteProviderSignUpInput } from "@repo/validators/auth";

import { Prisma, type OAuthProvider, type SignInMethod } from "../../app/generated/prisma/client";
import { redis } from "../cache/redis";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import {
  ProviderError,
  authorizationUrl,
  configuredProviders,
  fetchIdentity,
  redirectUri,
  type ProviderErrorCode,
  type ProviderIdentity,
  type ProviderName,
} from "../auth/providers";
import { fetchProviderPhoto, suggestUsername } from "../auth/provider-profile";
import { recordAuthFailure } from "../observability/security-events";
import { markConfirmed } from "./confirm.service";
import { configuredStorage } from "./files/storage";
import { profileService } from "./profile.service";
import { startSession, type AuthTokens } from "./auth.service";
import { recordSecurityEvent, type Client } from "./session.service";
import { twoStepService } from "./two-step.service";
import { SsoRequiredError, assertSignInAllowed } from "../sso/enforcement";
import { finishSsoLink, type SsoIdentityClaim } from "../sso/sign-in";

// Sign up and sign in with Google and GitHub (Google and GitHub sign-in TDD).
// A flow starts in tRPC (start), comes back through the callback route
// (callback) and, when a step is still needed, finishes from a pending record
// (pending, view, completeSignUp, connectWithPassword, twoStep).
// Nothing links automatically on an email match (FRD FR-8).

export type Intent = "signin" | "connect" | "reauth";

// Flows and pending steps last 10 minutes and are single use (FR-20, NFR-1).
export const FLOW_TTL_SECONDS = 600;

type Flow = {
  provider: ProviderName;
  intent: Intent;
  next: string;
  codeVerifier: string;
  nonce: string;
  redirectUri: string;
  userId?: string;
  sessionId?: string;
};

export type Pending =
  | { kind: "signup"; identity: ProviderIdentity; next: string }
  | { kind: "link"; identity: ProviderIdentity; userId: string; next: string }
  // The same step for a workspace's single sign-on (H7 FR-61).
  | { kind: "sso-link"; identity: SsoIdentityClaim; userId: string; next: string }
  // After a provider sign-in, or after the password on "You already have an
  // account" (then `connect` is the identity to connect once the code passes,
  // and `method` is PASSWORD).
  | { kind: "two-step"; provider: ProviderName; userId: string; challengeToken: string; next: string; connect?: ProviderIdentity; method?: SignInMethod }
  // The code after the password or provider that proves the account for SSO.
  | { kind: "sso-two-step"; userId: string; challengeToken: string; next: string; connect: SsoIdentityClaim };

// pendingId: a "You already have an account" step waiting in this browser,
// which a sign-in with another connected identity can finish (FR-9).
type CallbackInput = { provider: string; code: string | null; state: string | null; cookieState: string | null; error: string | null; client: Client; pendingId?: string | null };

// What signing in also connected, for the notice afterwards.
export type Connected = ProviderName | "sso";

export type CallbackOutcome =
  | { kind: "signed-in"; tokens: AuthTokens; to: string; connected?: Connected }
  | { kind: "pending"; pendingId: string; to: string }
  | { kind: "done"; to: string }
  | { kind: "error"; code: ProviderErrorCode | "expired" | "taken" | "wrong_account" | "sso_required" | "sso_changed"; to: string; message?: string };

const flowKey = (state: string) => `auth:oauth:flow:${state}`;
const pendingKey = (id: string) => `auth:oauth:pending:${id}`;
export { reauthKey } from "./confirm.service";

export const METHOD: Record<ProviderName, SignInMethod & OAuthProvider> = { google: "GOOGLE", github: "GITHUB" };
const NAME: Record<OAuthProvider, ProviderName> = { GOOGLE: "google", GITHUB: "github" };

// What the continue pages show (TDD, auth.providerPending).
export type PendingView = {
  kind: "signup" | "link" | "two-step";
  // "sso" for a workspace's single sign-on, which workspaceName names.
  provider: Connected;
  workspaceName?: string;
  email: string | null;
  suggestedUsername?: string;
  photoUrl?: string | null;
  linkWith?: { password: boolean; providers: ProviderName[] };
  next?: string;
};

async function takenUsernames(candidates: string[]): Promise<Set<string>> {
  const rows = await prisma.user.findMany({ where: { username: { in: candidates } }, select: { username: true } });
  return new Set(rows.map((row) => row.username));
}

// The provider's photo as the new profile photo (FR-5), through the same
// checks as an uploaded one. Any failure leaves the initials.
async function bringPhoto(userId: string, photoUrl: string | null): Promise<void> {
  const storage = configuredStorage();
  if (!storage || !photoUrl) return;
  const photo = await fetchProviderPhoto(photoUrl);
  if (!photo) return;
  const key = `avatars/${userId}/${randomBytes(16).toString("hex")}.${photo.ext}`;
  try {
    await storage.put(key, photo.body, photo.contentType);
    await profileService.setPhoto(userId, { key }, storage);
  } catch {
    await Promise.resolve(storage.delete(key)).catch(() => undefined);
  }
}

// A same-site path, or the fallback (open redirects; FRD FR-19).
export function safePath(next: string | null | undefined, fallback = "/start"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}

function sameValue(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Where a failed flow returns to (FRD F9).
function startPage(flow: Pick<Flow, "intent" | "next"> | null): string {
  if (!flow || flow.intent === "signin") return "/login";
  return flow.intent === "connect" ? "/settings/security" : safePath(flow.next, "/settings");
}

// Connects an identity to an account that proved it is theirs (FR-9). One
// identity, one account; one identity per provider (FR-12).
async function connectIdentity(userId: string, identity: ProviderIdentity, client: Client, method: SignInMethod): Promise<void> {
  const provider = METHOD[identity.provider];
  try {
    await prisma.oAuthAccount.create({ data: { userId, provider, providerUserId: identity.providerUserId, email: identity.email, name: identity.name } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError("CONFLICT", `That ${identity.provider === "google" ? "Google" : "GitHub"} account is already connected to another Commons account, or this account already has one.`);
    }
    throw error;
  }
  await recordSecurityEvent(userId, "PROVIDER_CONNECTED", { client, method });
}

export const oauthService = {
  // Also where single sign-on leaves its link step (server/sso/flow.ts).
  async savePending(pending: Pending): Promise<string> {
    const id = randomBytes(32).toString("base64url");
    await redis.set(pendingKey(id), JSON.stringify(pending), "EX", FLOW_TTL_SECONDS);
    return id;
  },

  providers(): ProviderName[] {
    return configuredProviders();
  },

  async start(input: { provider: ProviderName; intent: Intent; next?: string; origin: string; user?: { id: string; sessionId?: string } | null }): Promise<{ url: string; state: string }> {
    if (!configuredProviders().includes(input.provider)) throw new AppError("BAD_REQUEST", "This way of signing in is not available.");
    if (input.intent !== "signin" && !input.user?.sessionId) throw new AppError("UNAUTHORIZED", "Authentication required.");
    const state = generateState();
    const flow: Flow = {
      provider: input.provider,
      intent: input.intent,
      next: safePath(input.next, input.intent === "signin" ? "/start" : "/settings/security"),
      codeVerifier: generateCodeVerifier(),
      nonce: generateState(),
      redirectUri: redirectUri(input.origin, input.provider),
      ...(input.intent === "signin" ? {} : { userId: input.user!.id, sessionId: input.user!.sessionId }),
    };
    await redis.set(flowKey(state), JSON.stringify(flow), "EX", FLOW_TTL_SECONDS);
    return { url: authorizationUrl(input.provider, { state, codeVerifier: flow.codeVerifier, nonce: flow.nonce, redirectUri: flow.redirectUri }).toString(), state };
  },

  // Commons' own time for a return, without the provider's, is logged as
  // auth.callback.ms (NFR-6): provider names and outcomes only, nothing else.
  async callback(input: CallbackInput): Promise<CallbackOutcome> {
    const started = performance.now();
    const timing = { providerMs: 0 };
    const outcome = await this.handleCallback(input, timing);
    const ms = Math.round(performance.now() - started - timing.providerMs);
    console.info(JSON.stringify({ event: "auth.callback.ms", provider: input.provider === "google" || input.provider === "github" ? input.provider : "unknown", outcome: outcome.kind === "error" ? outcome.code : outcome.kind, ms }));
    return outcome;
  },

  async handleCallback(input: CallbackInput, timing: { providerMs: number }): Promise<CallbackOutcome> {
    // The flow belongs to this browser and is used once (NFR-1, FR-20).
    if (!input.state || !input.cookieState || !sameValue(input.state, input.cookieState)) return { kind: "error", code: "expired", to: "/login" };
    const raw = await redis.getdel(flowKey(input.state));
    if (!raw) return { kind: "error", code: "expired", to: "/login" };
    const flow = JSON.parse(raw) as Flow;
    if (flow.provider !== input.provider) return { kind: "error", code: "expired", to: startPage(flow) };
    if (input.error) return { kind: "error", code: input.error === "access_denied" ? "cancelled" : "provider", to: startPage(flow) };
    if (!input.code) return { kind: "error", code: "provider", to: startPage(flow) };

    let identity: ProviderIdentity;
    const asked = performance.now();
    try {
      identity = await fetchIdentity(flow.provider, { code: input.code, codeVerifier: flow.codeVerifier, nonce: flow.nonce, redirectUri: flow.redirectUri });
    } catch (error) {
      const code: ProviderErrorCode = error instanceof ProviderError ? error.code : "provider";
      return { kind: "error", code, to: startPage(flow) };
    } finally {
      timing.providerMs = performance.now() - asked;
    }

    const method = METHOD[flow.provider];
    // Matched on the provider's stable id, never on the email (FR-11).
    const connected = await prisma.oAuthAccount.findUnique({
      where: { provider_providerUserId: { provider: method, providerUserId: identity.providerUserId } },
      select: { userId: true },
    });

    if (flow.intent === "connect") {
      if (connected) return connected.userId === flow.userId ? { kind: "done", to: "/settings/security" } : { kind: "error", code: "taken", to: "/settings/security" };
      const already = await prisma.oAuthAccount.findUnique({ where: { userId_provider: { userId: flow.userId!, provider: method } }, select: { id: true } });
      if (already) return { kind: "error", code: "taken", to: "/settings/security" };
      await prisma.oAuthAccount.create({ data: { userId: flow.userId!, provider: method, providerUserId: identity.providerUserId, email: identity.email, name: identity.name } });
      await recordSecurityEvent(flow.userId!, "PROVIDER_CONNECTED", { sessionId: flow.sessionId, client: input.client, method });
      return { kind: "done", to: `/settings/security?connected=${flow.provider}` };
    }

    if (flow.intent === "reauth") {
      if (!connected || connected.userId !== flow.userId || !flow.sessionId) return { kind: "error", code: "wrong_account", to: startPage(flow) };
      await markConfirmed(flow.sessionId);
      return { kind: "done", to: flow.next };
    }

    // Signing in.
    if (connected) {
      // Another identity of the account waiting to connect (FR-9, F3.5): this
      // sign-in proves the account is theirs.
      const waiting = input.pendingId ? await this.pending(input.pendingId).catch(() => null) : null;
      // Waiting for single sign-on (H7 FR-61): the session will be an SSO
      // one, so a workspace that requires SSO lets this proof through.
      if (waiting?.kind === "sso-link" && waiting.userId === connected.userId) {
        await this.consume(input.pendingId!);
        return this.proveForSso(waiting, input.client);
      }
      try {
        await assertSignInAllowed(connected.userId, method);
      } catch (error) {
        if (error instanceof SsoRequiredError) return { kind: "error", code: "sso_required", to: "/login", message: error.message };
        throw error;
      }
      const link = waiting?.kind === "link" && waiting.userId === connected.userId && waiting.identity.provider !== flow.provider ? waiting : null;
      if (link) await this.consume(input.pendingId!);
      if (await twoStepService.isEnabled(connected.userId)) {
        const challengeToken = await twoStepService.createChallenge(connected.userId);
        const pendingId = await this.savePending({ kind: "two-step", provider: flow.provider, userId: connected.userId, challengeToken, next: link?.next ?? flow.next, ...(link ? { connect: link.identity } : {}) });
        return { kind: "pending", pendingId, to: "/login/continue" };
      }
      if (link) {
        try {
          await connectIdentity(connected.userId, link.identity, input.client, method);
        } catch {
          return { kind: "error", code: "taken", to: "/login" };
        }
      }
      const tokens = await startSession(connected.userId, input.client, "SIGNED_IN", method);
      return { kind: "signed-in", tokens, to: link?.next ?? flow.next, ...(link ? { connected: link.identity.provider } : {}) };
    }

    // Not connected: an email match never links by itself (FR-8).
    const owner = await prisma.user.findUnique({ where: { email: identity.email }, select: { id: true } });
    if (owner) {
      const pendingId = await this.savePending({ kind: "link", identity, userId: owner.id, next: flow.next });
      return { kind: "pending", pendingId, to: "/login/connect" };
    }
    const pendingId = await this.savePending({ kind: "signup", identity, next: flow.next });
    return { kind: "pending", pendingId, to: "/register/continue" };
  },

  // A provider sign-in proved the account for SSO; its two-step code is
  // still asked, once, before the identity is linked.
  async proveForSso(waiting: Extract<Pending, { kind: "sso-link" }>, client: Client): Promise<CallbackOutcome> {
    const { identity, userId, next } = waiting;
    if (await twoStepService.isEnabled(userId)) {
      const challengeToken = await twoStepService.createChallenge(userId);
      const pendingId = await this.savePending({ kind: "sso-two-step", userId, challengeToken, next, connect: identity });
      return { kind: "pending", pendingId, to: "/login/continue" };
    }
    try {
      return { kind: "signed-in", tokens: await finishSsoLink(identity, userId, client), to: next, connected: "sso" };
    } catch (error) {
      if (error instanceof AppError) return { kind: "error", code: "sso_changed", to: "/login", message: error.message };
      throw error;
    }
  },

  async pending(pendingId: string | null): Promise<Pending> {
    const raw = pendingId ? await redis.get(pendingKey(pendingId)) : null;
    if (!raw) throw new AppError("NOT_FOUND", "That sign-in link has expired. Please try again.");
    return JSON.parse(raw) as Pending;
  },

  async consume(pendingId: string): Promise<void> {
    await redis.del(pendingKey(pendingId));
  },

  // The step still to finish, as the continue pages show it. Only the email
  // and photo the person brought; never a token (NFR-2, NFR-3).
  async view(pendingId: string | null): Promise<PendingView> {
    const pending = await this.pending(pendingId);
    if (pending.kind === "two-step") return { kind: "two-step", provider: pending.provider, email: null };
    if (pending.kind === "sso-two-step") return { kind: "two-step", provider: "sso", workspaceName: pending.connect.workspaceName, email: null };
    if (pending.kind === "sso-link") return { kind: "link", provider: "sso", workspaceName: pending.identity.workspaceName, email: pending.identity.email, linkWith: await this.proofs(pending.userId), next: pending.next };
    const { identity } = pending;
    if (pending.kind === "signup") {
      return { kind: "signup", provider: identity.provider, email: identity.email, suggestedUsername: await suggestUsername(identity, takenUsernames), photoUrl: identity.photoUrl };
    }
    const { password, providers } = await this.proofs(pending.userId);
    return {
      kind: "link",
      provider: identity.provider,
      email: identity.email,
      linkWith: { password, providers: providers.filter((name) => name !== identity.provider) },
      next: pending.next,
    };
  },

  // The ways this account can show it is theirs.
  async proofs(userId: string): Promise<{ password: boolean; providers: ProviderName[] }> {
    const owner = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, oauthAccounts: { select: { provider: true } } } });
    return { password: Boolean(owner?.passwordHash), providers: (owner?.oauthAccounts ?? []).map((account) => NAME[account.provider]) };
  },

  // "Choose your username" (FR-3): the account, with no password and this
  // identity connected, then the photo if ticked (FR-5), then a session.
  async completeSignUp(pendingId: string | null, input: CompleteProviderSignUpInput, client: Client): Promise<{ tokens: AuthTokens; to: string }> {
    const pending = await this.pending(pendingId);
    if (pending.kind !== "signup") throw new AppError("BAD_REQUEST", "There is no sign-up waiting.");
    const { identity } = pending;
    const method = METHOD[identity.provider];
    let userId: string;
    try {
      userId = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { email: identity.email, username: input.username, name: identity.name?.trim().slice(0, 60) || null }, select: { id: true } });
        await tx.oAuthAccount.create({ data: { userId: user.id, provider: method, providerUserId: identity.providerUserId, email: identity.email, name: identity.name } });
        return user.id;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const fields = JSON.stringify(error.meta ?? {});
        if (/username/.test(fields)) throw new AppError("CONFLICT", "That username is taken.");
        // The email or this identity was used meanwhile: start again (FR-12).
        await this.consume(pendingId!);
        throw new AppError("NOT_FOUND", "That sign-in link has expired. Please try again.");
      }
      throw error;
    }
    await this.consume(pendingId!);
    if (input.usePhoto) await bringPhoto(userId, identity.photoUrl);
    const tokens = await startSession(userId, client, "ACCOUNT_CREATED", method);
    return { tokens, to: pending.next };
  },

  // "You already have an account" (F3, FR-9): the account's password, then
  // its two-step code if on, before anything is connected. A wrong password
  // is a failed sign-in (rate limits, the security log).
  async connectWithPassword(pendingId: string | null, password: string, client: Client, requestId: string): Promise<{ tokens: AuthTokens; to: string; connected: Connected } | { twoStep: true; pendingId: string }> {
    const pending = await this.pending(pendingId);
    if (pending.kind !== "link" && pending.kind !== "sso-link") throw new AppError("BAD_REQUEST", "There is no account waiting to connect.");
    const user = await prisma.user.findUnique({ where: { id: pending.userId }, select: { id: true, passwordHash: true } });
    if (!user?.passwordHash || !(await argon2.verify(user.passwordHash, password))) {
      await recordAuthFailure({ requestId, userId: pending.userId, reason: user?.passwordHash ? "connect_invalid_password" : "connect_password_not_configured", timestamp: new Date().toISOString() });
      if (user?.passwordHash) await recordSecurityEvent(user.id, "SIGN_IN_FAILED", { client });
      throw new AppError("UNAUTHORIZED", "That password isn't right.");
    }
    // The proof for single sign-on ends in an SSO session, so Require SSO
    // doesn't refuse it (H7 FR-61, FR-62).
    if (pending.kind === "sso-link") {
      await this.consume(pendingId!);
      if (await twoStepService.isEnabled(user.id)) {
        const challengeToken = await twoStepService.createChallenge(user.id);
        return { twoStep: true, pendingId: await this.savePending({ kind: "sso-two-step", userId: user.id, challengeToken, next: pending.next, connect: pending.identity }) };
      }
      return { tokens: await finishSsoLink(pending.identity, user.id, client), to: pending.next, connected: "sso" };
    }
    await assertSignInAllowed(user.id, "PASSWORD");
    await this.consume(pendingId!);
    if (await twoStepService.isEnabled(user.id)) {
      const challengeToken = await twoStepService.createChallenge(user.id);
      const next = await this.savePending({ kind: "two-step", provider: pending.identity.provider, userId: user.id, challengeToken, next: pending.next, connect: pending.identity, method: "PASSWORD" });
      return { twoStep: true, pendingId: next };
    }
    await connectIdentity(user.id, pending.identity, client, "PASSWORD");
    const tokens = await startSession(user.id, client, "SIGNED_IN", "PASSWORD");
    return { tokens, to: pending.next, connected: pending.identity.provider };
  },

  // The code step after a provider sign-in (FR-7): exactly as after a password.
  // After "You already have an account", it also connects the identity.
  async twoStep(pendingId: string | null, code: string, client: Client): Promise<{ tokens: AuthTokens; to: string; connected?: Connected }> {
    const pending = await this.pending(pendingId);
    if (pending.kind !== "two-step" && pending.kind !== "sso-two-step") throw new AppError("BAD_REQUEST", "There is no code step waiting.");
    const userId = await twoStepService.completeChallenge(pending.challengeToken, code, { client });
    await this.consume(pendingId!);
    if (pending.kind === "sso-two-step") return { tokens: await finishSsoLink(pending.connect, userId, client), to: pending.next, connected: "sso" };
    const method = pending.method ?? METHOD[pending.provider];
    // Require SSO may have been turned on since the first step (H7 FR-62).
    await assertSignInAllowed(userId, method);
    if (pending.connect) await connectIdentity(userId, pending.connect, client, method);
    const tokens = await startSession(userId, client, "SIGNED_IN", method);
    return { tokens, to: pending.next, ...(pending.connect ? { connected: pending.connect.provider } : {}) };
  },
};
