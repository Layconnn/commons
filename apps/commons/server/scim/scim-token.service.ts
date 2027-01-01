import type { ApiTokenView, CreatedToken, ScimView } from "@repo/validators/enterprise";

import type { ApiToken, Prisma } from "../../app/generated/prisma/client";
import { SCIM_TOKENS_PER_WORKSPACE } from "../../lib/enterprise/limits";
import { prisma, prismaTx } from "../db/prisma";
import { recordAudit, type RecordAuditInput } from "../enterprise/audit";
import { mintToken, tokenPrefix } from "../enterprise/tokens";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { memberLabel } from "../services/activity.service";
import { requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { scimBaseUrl } from "./base-url";

// SCIM tokens (H7 TDD, SCIM; FRD FR-64): the owner's alone. The token leaves
// the server once, when it is created; only its hash is stored.

export type ScimTokenContext = { requestId: string; client?: RecordAuditInput["client"] };

const requireOwner = (workspaceId: string, userId: string, requestId: string) => requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, requestId);

const active = (workspaceId: string) => ({ workspaceId, kind: "SCIM", revokedAt: null }) satisfies Prisma.ApiTokenWhereInput;

const tokenView = (row: ApiToken): ApiTokenView => ({
  id: row.id, kind: "SCIM", name: row.name, prefix: tokenPrefix("SCIM", row.id), lastFour: row.lastFour, scopes: [], workspaces: [],
  owner: { id: row.createdById, label: row.createdByLabel }, createdAt: row.createdAt, lastUsedAt: row.lastUsedAt, expiresAt: row.expiresAt, revokedAt: row.revokedAt,
});

async function missingFor(db: Prisma.TransactionClient, workspaceId: string): Promise<ScimView["missing"]> {
  const [domains, connections] = await Promise.all([
    db.workspaceDomain.count({ where: { workspaceId, verifiedAt: { not: null } } }),
    db.ssoConnection.count({ where: { workspaceId } }),
  ]);
  return [...(domains ? [] : ["domain" as const]), ...(connections ? [] : ["connection" as const])];
}

export const scimTokenService = {
  async get(userId: string, workspaceId: string, requestId: string): Promise<ScimView> {
    await requireOwner(workspaceId, userId, requestId);
    const [missing, tokens] = await Promise.all([
      missingFor(prismaTx, workspaceId),
      prisma.apiToken.findMany({ where: active(workspaceId), orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    ]);
    return { workspaceId, baseUrl: scimBaseUrl(), requirementsMet: !missing.length, missing, tokens: tokens.map(tokenView) };
  },

  async create(userId: string, input: { workspaceId: string; name: string }, context: ScimTokenContext): Promise<CreatedToken> {
    const { workspaceId, name } = input;
    await requireOwner(workspaceId, userId, context.requestId);
    const minted = mintToken("SCIM");
    const row = await prisma.$transaction(async (tx) => {
      // One at a time per workspace, so the limit holds.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`scim-tokens:${workspaceId}`}))`;
      if ((await missingFor(tx, workspaceId)).length) throw new AppError("PRECONDITION_FAILED", "Verify a domain and save a single sign-on connection first.");
      if ((await tx.apiToken.count({ where: active(workspaceId) })) >= SCIM_TOKENS_PER_WORKSPACE) {
        throw new AppError("CONFLICT", `A workspace can have ${SCIM_TOKENS_PER_WORKSPACE} SCIM tokens. Revoke one to add another.`);
      }
      const created = await tx.apiToken.create({
        data: { id: minted.id, kind: "SCIM", name, workspaceId, scopes: [], secretHash: minted.secretHash, lastFour: minted.lastFour, createdById: userId, createdByLabel: await memberLabel(tx, userId) },
      });
      await recordAudit(tx, { workspaceId, actor: { type: "USER", userId }, action: "SCIM_TOKEN_CREATED", target: { type: "TOKEN", id: created.id, label: name }, client: context.client });
      return created;
    });
    emitLive({ k: "sso.changed", w: workspaceId, by: userId });
    return { token: tokenView(row), secret: minted.display };
  },

  async revoke(userId: string, input: { workspaceId: string; tokenId: string }, context: ScimTokenContext): Promise<{ success: true }> {
    const { workspaceId, tokenId } = input;
    await requireOwner(workspaceId, userId, context.requestId);
    await prisma.$transaction(async (tx) => {
      const token = await tx.apiToken.findFirst({ where: { ...active(workspaceId), id: tokenId }, select: { name: true } });
      const { count } = await tx.apiToken.updateMany({ where: { ...active(workspaceId), id: tokenId }, data: { revokedAt: new Date(), revokedById: userId } });
      if (!token || count !== 1) throw new AppError("NOT_FOUND", "Token not found.");
      await recordAudit(tx, { workspaceId, actor: { type: "USER", userId }, action: "SCIM_TOKEN_REVOKED", target: { type: "TOKEN", id: tokenId, label: token.name }, client: context.client });
    });
    emitLive({ k: "sso.changed", w: workspaceId, by: userId });
    return { success: true };
  },
};
