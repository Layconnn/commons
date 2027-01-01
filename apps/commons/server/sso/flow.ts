import { timingSafeEqual } from "node:crypto";

import { SSO_FLOW_SECONDS } from "../../lib/enterprise/limits";
import { emailDomain } from "../../lib/enterprise/public-email-domains";
import type { SsoFailure } from "../../lib/enterprise/sso-messages";
import { redis } from "../cache/redis";
import { prisma } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { emitLive } from "../live/publish";
import type { AuthTokens } from "../services/auth.service";
import { oauthService, safePath } from "../services/oauth.service";
import { SsoError, authorizationRequest, fingerprint, readIdentity, type ConnectionSecrets, type FlowChecks } from "./oidc";
import { completeSsoSignIn, ssoFailureMessage, type SsoClient } from "./sign-in";

// An SSO flow from the redirect out to the callback back (H7 TDD, Single
// sign-on; FRD FR-58 to FR-61). Flows live 10 minutes in Redis, are used
// once and belong to the browser that started them (its state cookie).

type Flow = FlowChecks & {
  workspaceId: string;
  intent: "signin" | "test";
  // The connection the flow started with; a change meanwhile ends it.
  connection: string;
  next: string;
  // The owner running a test: the callback has no session of its own, since
  // the session cookies don't travel back from the provider.
  userId?: string;
};

const flowKey = (state: string) => `auth:sso:flow:${state}`;

export const CALLBACK_PATH = "/api/auth/sso/callback";
export const ssoRedirectUri = (origin: string) => `${origin}${CALLBACK_PATH}`;
export const settingsPath = (workspaceId: string) => `/workspace/${workspaceId}/settings/sso`;

const secrets = { issuer: true, clientId: true, clientSecretSealed: true } as const;

async function begin(connection: ConnectionSecrets, input: Pick<Flow, "workspaceId" | "intent" | "next" | "userId"> & { origin: string; email?: string }): Promise<{ url: string; state: string }> {
  const { url, checks } = await authorizationRequest(connection, ssoRedirectUri(input.origin), input.email);
  const flow: Flow = { ...checks, workspaceId: input.workspaceId, intent: input.intent, connection: fingerprint(connection), next: input.next, ...(input.userId ? { userId: input.userId } : {}) };
  await redis.set(flowKey(checks.state), JSON.stringify(flow), "EX", SSO_FLOW_SECONDS);
  return { url, state: checks.state };
}

// The workspace whose SSO signs in this email: it verified the domain and
// turned SSO on (FR-59).
async function connectionFor(email: string) {
  const domain = emailDomain(email);
  if (!domain) return null;
  const row = await prisma.workspaceDomain.findFirst({
    where: { domain, verifiedAt: { not: null }, workspace: { ssoEnabled: true, ssoConnection: { isNot: null } } },
    select: { workspaceId: true, workspace: { select: { ssoConnection: { select: secrets } } } },
  });
  return row?.workspace.ssoConnection ? { workspaceId: row.workspaceId, connection: row.workspace.ssoConnection } : null;
}

export const lookupSso = async (email: string): Promise<{ sso: boolean }> => ({ sso: Boolean(await connectionFor(email)) });

export async function startSignIn(input: { email: string; next?: string | null; origin: string }): Promise<{ url: string; state: string }> {
  const found = await connectionFor(input.email);
  if (!found) throw new SsoError("unavailable");
  return begin(found.connection, { workspaceId: found.workspaceId, intent: "signin", next: safePath(input.next), email: input.email, origin: input.origin });
}

// For startTest, which has checked the owner.
export async function startTestFlow(input: { workspaceId: string; userId: string; email: string; origin: string }): Promise<{ url: string; state: string }> {
  const connection = await prisma.ssoConnection.findUnique({ where: { workspaceId: input.workspaceId }, select: secrets });
  if (!connection) throw new SsoError("changed");
  return begin(connection, { workspaceId: input.workspaceId, intent: "test", next: settingsPath(input.workspaceId), userId: input.userId, email: input.email, origin: input.origin });
}

function sameValue(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export type SsoOutcome =
  | { kind: "signed-in"; tokens: AuthTokens; to: string }
  | { kind: "pending"; pendingId: string; to: string }
  | { kind: "tested"; to: string }
  | { kind: "error"; failure: SsoFailure; message: string; to: string; test: boolean };

export async function finishFlow(input: { params: URLSearchParams; cookieState: string | null; client: SsoClient }): Promise<SsoOutcome> {
  const expired = { kind: "error" as const, failure: "expired" as const, message: ssoFailureMessage("expired", null), to: "/login", test: false };
  const state = input.params.get("state");
  if (!state || !input.cookieState || !sameValue(state, input.cookieState)) return expired;
  const raw = await redis.getdel(flowKey(state));
  if (!raw) return expired;
  const flow = JSON.parse(raw) as Flow;
  const test = flow.intent === "test";

  const workspace = await prisma.workspace.findUnique({
    where: { id: flow.workspaceId },
    select: { id: true, name: true, ssoEnabled: true, ssoConnection: { select: { ...secrets, jitEnabled: true } }, domains: { where: { verifiedAt: { not: null } }, select: { domain: true } } },
  });
  if (!workspace) return expired;

  let email: string | null = null;
  try {
    const connection = workspace.ssoConnection;
    if (!connection || fingerprint(connection) !== flow.connection || (!test && !workspace.ssoEnabled)) throw new SsoError("changed");
    const refused = input.params.get("error");
    if (refused) throw new SsoError(refused === "access_denied" ? "cancelled" : "provider", /^[\w.-]{1,60}$/.test(refused) ? refused : null);
    if (!input.params.get("code")) throw new SsoError("provider", "no_answer");

    const claims = await readIdentity(connection, input.params, flow);
    email = claims.email;
    // The workspace speaks only for addresses at the domains it proved (FR-60).
    const domain = emailDomain(email);
    if (!workspace.domains.some((row) => row.domain === domain)) throw new SsoError("wrong_domain");

    if (test) {
      await recordTest(flow, connection, email, input.client);
      return { kind: "tested", to: `${flow.next}?test=passed` };
    }
    const claim = { ...claims, workspaceId: workspace.id, workspaceName: workspace.name };
    const result = await completeSsoSignIn(claim, { jitEnabled: connection.jitEnabled, client: input.client });
    if (result.kind === "link") {
      const pendingId = await oauthService.savePending({ kind: "sso-link", identity: claim, userId: result.userId, next: flow.next });
      return { kind: "pending", pendingId, to: "/login/connect" };
    }
    return { kind: "signed-in", tokens: result.tokens, to: flow.next };
  } catch (error) {
    if (!(error instanceof SsoError)) throw error;
    const reason = error;
    await prisma.$transaction((tx) => recordAudit(tx, {
      workspaceId: workspace.id,
      actor: test ? { type: "USER", userId: flow.userId } : { type: "USER", label: email ?? "Someone signing in" },
      action: "SSO_SIGN_IN_FAILED",
      target: { type: "SSO", label: email ?? undefined },
      details: { reason: reason.failure, detail: reason.detail, email, test },
      client: input.client,
    }));
    return { kind: "error", failure: reason.failure, message: ssoFailureMessage(reason.failure, workspace.name), to: test ? flow.next : "/login", test };
  }
}

// FR-58: counts only for the connection the flow started with.
async function recordTest(flow: Flow, connection: ConnectionSecrets, email: string, client: SsoClient): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.ssoConnection.updateMany({
      where: { workspaceId: flow.workspaceId, issuer: connection.issuer, clientId: connection.clientId, clientSecretSealed: connection.clientSecretSealed },
      data: { testedAt: new Date(), testedById: flow.userId, testedEmail: email },
    });
    if (!count) throw new SsoError("changed");
    await recordAudit(tx, { workspaceId: flow.workspaceId, actor: { type: "USER", userId: flow.userId }, action: "SSO_TESTED", target: { type: "SSO", id: flow.workspaceId, label: email }, details: { email }, client });
  });
  emitLive({ k: "sso.changed", w: flow.workspaceId });
}
