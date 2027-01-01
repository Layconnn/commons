import { Prisma } from "../../app/generated/prisma/client";
import { SSO_FAILURES, guestMessage, type SsoFailure } from "../../lib/enterprise/sso-messages";
import { suggestUsername } from "../auth/provider-profile";
import { prisma, prismaTx } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { AppError } from "../errors/app-error";
import { startSession, type AuthTokens } from "../services/auth.service";
import { memberLabel, recordActivity } from "../services/activity.service";
import { joinDefaultChannels } from "../services/conversation-membership";
import { recordSecurityEvent, type Client } from "../services/session.service";
import { invalidateMembershipCaches } from "../services/workspace.service";
import { SsoError, type SsoClaims } from "./oidc";

// From a checked SSO identity to a session (H7 TDD, Single sign-on; FRD
// FR-61, FR-63), in this order: an identity already linked (by issuer and
// subject) signs its account in; an account with the same email must first
// prove it is the same person; otherwise a managed account is created when
// the connection allows it. Commons' own two-step isn't asked: the identity
// provider handles it.

// The identity, with the workspace whose connection checked it.
export type SsoIdentityClaim = SsoClaims & { workspaceId: string; workspaceName: string };
export type SsoClient = Client & { ip: string | null };

export type SsoSignInResult =
  | { kind: "signed-in"; userId: string; tokens: AuthTokens }
  // An existing account to prove before it is linked (the H1 rule).
  | { kind: "link"; userId: string };

const isUnique = (error: unknown): error is Prisma.PrismaClientKnownRequestError => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

// A guest or a person the organization deactivated never gets in by SSO.
async function refuseIfBarred(tx: Prisma.TransactionClient, workspaceId: string, userId: string): Promise<{ member: boolean }> {
  const [membership, scim] = await Promise.all([
    // membership: guest-aware (a guest is refused below)
    tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { role: true } }),
    tx.scimIdentity.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { active: true } }),
  ]);
  if (scim && !scim.active) throw new SsoError("deactivated");
  if (membership?.role === "GUEST") throw new SsoError("guest");
  return { member: Boolean(membership) };
}

async function addMember(tx: Prisma.TransactionClient, workspaceId: string, userId: string): Promise<void> {
  // membership: full (a write)
  await tx.workspaceMember.create({ data: { workspaceId, userId, role: "MEMBER" } });
  await joinDefaultChannels(tx, workspaceId, userId);
  const label = await memberLabel(tx, userId);
  await recordActivity(tx, { workspaceId, actorUserId: userId, actorLabel: label, kind: "MEMBER_ADDED", subjectType: "MEMBER", subjectId: userId, summary: { member: label, role: "MEMBER", via: "sso" } });
}

async function recordSignIn(tx: Prisma.TransactionClient, claim: SsoIdentityClaim, userId: string, client: SsoClient, details: Record<string, unknown> = {}): Promise<void> {
  await tx.ssoIdentity.updateMany({ where: { issuer: claim.issuer, subject: claim.subject }, data: { lastSignInAt: new Date(), email: claim.email } });
  await recordAudit(tx, { workspaceId: claim.workspaceId, actor: { type: "USER", userId }, action: "SSO_SIGN_IN", target: { type: "SSO", id: userId, label: claim.email }, details: { email: claim.email, ...details }, client });
}

// A linked account: membership if they have none, then the session.
async function signIn(claim: SsoIdentityClaim, userId: string, client: SsoClient): Promise<Extract<SsoSignInResult, { kind: "signed-in" }>> {
  const joined = await prisma.$transaction(async (tx) => {
    const { member } = await refuseIfBarred(tx, claim.workspaceId, userId);
    if (!member) await addMember(tx, claim.workspaceId, userId);
    await recordSignIn(tx, claim, userId, client, member ? {} : { joined: true });
    return !member;
  });
  if (joined) await invalidateMembershipCaches(claim.workspaceId, userId);
  return { kind: "signed-in", userId, tokens: await startSession(userId, client, "SIGNED_IN", "SSO", claim.workspaceId) };
}

// One identity per person in a workspace: a new subject (the provider was
// replaced) takes the old one's place.
async function link(claim: SsoIdentityClaim, userId: string, client: SsoClient): Promise<void> {
  const { workspaceId, issuer, subject, email } = claim;
  await prisma.ssoIdentity.upsert({
    where: { workspaceId_userId: { workspaceId, userId } },
    create: { workspaceId, userId, issuer, subject, email },
    update: { issuer, subject, email },
  });
  await recordSecurityEvent(userId, "SSO_LINKED", { client, method: "SSO" });
}

const USERNAME_TRIES = 4;

async function createManaged(claim: SsoIdentityClaim, client: SsoClient): Promise<string | null> {
  const taken = async (candidates: string[]) => new Set((await prisma.user.findMany({ where: { username: { in: candidates } }, select: { username: true } })).map((row) => row.username));
  for (let attempt = 0; attempt < USERNAME_TRIES; attempt += 1) {
    const username = await suggestUsername({ login: null, name: claim.name, email: claim.email }, taken);
    try {
      const userId = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { email: claim.email, username, name: claim.name, managedByWorkspaceId: claim.workspaceId }, select: { id: true } });
        await tx.ssoIdentity.create({ data: { workspaceId: claim.workspaceId, userId: user.id, issuer: claim.issuer, subject: claim.subject, email: claim.email } });
        await addMember(tx, claim.workspaceId, user.id);
        await recordSignIn(tx, claim, user.id, client, { joined: true, created: true });
        return user.id;
      });
      await invalidateMembershipCaches(claim.workspaceId, userId);
      await recordSecurityEvent(userId, "ACCOUNT_CREATED", { client, method: "SSO" });
      return userId;
    } catch (error) {
      if (!isUnique(error)) throw error;
      // The username: try the next one. The email or the identity: someone
      // else just made this account, so start the order again.
      if (!/username/.test(JSON.stringify(error.meta ?? {}))) return null;
    }
  }
  return null;
}

export async function completeSsoSignIn(claim: SsoIdentityClaim, options: { jitEnabled: boolean; client: SsoClient }, retry = true): Promise<SsoSignInResult> {
  const { client } = options;
  const linked = await prisma.ssoIdentity.findUnique({ where: { issuer_subject: { issuer: claim.issuer, subject: claim.subject } }, select: { userId: true } });
  if (linked) return signIn(claim, linked.userId, client);

  const existing = await prisma.user.findUnique({
    where: { email: claim.email },
    select: { id: true, passwordHash: true, managedByWorkspaceId: true, _count: { select: { oauthAccounts: true } } },
  });
  if (existing) {
    await refuseIfBarred(prismaTx, claim.workspaceId, existing.id);
    const canProve = Boolean(existing.passwordHash) || existing._count.oauthAccounts > 0;
    if (canProve) return { kind: "link", userId: existing.id };
    // An account this workspace created (SCIM, or SSO with an earlier
    // provider) has no other way in and is the workspace's to link.
    if (existing.managedByWorkspaceId !== claim.workspaceId) throw new SsoError("no_proof");
    await link(claim, existing.id, client);
    return signIn(claim, existing.id, client);
  }

  if (!options.jitEnabled) throw new SsoError("not_invited");
  const userId = await createManaged(claim, client);
  if (!userId) {
    if (retry) return completeSsoSignIn(claim, options, false);
    throw new SsoError("provider", "account_conflict");
  }
  return { kind: "signed-in", userId, tokens: await startSession(userId, client, "SIGNED_IN", "SSO", claim.workspaceId) };
}

// After the one-time proof (password with two-step, Google or GitHub): the
// identity is linked and the session is an SSO one. The connection may have
// changed while the person was proving it.
export async function finishSsoLink(claim: SsoIdentityClaim, userId: string, client: Client): Promise<AuthTokens> {
  const connection = await prisma.ssoConnection.findUnique({ where: { workspaceId: claim.workspaceId }, select: { issuer: true, workspace: { select: { ssoEnabled: true } } } });
  if (!connection?.workspace.ssoEnabled || connection.issuer !== claim.issuer) throw new AppError("NOT_FOUND", "Single sign-on changed while you were signing in. Please try again.");
  const withIp: SsoClient = { ip: null, ...client };
  try {
    await refuseIfBarred(prismaTx, claim.workspaceId, userId);
    await link(claim, userId, withIp);
    return (await signIn(claim, userId, withIp)).tokens;
  } catch (error) {
    if (isUnique(error)) throw new AppError("CONFLICT", "That identity is already connected to another Commons account.");
    if (error instanceof SsoError) throw new AppError("FORBIDDEN", ssoFailureMessage(error.failure, claim.workspaceName));
    throw error;
  }
}

// The sentence for a failure, naming the workspace where that helps.
export function ssoFailureMessage(failure: SsoFailure, workspaceName: string | null): string {
  return failure === "guest" && workspaceName ? guestMessage(workspaceName) : SSO_FAILURES[failure];
}
