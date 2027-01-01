import { Prisma } from "../../app/generated/prisma/client";
import { ScimError } from "../../lib/scim/errors";
import type { ScimState } from "../../lib/scim/patch";
import { accountName, type ScimProfile } from "../../lib/scim/user";
import { suggestUsername } from "../auth/provider-profile";
import { prisma, prismaTx } from "../db/prisma";
import { recordAudit, type RecordAuditInput } from "../enterprise/audit";
import { bumpCapabilityVersion } from "../enterprise/capabilities";
import { getAccessRole } from "../enterprise/membership";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { accountService } from "../services/account.service";
import { memberLabel, recordActivity } from "../services/activity.service";
import { joinDefaultChannels } from "../services/conversation-membership";
import { notificationService } from "../services/notification.service";
import { recordSecurityEvent } from "../services/session.service";
import { afterMemberRemoved, invalidateMembershipCaches, removeMemberCore } from "../services/workspace.service";
import type { ScimCaller } from "./auth";
import { endSessionsOnDeactivation } from "./sessions";
import { requirePerson, verifiedDomains, type ScimPerson } from "./users";

// What an identity provider's writes do in a workspace (H7 TDD, SCIM; FRD
// FR-67 to FR-69). The router runs every one inside runWithVia, so the
// member events and admin events below all say "via SCIM" with the token.
// A person's email and how they sign in never change here, the owner is never
// removed, and only accounts this workspace created are renamed or closed.

type Tx = Prisma.TransactionClient;

const ACTOR = { userId: null, label: "Commons" } as const;
const USERNAME_TRIES = 4;

const isUnique = (error: unknown): error is Prisma.PrismaClientKnownRequestError => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
const taken = (detail: string) => new ScimError(409, detail, "uniqueness");

// One provisioning write at a time per workspace, so two requests for the
// same person see each other.
const lock = (tx: Tx, workspaceId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`scim:${workspaceId}`}))`;

async function requireVerifiedDomain(tx: Tx, workspaceId: string, email: string): Promise<void> {
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (!(await verifiedDomains(tx, workspaceId)).includes(domain)) throw new ScimError(400, `${domain} is not a domain this workspace has verified.`, "invalidValue");
}

const audit = (tx: Tx, caller: ScimCaller, action: RecordAuditInput["action"], person: { id: string; label: string }, details: Record<string, unknown>) =>
  recordAudit(tx, { workspaceId: caller.workspaceId, actor: { type: "SCIM", label: caller.token.name }, action, target: { type: "MEMBER", id: person.id, label: person.label }, details, client: caller.client });

type Joined = "joined" | "promoted" | "already";

// Full membership as Member. A guest the organization names becomes a member
// and gives up their per-item access, as when an admin promotes them.
async function ensureMember(tx: Tx, workspaceId: string, userId: string): Promise<Joined> {
  const access = await getAccessRole(tx, workspaceId, userId);
  if (access && !access.guest) return "already";
  if (access) {
    // membership: guest-aware (a write)
    await tx.workspaceMember.update({ where: { workspaceId_userId: { workspaceId, userId } }, data: { role: "MEMBER", guestExpiresAt: null, guestInvitedById: null, guestExpiryNotifiedAt: null } });
    await tx.guestGrant.deleteMany({ where: { workspaceId, userId } });
  } else {
    // membership: full (a write)
    await tx.workspaceMember.create({ data: { workspaceId, userId, role: "MEMBER" } });
  }
  await joinDefaultChannels(tx, workspaceId, userId);
  await recordActivity(tx, {
    workspaceId, actorUserId: null, actorLabel: ACTOR.label, kind: access ? "MEMBER_ROLE_CHANGED" : "MEMBER_ADDED", subjectType: "MEMBER", subjectId: userId,
    summary: { member: await memberLabel(tx, userId), role: "MEMBER", ...(access ? { previousRole: "GUEST" } : {}) },
  });
  return access ? "promoted" : "joined";
}

// A managed account closed when it last left comes back with its membership.
async function reopenManaged(tx: Tx, workspaceId: string, userId: string): Promise<boolean> {
  const { count } = await tx.user.updateMany({ where: { id: userId, managedByWorkspaceId: workspaceId, closedAt: { not: null }, erasedAt: null }, data: { closedAt: null } });
  return count === 1;
}

// After commit: caches, the guest's own tabs, and the notice (FR-67).
async function afterJoined(caller: ScimCaller, userId: string, joined: Joined, options: { reopened: boolean; notify: boolean }): Promise<void> {
  const { workspaceId } = caller;
  if (options.reopened) await recordSecurityEvent(userId, "ACCOUNT_RESTORED");
  if (joined === "already") return;
  await invalidateMembershipCaches(workspaceId, userId);
  await bumpCapabilityVersion(workspaceId);
  if (joined === "promoted") emitLive({ k: "guest.changed", w: workspaceId, u: userId });
  if (!options.notify) return;
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true } });
  await notificationService.enqueueEnterpriseNotice({
    requestId: caller.requestId, actorUserId: null, workspaceId, type: "WORKSPACE_ADDED", recipientUserIds: [userId],
    message: `Added to ${workspace.name} by your organization.`, dedupeKey: `${userId}:${Date.now()}`, metadata: {},
  // The person is a member even if the notice can't be queued.
  }).catch((error: unknown) => captureError(error, { area: "scim" }));
}

async function createOnce(caller: ScimCaller, profile: ScimProfile) {
  const { workspaceId } = caller;
  return prisma.$transaction(async (tx) => {
    await lock(tx, workspaceId);
    await requireVerifiedDomain(tx, workspaceId, profile.userName);
    const identities = await tx.scimIdentity.findMany({
      where: { workspaceId, OR: [{ userName: profile.userName }, ...(profile.externalId ? [{ externalId: profile.externalId }] : [])] },
      select: { id: true, userName: true, user: { select: { erasedAt: true } } },
    });
    const current = identities.find((identity) => !identity.user.erasedAt);
    if (current) throw taken(current.userName === profile.userName ? "A user with this userName already exists." : "A user with this externalId already exists.");
    // Left by accounts erased since: a new person takes their place.
    if (identities.length) await tx.scimIdentity.deleteMany({ where: { id: { in: identities.map((identity) => identity.id) } } });

    const existing = await tx.user.findUnique({ where: { email: profile.userName }, select: { id: true } });
    if (existing && (await tx.scimIdentity.count({ where: { workspaceId, userId: existing.id } }))) throw taken("A user with this email already exists.");
    const userId = existing?.id ?? (await tx.user.create({
      data: {
        email: profile.userName, name: accountName(profile), managedByWorkspaceId: workspaceId,
        username: await suggestUsername({ login: null, name: accountName(profile), email: profile.userName }, async (candidates) =>
          new Set((await tx.user.findMany({ where: { username: { in: candidates } }, select: { username: true } })).map((row) => row.username))),
      },
      select: { id: true },
    })).id;
    const reopened = existing ? await reopenManaged(tx, workspaceId, userId) : false;
    const joined = await ensureMember(tx, workspaceId, userId);
    await tx.scimIdentity.create({ data: { workspaceId, userId, ...profile } });
    await audit(tx, caller, "SCIM_USER_CREATED", { id: userId, label: await memberLabel(tx, userId) }, { email: profile.userName, account: existing ? "existing" : "new", membership: joined });
    return { userId, existing: Boolean(existing), reopened, joined };
  });
}

// POST /Users (FR-67): an existing account gains a membership and is told;
// otherwise a managed account is made, which signs in with single sign-on.
export async function createUser(caller: ScimCaller, profile: ScimProfile): Promise<ScimPerson> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { userId, existing, reopened, joined } = await createOnce(caller, profile);
      if (!existing) await recordSecurityEvent(userId, "ACCOUNT_CREATED", { method: "SSO" });
      await afterJoined(caller, userId, joined, { reopened, notify: existing });
      return await requirePerson(prismaTx, caller.workspaceId, userId);
    } catch (error) {
      // Someone took the username or registered the email meanwhile: look again.
      if (!isUnique(error)) throw error;
      if (attempt === USERNAME_TRIES) throw taken("This user could not be created. Try again.");
    }
  }
}

const PROFILE_KEYS = ["externalId", "givenName", "familyName", "displayName"] as const;

// PUT and PATCH (FR-68): the identity's names, a managed account's name, and
// membership through active. next receives the state the row lock protects.
export async function updateUser(caller: ScimCaller, id: string, next: (current: ScimState) => ScimState): Promise<ScimPerson> {
  const { workspaceId } = caller;
  const outcome = await prisma.$transaction(async (tx) => {
    await lock(tx, workspaceId);
    const person = await requirePerson(tx, workspaceId, id);
    const { userName, externalId, givenName, familyName, displayName, active } = person;
    const wanted = next({ userName, externalId, givenName, familyName, displayName, active });
    if (wanted.userName !== userName) throw new ScimError(400, "Commons does not change a person's email through SCIM. Deactivate this user and create one with the new address.", "mutability");
    if (person.owner && !wanted.active) throw new ScimError(403, "The workspace owner can't be deactivated. Transfer ownership in Commons first.", "mutability");
    const changed = PROFILE_KEYS.filter((key) => wanted[key] !== person[key]);
    if (changed.includes("externalId") && wanted.externalId && (await tx.scimIdentity.count({ where: { workspaceId, externalId: wanted.externalId, userId: { not: id } } }))) {
      throw taken("A user with this externalId already exists.");
    }
    const profile = { externalId: wanted.externalId, givenName: wanted.givenName, familyName: wanted.familyName, displayName: wanted.displayName };
    await tx.scimIdentity.upsert({
      where: { workspaceId_userId: { workspaceId, userId: id } },
      create: { workspaceId, userId: id, userName, ...profile, active: wanted.active },
      update: { ...profile, active: wanted.active },
    });
    const name = changed.some((key) => key !== "externalId") ? accountName(wanted) : null;
    const renamed = person.managed && name !== null && name !== person.accountName;
    if (renamed) await tx.user.update({ where: { id }, data: { name } });

    const label = await memberLabel(tx, id);
    const switched = wanted.active !== active;
    if (changed.length || !switched) await audit(tx, caller, "SCIM_USER_UPDATED", { id, label }, { changed });
    if (!switched) return { person, wanted, renamed, joined: "already" as const, reopened: false };
    if (!wanted.active) {
      await removeMember(tx, workspaceId, id);
      await audit(tx, caller, "SCIM_USER_DEACTIVATED", { id, label }, { managed: person.managed });
      return { person, wanted, renamed, joined: "already" as const, reopened: false };
    }
    await requireVerifiedDomain(tx, workspaceId, userName);
    const reopened = await reopenManaged(tx, workspaceId, id);
    const joined = await ensureMember(tx, workspaceId, id);
    await audit(tx, caller, "SCIM_USER_REACTIVATED", { id, label }, { managed: person.managed });
    return { person, wanted, renamed, joined, reopened };
  }).catch((error: unknown) => {
    if (isUnique(error)) throw taken("A user with this externalId already exists.");
    throw error;
  });

  const { person, wanted, renamed, joined, reopened } = outcome;
  if (renamed) {
    // Their name shows wherever they take part, and in their own tabs.
    emitLive({ k: "profile.changed", u: id });
    // membership: guest-aware
    const places = await prisma.workspaceMember.findMany({ where: { userId: id }, select: { workspaceId: true } });
    for (const place of places) {
      await invalidateMembershipCaches(place.workspaceId, id);
      emitLive({ k: "profile.changed", w: place.workspaceId });
    }
  }
  if (!wanted.active) await afterDeactivated(caller, person);
  else await afterJoined(caller, id, joined, { reopened, notify: !person.managed });
  return requirePerson(prismaTx, workspaceId, id);
}

async function removeMember(tx: Tx, workspaceId: string, userId: string): Promise<void> {
  const access = await getAccessRole(tx, workspaceId, userId);
  if (access) await removeMemberCore(tx, workspaceId, userId, ACTOR, { previousRole: access.role });
}

// After commit, and again when a provider repeats the request: a failure here
// answers 500, the provider retries, and every step is safe to run twice.
async function afterDeactivated({ workspaceId }: ScimCaller, person: ScimPerson): Promise<void> {
  if (person.active) await afterMemberRemoved(workspaceId, person.id);
  // membership: guest-aware (a guest elsewhere still uses the account)
  const elsewhere = await prisma.workspaceMember.count({ where: { userId: person.id, workspaceId: { not: workspaceId } } });
  const everySession = person.managed && (person.active || !elsewhere);
  await endSessionsOnDeactivation(person.id, everySession ? { everySession } : { ssoWorkspaceId: workspaceId });
  if (person.managed && !elsewhere) await accountService.closeManaged(person.id, workspaceId);
}

// DELETE /Users/{id} (FR-68): deactivated first, sessions included, and only
// then forgotten, so a failure in between leaves something to retry.
export async function deleteUser(caller: ScimCaller, id: string): Promise<void> {
  const before = await requirePerson(prismaTx, caller.workspaceId, id);
  if (before.active) await updateUser(caller, id, (current) => ({ ...current, active: false }));
  else await afterDeactivated(caller, before);
  await prisma.$transaction(async (tx) => {
    await lock(tx, caller.workspaceId);
    const { count } = await tx.scimIdentity.deleteMany({ where: { workspaceId: caller.workspaceId, userId: id } });
    if (count) await audit(tx, caller, "SCIM_USER_UPDATED", { id, label: await memberLabel(tx, id) }, { forgotten: true });
  });
}
