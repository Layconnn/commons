import { randomBytes, timingSafeEqual } from "node:crypto";

import { generateCodeVerifier, generateState } from "arctic";

import type { OAuthProvider, SignInMethod } from "../../app/generated/prisma/client";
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
import { startSession, type AuthTokens } from "./auth.service";
import { recordSecurityEvent, type Client } from "./session.service";
import { twoStepService } from "./two-step.service";

// Sign up and sign in with Google and GitHub (Google and GitHub sign-in TDD).
// A flow starts in tRPC (start), comes back through the callback route
// (callback) and, when a step is still needed, finishes from a pending record
// (pending, twoStep; sign-up and linking finish in their own pull requests).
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
  | { kind: "two-step"; provider: ProviderName; userId: string; challengeToken: string; next: string };

export type CallbackOutcome =
  | { kind: "signed-in"; tokens: AuthTokens; to: string }
  | { kind: "pending"; pendingId: string; to: string }
  | { kind: "done"; to: string }
  | { kind: "error"; code: ProviderErrorCode | "expired" | "taken" | "wrong_account"; to: string };

const flowKey = (state: string) => `auth:oauth:flow:${state}`;
const pendingKey = (id: string) => `auth:oauth:pending:${id}`;
export const reauthKey = (sessionId: string) => `auth:reauth:${sessionId}`;

export const METHOD: Record<ProviderName, SignInMethod & OAuthProvider> = { google: "GOOGLE", github: "GITHUB" };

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

async function savePending(pending: Pending): Promise<string> {
  const id = randomBytes(32).toString("base64url");
  await redis.set(pendingKey(id), JSON.stringify(pending), "EX", FLOW_TTL_SECONDS);
  return id;
}

export const oauthService = {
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

  async callback(input: { provider: string; code: string | null; state: string | null; cookieState: string | null; error: string | null; client: Client }): Promise<CallbackOutcome> {
    // The flow belongs to this browser and is used once (NFR-1, FR-20).
    if (!input.state || !input.cookieState || !sameValue(input.state, input.cookieState)) return { kind: "error", code: "expired", to: "/login" };
    const raw = await redis.getdel(flowKey(input.state));
    if (!raw) return { kind: "error", code: "expired", to: "/login" };
    const flow = JSON.parse(raw) as Flow;
    if (flow.provider !== input.provider) return { kind: "error", code: "expired", to: startPage(flow) };
    if (input.error) return { kind: "error", code: input.error === "access_denied" ? "cancelled" : "provider", to: startPage(flow) };
    if (!input.code) return { kind: "error", code: "provider", to: startPage(flow) };

    let identity: ProviderIdentity;
    try {
      identity = await fetchIdentity(flow.provider, { code: input.code, codeVerifier: flow.codeVerifier, nonce: flow.nonce, redirectUri: flow.redirectUri });
    } catch (error) {
      const code: ProviderErrorCode = error instanceof ProviderError ? error.code : "provider";
      return { kind: "error", code, to: startPage(flow) };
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
      await redis.set(reauthKey(flow.sessionId), "1", "EX", FLOW_TTL_SECONDS);
      return { kind: "done", to: flow.next };
    }

    // Signing in.
    if (connected) {
      if (await twoStepService.isEnabled(connected.userId)) {
        const challengeToken = await twoStepService.createChallenge(connected.userId);
        const pendingId = await savePending({ kind: "two-step", provider: flow.provider, userId: connected.userId, challengeToken, next: flow.next });
        return { kind: "pending", pendingId, to: "/login/continue" };
      }
      const tokens = await startSession(connected.userId, input.client, "SIGNED_IN", method);
      return { kind: "signed-in", tokens, to: flow.next };
    }

    // Not connected: an email match never links by itself (FR-8).
    const owner = await prisma.user.findUnique({ where: { email: identity.email }, select: { id: true } });
    if (owner) {
      const pendingId = await savePending({ kind: "link", identity, userId: owner.id, next: flow.next });
      return { kind: "pending", pendingId, to: "/login/connect" };
    }
    const pendingId = await savePending({ kind: "signup", identity, next: flow.next });
    return { kind: "pending", pendingId, to: "/register/continue" };
  },

  async pending(pendingId: string | null): Promise<Pending> {
    const raw = pendingId ? await redis.get(pendingKey(pendingId)) : null;
    if (!raw) throw new AppError("NOT_FOUND", "That sign-in link has expired. Please try again.");
    return JSON.parse(raw) as Pending;
  },

  async consume(pendingId: string): Promise<void> {
    await redis.del(pendingKey(pendingId));
  },

  // The code step after a provider sign-in (FR-7): exactly as after a password.
  async twoStep(pendingId: string | null, code: string, client: Client): Promise<{ tokens: AuthTokens; to: string }> {
    const pending = await this.pending(pendingId);
    if (pending.kind !== "two-step") throw new AppError("BAD_REQUEST", "There is no code step waiting.");
    const userId = await twoStepService.completeChallenge(pending.challengeToken, code, { client });
    await this.consume(pendingId!);
    const tokens = await startSession(userId, client, "SIGNED_IN", METHOD[pending.provider]);
    return { tokens, to: pending.next };
  },
};
