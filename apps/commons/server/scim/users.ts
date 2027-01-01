import type { Prisma } from "../../app/generated/prisma/client";
import { SCIM_PAGE_SIZE } from "../../lib/enterprise/limits";
import { ScimError } from "../../lib/scim/errors";
import type { ScimCondition } from "../../lib/scim/filter";
import type { ScimRecord } from "../../lib/scim/user";
import { prismaTx } from "../db/prisma";
import { fullMemberWhere, isFullMemberOf } from "../enterprise/membership";

// The people a workspace's SCIM tokens can see (H7 FRD, FR-66): its full
// members at a verified domain, and everyone SCIM created or changed there.
// A member is listed before SCIM has touched them, so the resource id is the
// account's id: it stays the same once a ScimIdentity is written, and after
// one is forgotten and made again.

type Db = Prisma.TransactionClient;

export async function verifiedDomains(db: Db, workspaceId: string): Promise<string[]> {
  const rows = await db.workspaceDomain.findMany({ where: { workspaceId, verifiedAt: { not: null } }, select: { domain: true } });
  return rows.map((row) => row.domain);
}

const visible = (workspaceId: string, domains: readonly string[]): Prisma.UserWhereInput => ({
  // An erased account is nobody's: its identity is waiting to be replaced.
  erasedAt: null,
  OR: [
    { scimIdentities: { some: { workspaceId } } },
    ...domains.map((domain) => ({ email: { endsWith: `@${domain}` }, memberships: isFullMemberOf(workspaceId) })),
  ],
});

function matches(workspaceId: string, { attribute, value }: ScimCondition): Prisma.UserWhereInput {
  if (attribute === "externalId") return { scimIdentities: { some: { workspaceId, externalId: value } } };
  // userName and emails.value are both the email.
  return { OR: [{ scimIdentities: { some: { workspaceId, userName: value } } }, { email: value, scimIdentities: { none: { workspaceId } } }] };
}

const select = (workspaceId: string) => ({
  id: true, email: true, name: true, createdAt: true, closedAt: true, managedByWorkspaceId: true,
  scimIdentities: { where: { workspaceId } },
  // membership: full
  memberships: { where: fullMemberWhere(workspaceId), select: { role: true } },
}) satisfies Prisma.UserSelect;

export type ScimPerson = ScimRecord & { managed: boolean; closed: boolean; owner: boolean; known: boolean };

function toPerson(row: Prisma.UserGetPayload<{ select: ReturnType<typeof select> }>, workspaceId: string): ScimPerson {
  const identity = row.scimIdentities[0];
  const membership = row.memberships[0];
  return {
    id: row.id,
    userName: identity?.userName ?? row.email,
    externalId: identity?.externalId ?? null,
    givenName: identity?.givenName ?? null,
    familyName: identity?.familyName ?? null,
    displayName: identity?.displayName ?? null,
    // Membership decides, so someone an admin removed by hand reads as inactive.
    active: Boolean(membership),
    accountName: row.name,
    createdAt: identity?.createdAt ?? row.createdAt,
    updatedAt: identity?.updatedAt ?? row.createdAt,
    managed: row.managedByWorkspaceId === workspaceId,
    closed: Boolean(row.closedAt),
    owner: membership?.role === "OWNER",
    known: Boolean(identity),
  };
}

export async function requirePerson(db: Db, workspaceId: string, id: string): Promise<ScimPerson> {
  const row = await db.user.findFirst({ where: { id, ...visible(workspaceId, await verifiedDomains(db, workspaceId)) }, select: select(workspaceId) });
  if (!row) throw new ScimError(404, "There is no such user in this workspace.");
  return toPerson(row, workspaceId);
}

export async function listPeople(workspaceId: string, query: { conditions: readonly ScimCondition[]; startIndex: number; count: number }): Promise<{ people: ScimPerson[]; total: number }> {
  const where: Prisma.UserWhereInput = { AND: [visible(workspaceId, await verifiedDomains(prismaTx, workspaceId)), ...query.conditions.map((condition) => matches(workspaceId, condition))] };
  const take = Math.min(query.count, SCIM_PAGE_SIZE);
  const [total, rows] = await Promise.all([
    prismaTx.user.count({ where }),
    take ? prismaTx.user.findMany({ where, select: select(workspaceId), orderBy: { id: "asc" }, skip: query.startIndex - 1, take }) : [],
  ]);
  return { total, people: rows.map((row) => toPerson(row, workspaceId)) };
}
