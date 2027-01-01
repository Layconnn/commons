import type { SsoView, saveSsoConnectionInputSchema } from "@repo/validators/enterprise";
import type { z } from "zod";

import type { Prisma } from "../../app/generated/prisma/client";
import { SSO_FAILURES } from "../../lib/enterprise/sso-messages";
import { prisma } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { seal, unseal } from "../enterprise/seal";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { activityActorLabel } from "../services/activity.service";
import { requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { domainView } from "./domains";
import { affectedMemberCount, endSessionsWithoutSso } from "./enforcement";
import { ssoRedirectUri, startTestFlow } from "./flow";
import { SsoError, checkIssuer } from "./oidc";
import { lockForOwner, type SsoContext } from "./owner";

// The connection and its switches (H7 TDD, Single sign-on; FRD FR-57 to
// FR-59, FR-62). The owner's alone (MANAGE_SECURITY). The order is fixed:
// save, pass a test, turn on, require; a change to the issuer, client id or
// secret goes back to the start, so an untested connection is never on.

type Tx = Prisma.TransactionClient;
type SaveInput = z.output<typeof saveSsoConnectionInputSchema>;

const requireOwner = (userId: string, workspaceId: string, requestId: string) => requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, requestId);
const ownerActor = (userId: string) => ({ type: "USER" as const, userId, role: "OWNER" as const });

async function view(workspaceId: string, origin: string): Promise<SsoView> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { ssoEnabled: true, ssoRequired: true, ssoConnection: true, domains: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
  });
  if (!workspace) throw new AppError("NOT_FOUND", "Workspace not found.");
  const { ssoConnection: connection, domains } = workspace;
  const pending = domains.filter((row) => !row.verifiedAt).map((row) => row.domain);
  const [elsewhere, tester, affectedMembers] = await Promise.all([
    pending.length ? prisma.workspaceDomain.findMany({ where: { domain: { in: pending }, verifiedAt: { not: null }, workspaceId: { not: workspaceId } }, select: { domain: true } }) : [],
    connection?.testedById ? prisma.user.findUnique({ where: { id: connection.testedById }, select: { name: true, username: true } }) : null,
    affectedMemberCount(workspaceId),
  ]);
  const taken = new Set(elsewhere.map((row) => row.domain));
  return {
    workspaceId,
    redirectUri: ssoRedirectUri(origin),
    domains: domains.map((row) => domainView(row, taken.has(row.domain))),
    connection: connection ? { issuer: connection.issuer, clientId: connection.clientId, jitEnabled: connection.jitEnabled, configuredAt: connection.configuredAt, updatedAt: connection.updatedAt } : null,
    test: connection?.testedAt ? { testedAt: connection.testedAt, testedBy: { id: connection.testedById, label: tester ? activityActorLabel(tester) : "Former member" }, email: connection.testedEmail } : null,
    enabled: workspace.ssoEnabled,
    required: workspace.ssoRequired,
    affectedMembers,
  };
}

// SSO off takes the requirement with it (a CHECK holds them together).
async function turnOff(tx: Tx, workspaceId: string, userId: string, reason: string, context: SsoContext): Promise<void> {
  await tx.workspace.update({ where: { id: workspaceId }, data: { ssoEnabled: false, ssoRequired: false } });
  await recordAudit(tx, { workspaceId, actor: ownerActor(userId), action: "SSO_DISABLED", target: { type: "SSO", id: workspaceId, label: "Single sign-on" }, details: { reason }, client: context.client });
}

export const ssoService = {
  async get(userId: string, workspaceId: string, context: SsoContext): Promise<SsoView> {
    await requireOwner(userId, workspaceId, context.requestId);
    return view(workspaceId, context.origin);
  },

  async saveConnection(userId: string, input: SaveInput, context: SsoContext): Promise<SsoView> {
    await requireOwner(userId, input.workspaceId, context.requestId);
    const { workspaceId, clientId, jitEnabled } = input;
    const stored = await prisma.ssoConnection.findUnique({ where: { workspaceId } });
    const clientSecret = input.clientSecret ?? (stored ? unsealed(stored.clientSecretSealed) : null);
    if (!clientSecret) throw new AppError("BAD_REQUEST", "Enter the client secret.");
    const settingsOnly = stored && !input.clientSecret && stored.issuer === input.issuer && stored.clientId === clientId;
    // The address is checked before the secret is ever sent anywhere.
    const issuer = settingsOnly ? stored.issuer : await checkIssuer(input.issuer, clientId, clientSecret);
    // A stored secret never goes to another provider.
    if (stored && !input.clientSecret && stored.issuer !== issuer) throw new AppError("BAD_REQUEST", "Enter the client secret of the new issuer.");
    const reset = !stored || Boolean(input.clientSecret) || stored.issuer !== issuer || stored.clientId !== clientId;

    await prisma.$transaction(async (tx) => {
      const workspace = await lockForOwner(tx, workspaceId, userId);
      const current = await tx.ssoConnection.findUnique({ where: { workspaceId }, select: { clientSecretSealed: true } });
      if (current?.clientSecretSealed !== stored?.clientSecretSealed) throw new AppError("CONFLICT", "The connection changed in another tab. Check it and save again.");
      const now = new Date();
      const values = { issuer, clientId, jitEnabled, configuredById: userId, configuredAt: now, ...(reset ? { testedAt: null, testedById: null, testedEmail: null } : {}) };
      const clientSecretSealed = input.clientSecret ? seal(input.clientSecret, "sso-client-secret") : undefined;
      if (stored) await tx.ssoConnection.update({ where: { workspaceId }, data: { ...values, clientSecretSealed } });
      else await tx.ssoConnection.create({ data: { workspaceId, ...values, clientSecretSealed: clientSecretSealed! } });
      await recordAudit(tx, {
        workspaceId, actor: ownerActor(userId), action: "SSO_CONFIGURED", target: { type: "SSO", id: workspaceId, label: new URL(issuer).host },
        // Says that the secret changed, never what it is.
        details: { issuer, clientId, jitEnabled, replacedCredentials: Boolean(stored && input.clientSecret) }, client: context.client,
      });
      if (reset && workspace.ssoEnabled) await turnOff(tx, workspaceId, userId, "connection changed", context);
    });
    emitLive({ k: "sso.changed", w: workspaceId, by: userId });
    return view(workspaceId, context.origin);
  },

  // Linked identities stay with their people: the same provider, connected
  // again, signs them in without a new proof.
  async removeConnection(userId: string, workspaceId: string, context: SsoContext): Promise<SsoView> {
    await requireOwner(userId, workspaceId, context.requestId);
    await prisma.$transaction(async (tx) => {
      await lockForOwner(tx, workspaceId, userId);
      const { count } = await tx.ssoConnection.deleteMany({ where: { workspaceId } });
      if (!count) throw new AppError("NOT_FOUND", "The connection was already removed.");
      await turnOff(tx, workspaceId, userId, "connection removed", context);
    });
    emitLive({ k: "sso.changed", w: workspaceId, by: userId });
    return view(workspaceId, context.origin);
  },

  async startTest(userId: string, workspaceId: string, context: SsoContext): Promise<{ url: string; state: string }> {
    await requireOwner(userId, workspaceId, context.requestId);
    const [user, connection, verified] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }),
      prisma.ssoConnection.findUnique({ where: { workspaceId }, select: { workspaceId: true } }),
      prisma.workspaceDomain.count({ where: { workspaceId, verifiedAt: { not: null } } }),
    ]);
    if (!connection) throw new AppError("BAD_REQUEST", "Save the connection first.");
    if (!verified) throw new AppError("BAD_REQUEST", "Verify a domain first. A test passes only with an address at a verified domain.");
    try {
      return await startTestFlow({ workspaceId, userId, email: user.email, origin: context.origin });
    } catch (error) {
      if (error instanceof SsoError) throw new AppError("BAD_REQUEST", SSO_FAILURES[error.failure]);
      throw error;
    }
  },

  async setEnabled(userId: string, input: { workspaceId: string; enabled: boolean }, context: SsoContext): Promise<SsoView> {
    await requireOwner(userId, input.workspaceId, context.requestId);
    const { workspaceId, enabled } = input;
    const changed = await prisma.$transaction(async (tx) => {
      const workspace = await lockForOwner(tx, workspaceId, userId);
      if (workspace.ssoEnabled === enabled) return false;
      if (!enabled) {
        await turnOff(tx, workspaceId, userId, "turned off", context);
        return true;
      }
      await requireTested(tx, workspaceId);
      await tx.workspace.update({ where: { id: workspaceId }, data: { ssoEnabled: true } });
      await recordAudit(tx, { workspaceId, actor: ownerActor(userId), action: "SSO_ENABLED", target: { type: "SSO", id: workspaceId, label: "Single sign-on" }, client: context.client });
      return true;
    });
    if (changed) emitLive({ k: "sso.changed", w: workspaceId, by: userId });
    return view(workspaceId, context.origin);
  },

  // FR-62: the person who requires it has signed in with it themselves, so
  // a provider that works for nobody can't lock everyone out.
  async setRequired(userId: string, input: { workspaceId: string; required: boolean }, context: SsoContext): Promise<SsoView> {
    await requireOwner(userId, input.workspaceId, context.requestId);
    const { workspaceId, required } = input;
    const changed = await prisma.$transaction(async (tx) => {
      const workspace = await lockForOwner(tx, workspaceId, userId);
      if (workspace.ssoRequired === required) return false;
      if (required) {
        if (!workspace.ssoEnabled) throw new AppError("BAD_REQUEST", "Turn on SSO first.");
        const connection = await requireTested(tx, workspaceId);
        if (connection.testedById !== userId) throw new AppError("BAD_REQUEST", "Run Test sign-in yourself before you require SSO.");
      }
      await tx.workspace.update({ where: { id: workspaceId }, data: { ssoRequired: required } });
      await recordAudit(tx, { workspaceId, actor: ownerActor(userId), action: "SSO_ENFORCED", target: { type: "SSO", id: workspaceId, label: "Require SSO" }, details: { required }, client: context.client });
      return true;
    });
    if (changed) {
      // New password, Google and GitHub sign-ins are refused from the commit
      // on; then the sessions that began that way end.
      if (required) await endSessionsWithoutSso(workspaceId, userId);
      emitLive({ k: "sso.changed", w: workspaceId, by: userId });
    }
    return view(workspaceId, context.origin);
  },
};

async function requireTested(tx: Tx, workspaceId: string) {
  const connection = await tx.ssoConnection.findUnique({ where: { workspaceId }, select: { testedAt: true, testedById: true } });
  if (!connection) throw new AppError("BAD_REQUEST", "Save the connection first.");
  if (!connection.testedAt) throw new AppError("BAD_REQUEST", "Run Test sign-in first.");
  if (!(await tx.workspaceDomain.count({ where: { workspaceId, verifiedAt: { not: null } } }))) throw new AppError("BAD_REQUEST", "Verify a domain first.");
  return connection;
}

// A sealing key that changed makes the stored secret unreadable: ask again.
function unsealed(sealed: string): string | null {
  try {
    return unseal(sealed, "sso-client-secret");
  } catch {
    return null;
  }
}
