import type { ApiScope } from "@repo/validators/enterprise";
import type { ApiToken } from "../../app/generated/prisma/client";

import { API_RATE } from "../../lib/enterprise/limits";
import { prisma, prismaTx } from "../db/prisma";
import { effectiveCapabilities, holdsCapability } from "../enterprise/capabilities";
import type { FullRole } from "../enterprise/membership";
import { verifyToken } from "../enterprise/tokens";
import { checkRateLimit, type RateLimitState } from "../middleware/rateLimit";
import { RestError } from "./errors";
import { heldWorkspaces, twoStepNeededMessage } from "../two-step/context";

// Who is calling the REST API, and where they may go (H7 TDD, API; FRD FR-34,
// FR-36, FR-38). Only personal and workspace tokens are accepted: a session
// cookie or session JWT never is. Every check reads the database on every
// request, so a revoked token, a closed account, a lost membership or a lost
// USE_API stops the next call.

export type RestActor =
  | { kind: "person"; userId: string; user: { id: string; name: string | null; username: string }; token: ApiToken }
  | { kind: "workspace"; workspaceId: string; token: ApiToken };

const MISSING = "Send an API token: Authorization: Bearer cmns_…";
const INVALID = "This token is not valid, has expired or was revoked.";
const NO_ACCESS = "This token can't use this workspace.";

export async function authenticateRest(headers: Headers): Promise<RestActor> {
  const match = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization")?.trim() ?? "");
  if (!match) throw new RestError("unauthorized", MISSING);
  const verified = await verifyToken(prismaTx, match[1]!, ["PERSONAL", "WORKSPACE"]);
  // One answer for every reason, so a caller learns nothing about a token's state.
  if (!verified.ok) throw new RestError("unauthorized", INVALID);
  const { token } = verified;
  if (token.kind === "WORKSPACE" && token.workspaceId) return { kind: "workspace", workspaceId: token.workspaceId, token };
  const user = token.userId
    ? await prisma.user.findUnique({ where: { id: token.userId }, select: { id: true, name: true, username: true, closedAt: true, erasedAt: true } })
    : null;
  if (!user || user.closedAt || user.erasedAt) throw new RestError("forbidden", "The person this token belongs to has closed their account.");
  return { kind: "person", userId: user.id, user: { id: user.id, name: user.name, username: user.username }, token };
}

export function requireScope(actor: RestActor, scope: ApiScope | null): void {
  if (scope && !actor.token.scopes.includes(scope)) throw new RestError("insufficient_scope", `This needs a token with the ${scope} scope.`);
}

export type Reach = { ok: true; role: FullRole | null } | { ok: false; member: boolean };

// Whether the token works in a workspace, and as which role. `member` tells a
// refusal inside a workspace the person belongs to from one outside it.
export async function reachOf(actor: RestActor, workspaceId: string): Promise<Reach> {
  if (actor.kind === "workspace") return actor.workspaceId === workspaceId ? { ok: true, role: null } : { ok: false, member: false };
  if (!actor.token.allWorkspaces && !actor.token.workspaceIds.includes(workspaceId)) return { ok: false, member: false };
  const [effective, block] = await Promise.all([
    effectiveCapabilities(workspaceId, actor.userId),
    prisma.apiTokenBlock.findUnique({ where: { tokenId_workspaceId: { tokenId: actor.token.id, workspaceId } }, select: { tokenId: true } }),
  ]);
  if (!effective) return { ok: false, member: false };
  return block || !holdsCapability(effective, "USE_API") ? { ok: false, member: true } : { ok: true, role: effective.role };
}

// A workspace in the address answers 403; an item whose workspace the caller
// is not in answers 404, as everywhere else, so an id reveals nothing.
export async function requireReach(actor: RestActor, workspaceId: string, item: string | null): Promise<void> {
  const reach = await reachOf(actor, workspaceId);
  if (reach.ok) return;
  if (item && !reach.member) throw new RestError("not_found", `${item} not found.`);
  const waiting = actor.kind === "person" ? heldWorkspaces(actor.userId).get(workspaceId) : undefined;
  throw new RestError("forbidden", waiting === undefined ? NO_ACCESS : twoStepNeededMessage(waiting));
}

// The budgets of one request. The headers report whichever is closest to its limit.
export class RestBudget {
  tightest: RateLimitState | null = null;

  constructor(private readonly requestId: string) {}

  private take(states: RateLimitState[]): void {
    for (const state of states) {
      if (!this.tightest || state.remaining < this.tightest.remaining || (!state.allowed && this.tightest.allowed)) this.tightest = state;
    }
    if (states.some((state) => !state.allowed)) throw new RestError("rate_limited", "Too many requests. Wait for the time in Retry-After, then try again.");
  }

  async token(tokenId: string, write: boolean): Promise<void> {
    const { windowSeconds } = API_RATE;
    this.take(await Promise.all([
      checkRateLimit({ routeKey: "api-token", limit: API_RATE.perToken, windowSeconds }, tokenId, this.requestId),
      ...(write ? [checkRateLimit({ routeKey: "api-token-write", limit: API_RATE.writesPerToken, windowSeconds }, tokenId, this.requestId)] : []),
    ]));
  }

  // After the access check, so a token from outside can't use up a workspace's budget.
  async workspace(workspaceId: string): Promise<void> {
    this.take([await checkRateLimit({ routeKey: "api-workspace", limit: API_RATE.perWorkspace, windowSeconds: API_RATE.windowSeconds }, workspaceId, this.requestId)]);
  }

  headers(now = Date.now()): Record<string, string> {
    if (!this.tightest) return {};
    const { allowed, limit, remaining, resetAt } = this.tightest;
    return {
      "x-ratelimit-limit": String(limit),
      "x-ratelimit-remaining": String(remaining),
      "x-ratelimit-reset": String(Math.ceil(resetAt / 1000)),
      ...(allowed ? {} : { "retry-after": String(Math.max(1, Math.ceil((resetAt - now) / 1000))) }),
    };
  }
}
