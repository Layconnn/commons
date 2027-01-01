import type {
  ApiScope,
  ApiTokenView,
  CreatedToken,
  CreatePersonalTokenInput,
  CreateWorkspaceTokenInput,
  WorkspaceTokensView,
} from "@repo/validators/enterprise";
import type { ApiToken, Prisma } from "../../app/generated/prisma/client";

import { PERSONAL_TOKENS_PER_PERSON, WORKSPACE_TOKENS_PER_WORKSPACE } from "../../lib/enterprise/limits";
import { prisma } from "../db/prisma";
import { recordAudit, type RecordAuditInput } from "../enterprise/audit";
import { effectiveCapabilities, holdsCapability, requireCapability } from "../enterprise/capabilities";
import { fullMemberWhere } from "../enterprise/membership";
import { mintToken, tokenPrefix } from "../enterprise/tokens";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { activityActorLabel } from "../services/activity.service";

// Managing API tokens (H7 TDD, API; FRD FR-32 to FR-34). A personal token
// acts as its person in the workspaces they chose; a workspace token reads
// what every member can. Either way only the secret's hash is stored and the
// token itself is returned once. Creating and revoking write an admin event
// in every workspace the token reaches, in the same transaction.
//
// The owner's other tabs refresh through emitPersonalChange; the workspace's
// API page refreshes through the ids-only notices sent here.

type Tx = Prisma.TransactionClient;
export type TokenContext = { requestId: string; client: RecordAuditInput["client"] };

const DAY_MS = 24 * 60 * 60 * 1000;
// More than every member's limit in a large workspace; the page is not paged.
const WORKSPACE_LIST_MAX = 1000;
const NOT_FOUND = "Token not found.";

const active = (now: Date): Prisma.ApiTokenWhereInput => ({ revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });
const expiry = (days: number) => new Date(Date.now() + days * DAY_MS);

function view(token: ApiToken, extra: Pick<ApiTokenView, "workspaces" | "owner"> & Partial<ApiTokenView>): ApiTokenView {
  return {
    id: token.id, kind: token.kind, name: token.name, prefix: tokenPrefix(token.kind, token.id), lastFour: token.lastFour,
    scopes: token.scopes as ApiScope[], createdAt: token.createdAt, lastUsedAt: token.lastUsedAt, expiresAt: token.expiresAt, revokedAt: token.revokedAt,
    ...extra,
  };
}

// The person's workspaces where they may use the API right now.
async function apiWorkspaces(userId: string, among?: readonly string[]): Promise<Array<{ id: string; name: string }>> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { ...fullMemberWhere(undefined, userId), ...(among ? { workspaceId: { in: [...among] } } : {}) },
    select: { workspace: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
  const allowed = await Promise.all(memberships.map(async ({ workspace }) => holdsCapability(await effectiveCapabilities(workspace.id, userId), "USE_API")));
  return memberships.filter((_, index) => allowed[index]).map(({ workspace }) => workspace);
}

// One creation at a time per person or workspace, so the limit holds.
const lock = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`api-token:${key}`}))`;

async function actorOf(tx: Tx, userId: string) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  if (!user) throw new AppError("UNAUTHORIZED", "Authentication required.");
  return activityActorLabel(user);
}

export const apiTokenService = {
  async listMine(userId: string): Promise<ApiTokenView[]> {
    const tokens = await prisma.apiToken.findMany({
      where: { kind: "PERSONAL", userId, revokedAt: null },
      include: { blocks: { select: { workspaceId: true } } },
      orderBy: { createdAt: "desc" },
    });
    // Names only of workspaces they are still in; a token may outlive a membership.
    const memberships = tokens.length
      ? await prisma.workspaceMember.findMany({ where: fullMemberWhere(undefined, userId), select: { workspace: { select: { id: true, name: true } } } })
      : [];
    const names = new Map(memberships.map(({ workspace }) => [workspace.id, workspace.name]));
    return tokens.map(({ blocks, ...token }) => view(token, {
      workspaces: token.allWorkspaces ? "all" : token.workspaceIds.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])),
      owner: null,
      blockedIn: blocks.flatMap((block) => names.get(block.workspaceId) ?? []),
    }));
  },

  async createPersonal(userId: string, input: CreatePersonalTokenInput, context: TokenContext): Promise<CreatedToken> {
    const all = input.workspaceIds === "all";
    const wanted = input.workspaceIds === "all" ? undefined : [...new Set(input.workspaceIds)];
    const workspaces = await apiWorkspaces(userId, wanted);
    if (!workspaces.length || (wanted && workspaces.length !== wanted.length)) {
      throw new AppError("FORBIDDEN", wanted ? "You can't use the API in that workspace." : "You can't use the API in any of your workspaces.");
    }
    const minted = mintToken("PERSONAL");
    const scopes = [...new Set(input.scopes)];
    const token = await prisma.$transaction(async (tx) => {
      await lock(tx, userId);
      const count = await tx.apiToken.count({ where: { kind: "PERSONAL", userId, ...active(new Date()) } });
      if (count >= PERSONAL_TOKENS_PER_PERSON) throw new AppError("PRECONDITION_FAILED", `You can have up to ${PERSONAL_TOKENS_PER_PERSON} active tokens. Revoke one first.`);
      const label = await actorOf(tx, userId);
      const created = await tx.apiToken.create({
        data: {
          id: minted.id, kind: "PERSONAL", name: input.name, userId, allWorkspaces: all, workspaceIds: wanted ?? [], scopes,
          secretHash: minted.secretHash, lastFour: minted.lastFour, expiresAt: expiry(input.expiresInDays), createdById: userId, createdByLabel: label,
        },
      });
      for (const workspace of workspaces) {
        await recordAudit(tx, {
          workspaceId: workspace.id, actor: { type: "USER", userId, label }, action: "API_TOKEN_CREATED", target: { type: "TOKEN", id: created.id, label: created.name },
          details: { kind: "PERSONAL", scopes, expiresAt: created.expiresAt?.toISOString() }, client: context.client,
        });
      }
      return created;
    });
    for (const workspace of workspaces) emitLive({ k: "apitoken.changed", w: workspace.id, by: userId });
    return { token: view(token, { workspaces: all ? "all" : workspaces, owner: null, blockedIn: [] }), secret: minted.display };
  },

  async revokeMine(userId: string, input: { tokenId: string }, context: TokenContext): Promise<{ success: true }> {
    const token = await prisma.apiToken.findFirst({ where: { id: input.tokenId, kind: "PERSONAL", userId } });
    if (!token) throw new AppError("NOT_FOUND", NOT_FOUND);
    const workspaces = await apiWorkspaces(userId, token.allWorkspaces ? undefined : token.workspaceIds);
    const revoked = await prisma.$transaction(async (tx) => {
      // A second click or tab changes nothing and writes no second event.
      const { count } = await tx.apiToken.updateMany({ where: { id: token.id, revokedAt: null }, data: { revokedAt: new Date(), revokedById: userId } });
      if (!count) return false;
      for (const workspace of workspaces) {
        await recordAudit(tx, {
          workspaceId: workspace.id, actor: { type: "USER", userId }, action: "API_TOKEN_REVOKED", target: { type: "TOKEN", id: token.id, label: token.name },
          details: { kind: "PERSONAL" }, client: context.client,
        });
      }
      return true;
    });
    if (revoked) for (const workspace of workspaces) emitLive({ k: "apitoken.changed", w: workspace.id, by: userId });
    return { success: true };
  },

  async listWorkspace(userId: string, input: { workspaceId: string }, context: { requestId: string }): Promise<WorkspaceTokensView> {
    const { workspaceId } = input;
    await requireCapability(workspaceId, userId, "MANAGE_INTEGRATIONS", context.requestId);
    const [workspace, own, personal] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { id: true, name: true } }),
      prisma.apiToken.findMany({ where: { kind: "WORKSPACE", workspaceId, revokedAt: null }, orderBy: { createdAt: "desc" } }),
      prisma.apiToken.findMany({
        where: {
          kind: "PERSONAL",
          user: { closedAt: null, memberships: { some: fullMemberWhere(workspaceId) } }, // membership: full
          AND: [active(new Date()), { OR: [{ allWorkspaces: true }, { workspaceIds: { has: workspaceId } }] }],
        },
        include: { user: { select: { id: true, name: true, username: true } }, blocks: { where: { workspaceId }, select: { tokenId: true } } },
        orderBy: { createdAt: "desc" },
        take: WORKSPACE_LIST_MAX,
      }),
    ]);
    // Only the tokens of people who may use the API here reach this workspace.
    const owners = [...new Set(personal.flatMap((token) => token.userId ?? []))];
    const holders = new Set((await Promise.all(owners.map(async (id) => (holdsCapability(await effectiveCapabilities(workspaceId, id), "USE_API") ? id : null)))).filter(Boolean));
    return {
      workspaceTokens: own.map((token) => view(token, { workspaces: [workspace], owner: { id: token.createdById, label: token.createdByLabel } })),
      personalTokens: personal.filter((token) => holders.has(token.userId)).map(({ user, blocks, ...token }) => view(token, {
        // Which other workspaces it reaches is the owner's business.
        workspaces: token.allWorkspaces ? "all" : [workspace],
        owner: user ? { id: user.id, label: activityActorLabel(user) } : null,
        blockedHere: blocks.length > 0,
      })),
    };
  },

  async createWorkspace(userId: string, input: CreateWorkspaceTokenInput, context: TokenContext): Promise<CreatedToken> {
    const { workspaceId } = input;
    await requireCapability(workspaceId, userId, "MANAGE_INTEGRATIONS", context.requestId);
    const scopes = [...new Set(input.scopes)];
    // A token can't see more than its creator: the audit log needs its own capability.
    if (scopes.includes("audit:read")) await requireCapability(workspaceId, userId, "VIEW_AUDIT_LOG", context.requestId);
    const minted = mintToken("WORKSPACE");
    const { token, workspace } = await prisma.$transaction(async (tx) => {
      await lock(tx, workspaceId);
      const count = await tx.apiToken.count({ where: { kind: "WORKSPACE", workspaceId, ...active(new Date()) } });
      if (count >= WORKSPACE_TOKENS_PER_WORKSPACE) throw new AppError("PRECONDITION_FAILED", `A workspace can have up to ${WORKSPACE_TOKENS_PER_WORKSPACE} active tokens. Revoke one first.`);
      const label = await actorOf(tx, userId);
      const created = await tx.apiToken.create({
        data: {
          id: minted.id, kind: "WORKSPACE", name: input.name, workspaceId, scopes, secretHash: minted.secretHash, lastFour: minted.lastFour,
          expiresAt: expiry(input.expiresInDays), createdById: userId, createdByLabel: label,
        },
      });
      await recordAudit(tx, {
        workspaceId, actor: { type: "USER", userId, label }, action: "API_TOKEN_CREATED", target: { type: "TOKEN", id: created.id, label: created.name },
        details: { kind: "WORKSPACE", scopes, expiresAt: created.expiresAt?.toISOString() }, client: context.client,
      });
      return { token: created, workspace: await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { id: true, name: true } }) };
    });
    emitLive({ k: "apitoken.changed", w: workspaceId, by: userId });
    return { token: view(token, { workspaces: [workspace], owner: { id: token.createdById, label: token.createdByLabel } }), secret: minted.display };
  },

  // A workspace token stops for good; a member's personal token stops in this
  // workspace only (FR-33).
  async revokeWorkspace(userId: string, input: { workspaceId: string; tokenId: string }, context: TokenContext): Promise<{ success: true }> {
    const { workspaceId, tokenId } = input;
    await requireCapability(workspaceId, userId, "MANAGE_INTEGRATIONS", context.requestId);
    const token = await prisma.apiToken.findFirst({
      where: {
        id: tokenId,
        OR: [
          { kind: "WORKSPACE", workspaceId },
          { kind: "PERSONAL", user: { memberships: { some: fullMemberWhere(workspaceId) } }, OR: [{ allWorkspaces: true }, { workspaceIds: { has: workspaceId } }] }, // membership: full
        ],
      },
    });
    if (!token) throw new AppError("NOT_FOUND", NOT_FOUND);
    const changed = await prisma.$transaction(async (tx) => {
      const { count } = token.kind === "WORKSPACE"
        ? await tx.apiToken.updateMany({ where: { id: token.id, revokedAt: null }, data: { revokedAt: new Date(), revokedById: userId } })
        : await tx.apiTokenBlock.createMany({ data: [{ tokenId: token.id, workspaceId, blockedById: userId }], skipDuplicates: true });
      if (!count) return false;
      await recordAudit(tx, {
        workspaceId, actor: { type: "USER", userId }, action: "API_TOKEN_REVOKED", target: { type: "TOKEN", id: token.id, label: token.name },
        details: { kind: token.kind, ...(token.kind === "PERSONAL" ? { owner: token.createdByLabel, thisWorkspaceOnly: true } : {}) }, client: context.client,
      });
      return true;
    });
    if (changed) {
      emitLive({ k: "apitoken.changed", w: workspaceId, by: userId });
      if (token.userId) emitLive({ k: "apitoken.changed", u: token.userId, by: userId });
    }
    return { success: true };
  },
};
