import { Prisma } from "../../app/generated/prisma/client";

type Tx = Prisma.TransactionClient;

// What an erased personal token is called in the history that names it; the
// name was the person's own words ("Ada's laptop").
const TOKEN_LABEL = "personal token";

// Enterprise at account erasure (H7 FRD, FR-79; TDD, row 12). Inside the
// erasure transaction, after the memberships have gone and with them (by
// cascade) team memberships, personal grants, guest grants and end dates:
// - personal API tokens, SSO identities and SCIM identities are deleted, in
//   every workspace, and no workspace manages the account any more;
// - teams, workspace tokens, endpoints, imports and exports they made stay,
//   made by "Former member" with the id gone;
// - admin events stay. Theirs read "Former member" with no id, address or
//   device; events about them lose their name, username and email.
// `email` and `username` are the ones they had.
export async function eraseEnterpriseForMember(tx: Tx, params: { userId: string; email: string; username: string; label: string }): Promise<void> {
  const { userId, label } = params;
  const [tokens, ssoIdentities, scimIdentities] = await Promise.all([
    tx.apiToken.findMany({ where: { kind: "PERSONAL", userId }, select: { id: true } }),
    tx.ssoIdentity.findMany({ where: { userId }, select: { email: true } }),
    tx.scimIdentity.findMany({ where: { userId }, select: { userName: true } }),
  ]);
  const tokenIds = tokens.map((token) => token.id);
  // Every address a workspace or an identity provider knew them by.
  const emails = [...new Set([params.email, ...ssoIdentities.map((row) => row.email), ...scimIdentities.map((row) => row.userName)].map((email) => email.toLowerCase()))];
  const handle = `@${params.username.toLowerCase()}`;
  const names = [...emails, handle];

  await tx.apiToken.deleteMany({ where: { kind: "PERSONAL", userId } });
  await tx.ssoIdentity.deleteMany({ where: { userId } });
  await tx.scimIdentity.deleteMany({ where: { userId } });
  await tx.user.update({ where: { id: userId }, data: { managedByWorkspaceId: null } });

  // Made by them, kept by the workspace.
  const creator = { where: { createdById: userId }, data: { createdById: null, createdByLabel: label } };
  await tx.team.updateMany(creator);
  await tx.apiToken.updateMany(creator);
  await tx.webhookEndpoint.updateMany(creator);
  await tx.importJob.updateMany(creator);
  await tx.workspaceExport.updateMany({ where: { requestedById: userId }, data: { requestedById: null, requestedByLabel: label } });
  await tx.ssoConnection.updateMany({ where: { testedById: userId }, data: { testedById: null, testedEmail: null } });
  await tx.ssoConnection.updateMany({ where: { configuredById: userId }, data: { configuredById: null } });
  // Guest invites addressed to them; an open link keeps working, unnamed.
  await tx.workspaceInvite.updateMany({ where: { role: "GUEST", OR: [{ email: { in: emails } }, { name: { equals: handle, mode: "insensitive" } }] }, data: { email: null, name: null } });

  // Admin events about them: provisioning, grants, guest access, invites and
  // sign-ins, including refused ones that carry only the address.
  await tx.$executeRaw(Prisma.sql`
    UPDATE "AuditEvent" SET
      "targetLabel" = ${label},
      "details" = "details"::jsonb - 'email',
      "ip" = CASE WHEN lower("actorLabel") = ANY(${names}::text[]) THEN NULL ELSE "ip" END,
      "device" = CASE WHEN lower("actorLabel") = ANY(${names}::text[]) THEN NULL ELSE "device" END,
      "actorLabel" = CASE WHEN lower("actorLabel") = ANY(${names}::text[]) THEN ${label} ELSE "actorLabel" END
    WHERE "targetId" = ${userId}
      OR ("actorUserId" = ${userId} AND "action" IN ('SSO_SIGN_IN', 'SSO_SIGN_IN_FAILED', 'SSO_TESTED'))
      OR ("action" IN ('GUEST_INVITED', 'INVITE_REVOKED', 'SSO_SIGN_IN_FAILED') AND lower("targetLabel") = ANY(${names}::text[]))`);
  if (tokenIds.length) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "AuditEvent" SET
        "targetLabel" = ${TOKEN_LABEL},
        "details" = CASE WHEN "details"::jsonb ? 'owner' THEN jsonb_set("details"::jsonb, '{owner}', to_jsonb(${label}::text)) ELSE "details" END
      WHERE "targetType" = 'TOKEN' AND "targetId" = ANY(${tokenIds}::text[])`);
    await tx.auditEvent.updateMany({ where: { actorUserId: userId, viaRef: { in: tokenIds } }, data: { viaLabel: TOKEN_LABEL } });
    await tx.activityEvent.updateMany({ where: { actorUserId: userId, viaRef: { in: tokenIds } }, data: { viaLabel: TOKEN_LABEL } });
  }
  // Their own admin events, last: the statements above find them by the id.
  await tx.auditEvent.updateMany({ where: { actorUserId: userId }, data: { actorUserId: null, actorLabel: label, ip: null, device: null } });

  // Webhook events are kept for 30 days and can be sent again.
  await tx.$executeRaw(Prisma.sql`
    UPDATE "WebhookEvent" SET "payload" = jsonb_set("payload"::jsonb, '{actor,name}', to_jsonb(${label}::text))
    WHERE "payload"::jsonb #>> '{actor,id}' = ${userId}`);
  await tx.$executeRaw(Prisma.sql`
    UPDATE "WebhookEvent" SET "payload" = jsonb_set("payload"::jsonb, '{data,member}', to_jsonb(${label}::text), false)
    WHERE "payload"::jsonb #>> '{subject,type}' = 'member' AND "payload"::jsonb #>> '{subject,id}' = ${userId}`);
  await tx.$executeRaw(Prisma.sql`
    UPDATE "WebhookEvent" SET "payload" = jsonb_set("payload"::jsonb, '{data,reviewer}', to_jsonb(${label}::text), false)
    WHERE "payload"::jsonb #>> '{data,reviewerId}' = ${userId}`);
}
