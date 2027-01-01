import { randomBytes } from "node:crypto";

import type {
  GuestGrantInput,
  GuestGrantTarget,
  GuestGrantView,
  GuestInviteResult,
  GuestLabelsView,
  GuestView,
  PendingGuestInviteView,
  SharedWithMeView,
} from "@repo/validators/enterprise";

import { Prisma } from "../../app/generated/prisma/client";
import { GUEST_EXPIRY_MAX_DAYS, GUEST_INVITE_LIFETIME_DAYS } from "../../lib/enterprise/limits";
import { prisma, prismaTx } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { bumpCapabilityVersion } from "../enterprise/capabilities";
import { accessMemberWhere, fullMemberWhere, getAccessRole } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { readablePageFilter } from "../pages/page.access";
import { activityActorLabel, memberLabel, recordActivity } from "../services/activity.service";
import { canReadConversation } from "../services/conversation.access";
import { joinDefaultChannels } from "../services/conversation-membership";
import { countsFor } from "../services/conversation.service";
import { appBaseUrl, escapeHtml } from "../services/digest/digest.email";
import { shortEmail } from "../services/email/brand";
import { configuredMail, type MailSettings } from "../services/email-change.service";
import { hashInviteToken } from "../services/invite.service";
import type { Client } from "../services/session.service";
import { requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { afterMemberRemoved, invalidateMembershipCaches, removeMemberCore } from "../services/workspace.service";
import { normalizeUsername } from "../utils/mentions";
import { activeGuestWhere, guestPageGrants } from "./guest-access";
import { applyGrant, auditLabelOf, emitGuestChanged, resolveGrantTarget, revokeGrant, revokeLiveChannels, targetHref } from "./guest-grants";
import { assertGuestRoom, readInviteGrants } from "./guest-invite";

// Guests (H7 TDD, Guests; FRD FR-20 to FR-26): people from outside who get
// one channel, page or decision at a time. Everything here needs Invite
// guests, except sharedWithMe and labels, which any person in the workspace
// may read and which tell a guest only about what is shared with them.
// Every change writes one admin audit event in its transaction and a
// guest.changed notice, so the Guests page and the guest's own screens follow.

type Context = { requestId: string; client?: (Partial<Pick<Client, "device">> & { ip?: string | null }) | null };
type Db = Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;
const NOT_A_GUEST = "They're not a guest here any more.";
const CANNOT_SHARE = "One of these items can't be shared. Remove it and try again.";
const EXPIRY_RANGE = `Choose an end date from tomorrow to ${GUEST_EXPIRY_MAX_DAYS} days ahead.`;
const TARGETS_PER_KIND = 8;

// From a day ahead to the longest stay, with a day to spare at the far end so
// "the end of that day" in the picker's time zone still counts.
export function assertExpiry(date: Date, now: Date) {
  const ahead = date.getTime() - now.getTime();
  if (ahead <= 0 || ahead > (GUEST_EXPIRY_MAX_DAYS + 1) * DAY_MS) throw new AppError("BAD_REQUEST", EXPIRY_RANGE);
}

const requireInviter = (workspaceId: string, userId: string, context: Context) => requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.INVITE_GUESTS, context.requestId);

const personSelect = { id: true, name: true, username: true } as const;

// The guest, locked for a change to their access.
async function lockGuest(tx: Db, workspaceId: string, userId: string) {
  const rows = await tx.$queryRaw<{ guestExpiresAt: Date | null }[]>`
    SELECT "guestExpiresAt" FROM "WorkspaceMember" -- membership: guest-aware
    WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId} AND "role" = 'GUEST' FOR UPDATE`;
  if (!rows[0]) throw new AppError("NOT_FOUND", NOT_A_GUEST);
  return rows[0];
}

const grantSelect = {
  id: true, workspaceId: true, userId: true, kind: true, access: true, createdAt: true, conversationId: true, pageId: true, decisionId: true,
  conversation: { select: { id: true, name: true, kind: true, archivedAt: true } },
  page: { select: { id: true, title: true, access: true, createdById: true, archivedAt: true } },
  decision: { select: { id: true, question: true, deletedAt: true } },
} satisfies Prisma.GuestGrantSelect;
type GrantRow = Prisma.GuestGrantGetPayload<{ select: typeof grantSelect }>;

// A grant as the Guests page shows it. A private channel or page the viewer
// can't open is not named to them: they may take it back, not learn what it is.
async function grantView(viewerId: string, grant: GrantRow): Promise<GuestGrantView> {
  const view = (target: { id: string; title: string }, available: boolean, hidden = false): GuestGrantView => ({
    id: grant.id, kind: grant.kind, access: grant.access, grantedAt: grant.createdAt,
    target: { id: hidden ? "" : target.id, title: target.title, href: available && !hidden ? targetHref(grant.workspaceId, grant.kind, target.id) : "", available: available && !hidden },
  });
  if (grant.conversation) {
    const hidden = grant.conversation.kind === "PRIVATE_CHANNEL" && !(await canReadConversation(prismaTx, viewerId, grant.conversation.id));
    return view({ id: grant.conversation.id, title: hidden ? "A private channel" : `#${grant.conversation.name ?? ""}` }, !grant.conversation.archivedAt, hidden);
  }
  if (grant.page) {
    const hidden = grant.page.access === "PRIVATE" && grant.page.createdById !== viewerId;
    return view({ id: grant.page.id, title: hidden ? "A private page" : grant.page.title.trim() || "Untitled" }, !grant.page.archivedAt, hidden);
  }
  return view({ id: grant.decision?.id ?? "", title: grant.decision?.question ?? "A deleted decision" }, Boolean(grant.decision && !grant.decision.deletedAt));
}

// Notices outlive the change that caused them only if the change landed; the
// caches and open screens follow here, after commit.
async function afterChange(workspaceId: string, guestId: string, by: string) {
  await invalidateMembershipCaches(workspaceId, guestId);
  emitGuestChanged(workspaceId, guestId, by);
}

function inviteEmail(input: { inviter: string; workspace: string; url: string; items: string[]; note?: string; expiresAt?: Date }) {
  const until = input.expiresAt ? ` until ${new Intl.DateTimeFormat("en", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(input.expiresAt)}` : "";
  const intro = `${input.inviter} invited you to ${input.workspace} on Commons as a guest${until}.`;
  const list = input.items.slice(0, 10);
  const more = input.items.length - list.length;
  return {
    subject: `${input.inviter} invited you to ${input.workspace}`,
    text: [intro, ...(input.note ? ["", input.note] : []), "", "You can open:", ...list.map((item) => `- ${item}`), ...(more > 0 ? [`- and ${more} more`] : []), "", `Join: ${input.url}`, "", `This link works once, for ${GUEST_INVITE_LIFETIME_DAYS} days. If you weren't expecting it, you can ignore this email.`, ""].join("\n"),
    html: shortEmail(appBaseUrl(), [
      `<p>${escapeHtml(intro)}</p>`,
      input.note ? `<p>${escapeHtml(input.note).replace(/\n/g, "<br>")}</p>` : "",
      `<p>You can open:</p><ul>${list.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}${more > 0 ? `<li>and ${more} more</li>` : ""}</ul>`,
      `<p><a href="${escapeHtml(input.url)}">Join ${escapeHtml(input.workspace)}</a></p>`,
      `<p>This link works once, for ${GUEST_INVITE_LIFETIME_DAYS} days. If you weren't expecting it, you can ignore this email.</p>`,
    ].join("")),
  };
}

const canReach = (mail: MailSettings, email: string) =>
  Boolean(mail.sender) && (mail.delivery === "all" || mail.allowlist.some((entry) => entry.trim().toLowerCase() === email));

export const guestService = {
  // The Guests page (FR-26): who is here from outside, what each can open,
  // until when and when they were last active, and the invites still open.
  // Addresses show as their domain only.
  async list(userId: string, input: { workspaceId: string }, context: Context, now = new Date()): Promise<{ guests: GuestView[]; pending: PendingGuestInviteView[] }> {
    await requireInviter(input.workspaceId, userId, context);
    const [rows, invites] = await Promise.all([
      // membership: guest-aware
      prisma.workspaceMember.findMany({
        where: { workspaceId: input.workspaceId, role: "GUEST" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          userId: true, createdAt: true, guestExpiresAt: true, guestInvitedById: true,
          user: { select: { ...personSelect, avatarKey: true, email: true } },
          guestGrants: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: grantSelect },
        },
      }),
      prisma.workspaceInvite.findMany({
        where: { workspaceId: input.workspaceId, role: "GUEST", revokedAt: null, uses: 0, expiresAt: { gt: now } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, email: true, name: true, guestGrants: true, expiresAt: true, createdAt: true },
      }),
    ]);
    const inviterIds = [...new Set(rows.flatMap((row) => (row.guestInvitedById ? [row.guestInvitedById] : [])))];
    const [inviters, seen] = await Promise.all([
      inviterIds.length ? prisma.user.findMany({ where: { id: { in: inviterIds } }, select: personSelect }) : [],
      rows.length ? prisma.userSession.groupBy({ by: ["userId"], where: { userId: { in: rows.map((row) => row.userId) } }, _max: { lastSeenAt: true } }) : [],
    ]);
    const nameOf = new Map(inviters.map((person) => [person.id, activityActorLabel(person)]));
    const lastSeen = new Map(seen.map((row) => [row.userId, row._max.lastSeenAt]));
    const guests = await Promise.all(rows.map(async (row): Promise<GuestView> => ({
      userId: row.userId,
      label: activityActorLabel(row.user),
      username: row.user.username,
      avatarKey: row.user.avatarKey,
      emailDomain: row.user.email.includes("@") ? row.user.email.slice(row.user.email.lastIndexOf("@") + 1) : null,
      invitedBy: row.guestInvitedById ? { id: row.guestInvitedById, label: nameOf.get(row.guestInvitedById) ?? "A former member" } : null,
      grants: await Promise.all(row.guestGrants.map((grant) => grantView(userId, grant))),
      expiresAt: row.guestExpiresAt,
      lastActiveAt: lastSeen.get(row.userId) ?? null,
      joinedAt: row.createdAt,
    })));
    return {
      guests,
      pending: invites.map((invite) => ({
        inviteId: invite.id, label: invite.email ?? invite.name ?? "A guest", email: invite.email,
        grantCount: readInviteGrants(invite.guestGrants).length, expiresAt: invite.expiresAt, createdAt: invite.createdAt,
      })),
    };
  },

  // FR-21: a single-use, 7-day link that carries the items and the end date,
  // emailed when this server can reach the address. The link comes back here
  // once, to copy. Someone already in the workspace is refused.
  async invite(userId: string, input: { workspaceId: string; emailOrUsername: string; grants: GuestGrantInput[]; expiresAt?: Date; note?: string }, context: Context, mail: MailSettings = configuredMail(), now = new Date()): Promise<GuestInviteResult> {
    await requireInviter(input.workspaceId, userId, context);
    if (input.expiresAt) assertExpiry(input.expiresAt, now);
    const typed = input.emailOrUsername.trim();
    const byEmail = typed.lastIndexOf("@") > 0;
    const email = byEmail ? typed.toLowerCase() : null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError("BAD_REQUEST", "Enter a full email address, or a Commons username.");
    const username = byEmail ? null : normalizeUsername(typed.replace(/^@/, ""));
    const person = await prisma.user.findFirst({ where: email ? { email } : { username: username ?? "" }, select: { ...personSelect, email: true } });
    if (!email && !person) throw new AppError("BAD_REQUEST", `No one on Commons has the username ${username}. Try their email address.`);
    if (person) {
      const access = await getAccessRole(prismaTx, input.workspaceId, person.id);
      if (access && !access.guest) throw new AppError("BAD_REQUEST", `${activityActorLabel(person)} is already a member.`);
      if (access) throw new AppError("CONFLICT", `${activityActorLabel(person)} is already a guest. Change what they can open instead.`);
    }

    // One grant per item; the last one chosen wins.
    const grants = [...new Map(input.grants.map((grant) => [`${grant.kind}:${grant.targetId}`, grant])).values()];
    const label = email ?? `@${person!.username}`;
    const token = randomBytes(32).toString("base64url");
    const created = await prisma.$transaction(async (tx) => {
      await assertGuestRoom(tx, input.workspaceId);
      const targets = [];
      for (const grant of grants) {
        const target = await resolveGrantTarget(tx, input.workspaceId, userId, grant);
        if (!target) throw new AppError("BAD_REQUEST", CANNOT_SHARE);
        targets.push(target);
      }
      const invite = await tx.workspaceInvite.create({
        data: {
          workspaceId: input.workspaceId, createdById: userId, tokenHash: hashInviteToken(token), role: "GUEST", maxUses: 1,
          name: email ? null : label, email, guestGrants: grants, guestExpiresAt: input.expiresAt ?? null,
          expiresAt: new Date(now.getTime() + GUEST_INVITE_LIFETIME_DAYS * DAY_MS),
        },
        select: { id: true, workspace: { select: { name: true } }, createdBy: { select: personSelect } },
      });
      await recordAudit(tx, {
        workspaceId: input.workspaceId, actor: { type: "USER", userId }, action: "GUEST_INVITED",
        target: { type: "INVITE", id: invite.id, label },
        details: { items: targets.map(auditLabelOf), expiresAt: input.expiresAt?.toISOString() ?? null }, client: context.client,
      });
      return { ...invite, targets };
    });
    emitLive({ k: "guest.changed", w: input.workspaceId, by: userId });

    const url = `${appBaseUrl()}/join/${token}`;
    const address = email ?? person!.email.toLowerCase();
    let emailed = false;
    if (canReach(mail, address)) {
      try {
        await mail.sender!({
          to: address,
          ...inviteEmail({
            inviter: created.createdBy ? activityActorLabel(created.createdBy) : "Someone", workspace: created.workspace.name, url,
            items: created.targets.map((target) => target.title), note: input.note || undefined, expiresAt: input.expiresAt,
          }),
        });
        emailed = true;
      } catch (error) {
        // The link still works; the dialog asks them to send it themselves.
        captureError(error, { area: "guest-invite" });
      }
    }
    return { inviteId: created.id, url, emailed };
  },

  // Takes back an invite nobody has used yet.
  async revokeInvite(userId: string, input: { workspaceId: string; inviteId: string }, context: Context, now = new Date()): Promise<{ success: true }> {
    await requireInviter(input.workspaceId, userId, context);
    await prisma.$transaction(async (tx) => {
      const invite = await tx.workspaceInvite.findFirst({ where: { id: input.inviteId, workspaceId: input.workspaceId, role: "GUEST" }, select: { id: true, email: true, name: true } });
      if (!invite) throw new AppError("NOT_FOUND", "Invite not found.");
      const { count } = await tx.workspaceInvite.updateMany({ where: { id: invite.id, revokedAt: null, uses: 0 }, data: { revokedAt: now } });
      if (!count) return;
      await recordAudit(tx, {
        workspaceId: input.workspaceId, actor: { type: "USER", userId }, action: "INVITE_REVOKED",
        target: { type: "INVITE", id: invite.id, label: invite.email ?? invite.name ?? "a guest" }, client: context.client,
      });
    });
    emitLive({ k: "guest.changed", w: input.workspaceId, by: userId });
    return { success: true };
  },

  // FR-22: one more channel, page or decision, or a page's access changed.
  async addGrant(userId: string, input: { workspaceId: string; userId: string; grant: GuestGrantInput }, context: Context): Promise<GuestGrantView> {
    await requireInviter(input.workspaceId, userId, context);
    const grantId = await prisma.$transaction(async (tx) => {
      await lockGuest(tx, input.workspaceId, input.userId);
      const target = await resolveGrantTarget(tx, input.workspaceId, userId, input.grant);
      if (!target) throw new AppError("BAD_REQUEST", "This can't be shared. It may have been archived, deleted or made private.");
      const actor = { userId, label: await memberLabel(tx, userId) };
      const applied = await applyGrant(tx, { workspaceId: input.workspaceId, guestId: input.userId, grant: input.grant, target, grantedById: userId, line: { actor, action: "added" } });
      await recordAudit(tx, {
        workspaceId: input.workspaceId, actor: { type: "USER", userId, label: actor.label }, action: "GUEST_GRANT_ADDED",
        target: { type: "GUEST", id: input.userId, label: await memberLabel(tx, input.userId) },
        details: { itemLabel: auditLabelOf(target), kind: input.grant.kind, access: input.grant.access }, client: context.client,
      });
      return applied.id;
    });
    await afterChange(input.workspaceId, input.userId, userId);
    return grantView(userId, await prisma.guestGrant.findUniqueOrThrow({ where: { id: grantId }, select: grantSelect }));
  },

  // FR-22: takes one thing back. An open copy of it closes at once.
  async removeGrant(userId: string, input: { workspaceId: string; grantId: string }, context: Context): Promise<{ success: true }> {
    await requireInviter(input.workspaceId, userId, context);
    const removed = await prisma.$transaction(async (tx) => {
      const grant = await tx.guestGrant.findFirst({ where: { id: input.grantId, workspaceId: input.workspaceId }, select: grantSelect });
      if (!grant) throw new AppError("NOT_FOUND", "This was already unshared.");
      await lockGuest(tx, input.workspaceId, grant.userId);
      const actor = { userId, label: await memberLabel(tx, userId) };
      const label = grant.conversation
        ? auditLabelOf({ kind: "CHANNEL", title: `#${grant.conversation.name ?? ""}`, private: grant.conversation.kind === "PRIVATE_CHANNEL" })
        : grant.page
          ? auditLabelOf({ kind: "PAGE", title: grant.page.title.trim() || "Untitled", private: grant.page.access === "PRIVATE" })
          : grant.decision?.question ?? "a decision";
      await revokeGrant(tx, { grant, actor });
      await recordAudit(tx, {
        workspaceId: input.workspaceId, actor: { type: "USER", userId, label: actor.label }, action: "GUEST_GRANT_REMOVED",
        target: { type: "GUEST", id: grant.userId, label: await memberLabel(tx, grant.userId) }, details: { itemLabel: label, kind: grant.kind }, client: context.client,
      });
      return grant;
    });
    await afterChange(input.workspaceId, removed.userId, userId);
    if (removed.pageId) await revokeLiveChannels(removed.userId);
    return { success: true };
  },

  // FR-25: a new end date, or none. The reminder runs again for the new date.
  async setExpiry(userId: string, input: { workspaceId: string; userId: string; expiresAt: Date | null }, context: Context, now = new Date()): Promise<{ expiresAt: Date | null }> {
    await requireInviter(input.workspaceId, userId, context);
    if (input.expiresAt) assertExpiry(input.expiresAt, now);
    await prisma.$transaction(async (tx) => {
      const before = await lockGuest(tx, input.workspaceId, input.userId);
      // membership: guest-aware (a write)
      await tx.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: input.userId } }, data: { guestExpiresAt: input.expiresAt, guestExpiryNotifiedAt: null } });
      await recordAudit(tx, {
        workspaceId: input.workspaceId, actor: { type: "USER", userId }, action: "GUEST_EXTENDED",
        target: { type: "GUEST", id: input.userId, label: await memberLabel(tx, input.userId) },
        details: { before: before.guestExpiresAt?.toISOString() ?? null, after: input.expiresAt?.toISOString() ?? null }, client: context.client,
      });
    });
    await afterChange(input.workspaceId, input.userId, userId);
    return { expiresAt: input.expiresAt };
  },

  // FR-26: a guest becomes a member: everything opens, and their grants and
  // end date go. Needs Invite members too, since that is what this does.
  async promote(userId: string, input: { workspaceId: string; userId: string }, context: Context): Promise<{ success: true }> {
    await requireInviter(input.workspaceId, userId, context);
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.ADD_MEMBER, context.requestId);
    await prisma.$transaction(async (tx) => {
      await lockGuest(tx, input.workspaceId, input.userId);
      // membership: guest-aware (a write)
      await tx.workspaceMember.update({
        where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: input.userId } },
        data: { role: "MEMBER", guestExpiresAt: null, guestInvitedById: null, guestExpiryNotifiedAt: null },
      });
      await tx.guestGrant.deleteMany({ where: { workspaceId: input.workspaceId, userId: input.userId } });
      await joinDefaultChannels(tx, input.workspaceId, input.userId);
      const label = await memberLabel(tx, input.userId);
      await recordActivity(tx, {
        workspaceId: input.workspaceId, actorUserId: userId, kind: "MEMBER_ROLE_CHANGED", subjectType: "MEMBER", subjectId: input.userId,
        summary: { member: label, previousRole: "GUEST", role: "MEMBER" },
      });
      await recordAudit(tx, { workspaceId: input.workspaceId, actor: { type: "USER", userId }, action: "GUEST_PROMOTED", target: { type: "GUEST", id: input.userId, label }, client: context.client });
    });
    await bumpCapabilityVersion(input.workspaceId);
    await afterChange(input.workspaceId, input.userId, userId);
    return { success: true };
  },

  // FR-22: out of the workspace; what they wrote stays under their name.
  async remove(userId: string, input: { workspaceId: string; userId: string }, context: Context): Promise<{ success: true }> {
    await requireInviter(input.workspaceId, userId, context);
    await prisma.$transaction(async (tx) => {
      await lockGuest(tx, input.workspaceId, input.userId);
      const actor = { userId, label: await memberLabel(tx, userId) };
      const { label } = await removeMemberCore(tx, input.workspaceId, input.userId, actor, { previousRole: "GUEST" });
      await recordAudit(tx, { workspaceId: input.workspaceId, actor: { type: "USER", userId, label: actor.label }, action: "GUEST_REMOVED", target: { type: "GUEST", id: input.userId, label }, client: context.client });
    });
    await afterMemberRemoved(input.workspaceId, input.userId);
    emitGuestChanged(input.workspaceId, input.userId, userId);
    return { success: true };
  },

  // The guest home (FR-23): only what is shared with them, never a hint of
  // what isn't. A member has nothing here; someone outside gets NOT_FOUND.
  async sharedWithMe(userId: string, input: { workspaceId: string }): Promise<SharedWithMeView> {
    // membership: guest-aware
    const member = await prisma.workspaceMember.findFirst({
      where: { ...accessMemberWhere(userId), workspaceId: input.workspaceId },
      select: { role: true, guestExpiresAt: true, workspace: { select: { id: true, name: true } } },
    });
    if (!member) throw new AppError("NOT_FOUND", "Workspace not found.");
    if (member.role !== "GUEST") return { workspace: member.workspace, channels: [], pages: [], decisions: [], expiresAt: null };
    const [grants, pageAccess] = await Promise.all([
      prisma.guestGrant.findMany({
        where: { userId, workspaceId: input.workspaceId, membership: activeGuestWhere() },
        select: {
          conversation: { select: { id: true, name: true, members: { where: { userId }, select: { userId: true } } } },
          page: { select: { id: true, title: true, icon: true } },
          decision: { select: { id: true, number: true, question: true, status: true, deletedAt: true } },
        },
      }),
      guestPageGrants(prismaTx, userId, { workspaceId: input.workspaceId }),
    ]);
    const channels = grants.flatMap(({ conversation }) => (conversation?.members.length ? [conversation] : []));
    const counts = await countsFor(userId, channels.map((channel) => channel.id));
    const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
    return {
      workspace: member.workspace,
      channels: channels.map((channel) => ({ id: channel.id, name: channel.name ?? "", unread: counts.get(channel.id)?.unread ?? 0 })).sort((a, b) => byName(a.name, b.name)),
      pages: grants.flatMap(({ page }) => {
        const access = page ? pageAccess.get(page.id) : undefined;
        return page && access ? [{ id: page.id, title: page.title, icon: page.icon, access: access.access }] : [];
      }).sort((a, b) => byName(a.title, b.title)),
      decisions: grants.flatMap(({ decision }) => (decision && !decision.deletedAt ? [{ id: decision.id, number: decision.number, question: decision.question, status: decision.status }] : [])).sort((a, b) => byName(a.question, b.question)),
      expiresAt: member.guestExpiresAt,
    };
  },

  // FR-23: whose name carries the "Guest" label here: today's guests, and
  // people who were guests when they left. A guest hears only about people
  // they already meet in what is shared with them.
  async labels(userId: string, input: { workspaceId: string }): Promise<GuestLabelsView> {
    const access = await getAccessRole(prismaTx, input.workspaceId, userId);
    if (!access) throw new AppError("NOT_FOUND", "Workspace not found.");
    const [current, left] = await Promise.all([
      // membership: guest-aware
      prisma.workspaceMember.findMany({ where: { workspaceId: input.workspaceId, role: "GUEST" }, select: { userId: true } }),
      prisma.activityEvent.findMany({
        where: { workspaceId: input.workspaceId, kind: "MEMBER_REMOVED", summary: { path: ["previousRole"], equals: "GUEST" } },
        orderBy: { createdAt: "desc" }, take: 1000, select: { subjectId: true },
      }),
    ]);
    const former = [...new Set(left.map((event) => event.subjectId))];
    // Someone who came back as a member is a member.
    const members = former.length ? new Set((await prisma.workspaceMember.findMany({ where: { ...fullMemberWhere(input.workspaceId), userId: { in: former } }, select: { userId: true } })).map((row) => row.userId)) : new Set<string>();
    let ids = [...new Set([...current.map((row) => row.userId), ...former.filter((id) => !members.has(id))])];
    if (access.guest && ids.length) ids = await metBy(userId, input.workspaceId, ids);
    if (!ids.length) return { guests: [] };
    const people = await prisma.user.findMany({ where: { id: { in: ids } }, orderBy: { username: "asc" }, select: { id: true, username: true } });
    return { guests: people.map((person) => ({ userId: person.id, username: person.username })) };
  },

  // The picker in the invite dialog and a guest's access drawer: what this
  // person may share, by name.
  async grantTargets(userId: string, input: { workspaceId: string; query: string }, context: Context): Promise<GuestGrantTarget[]> {
    await requireInviter(input.workspaceId, userId, context);
    const query = input.query.replace(/^#/, "").trim();
    const contains = `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const [channels, pages, decisions] = await Promise.all([
      prisma.conversation.findMany({
        where: {
          workspaceId: input.workspaceId, archivedAt: null,
          OR: [{ kind: "PUBLIC_CHANNEL" }, { kind: "PRIVATE_CHANNEL", members: { some: { userId } } }],
          ...(query ? { name: { contains: query, mode: "insensitive" as const } } : {}),
        },
        orderBy: { name: "asc" }, take: TARGETS_PER_KIND, select: { id: true, name: true, kind: true, topic: true },
      }),
      prisma.$queryRaw<{ id: string; title: string; access: string; parentTitle: string | null }[]>`
        SELECT p."id", p."title", p."access"::text AS "access", parent."title" AS "parentTitle"
        FROM "Page" p LEFT JOIN "Page" parent ON parent."id" = p."parentId"
        WHERE p."workspaceId" = ${input.workspaceId} AND p."kind" = 'DOC' AND p."databaseId" IS NULL
          AND ${readablePageFilter(userId, {}, "p")}
          ${query ? Prisma.sql`AND p."title" ILIKE ${contains}` : Prisma.empty}
        ORDER BY p."lastEditedAt" DESC NULLS LAST, p."createdAt" DESC LIMIT ${TARGETS_PER_KIND}`,
      prisma.decision.findMany({
        where: { workspaceId: input.workspaceId, deletedAt: null, ...(query ? { question: { contains: query, mode: "insensitive" as const } } : {}) },
        orderBy: { createdAt: "desc" }, take: TARGETS_PER_KIND, select: { id: true, number: true, question: true, status: true },
      }),
    ]);
    const STATUS = { PROPOSED: "Proposed", DECIDED: "Decided", SUPERSEDED: "Superseded" } as const;
    return [
      ...channels.map((channel): GuestGrantTarget => ({ kind: "CHANNEL", id: channel.id, title: channel.name ?? "", subtitle: channel.topic, private: channel.kind === "PRIVATE_CHANNEL" })),
      ...pages.map((page): GuestGrantTarget => ({ kind: "PAGE", id: page.id, title: page.title.trim() || "Untitled", subtitle: page.parentTitle?.trim() || null, private: page.access === "PRIVATE" })),
      ...decisions.map((decision): GuestGrantTarget => ({ kind: "DECISION", id: decision.id, title: decision.question, subtitle: [decision.number ? `Decision ${decision.number}` : null, STATUS[decision.status]].filter(Boolean).join(" · "), private: false })),
    ];
  },
};

// Of these guests, the ones a guest can see in what is shared with them: in
// one of their channels, or as an author in a channel, page or decision.
async function metBy(userId: string, workspaceId: string, candidates: string[]): Promise<string[]> {
  const grants = await prisma.guestGrant.findMany({ where: { userId, workspaceId, membership: activeGuestWhere() }, select: { conversationId: true, pageId: true, decisionId: true } });
  const ids = (key: "conversationId" | "pageId" | "decisionId") => grants.flatMap((grant) => (grant[key] ? [grant[key]] : []));
  const [conversationIds, pageIds, decisionIds] = [ids("conversationId"), ids("pageId"), ids("decisionId")];
  const [inChannel, wrote, commented, dissented] = await Promise.all([
    prisma.conversationMember.findMany({ where: { conversationId: { in: conversationIds }, userId: { in: candidates } }, distinct: ["userId"], select: { userId: true } }),
    prisma.message.findMany({ where: { conversationId: { in: conversationIds }, authorId: { in: candidates } }, distinct: ["authorId"], select: { authorId: true } }),
    prisma.pageComment.findMany({ where: { thread: { pageId: { in: pageIds } }, authorId: { in: candidates } }, distinct: ["authorId"], select: { authorId: true } }),
    prisma.decisionDissent.findMany({ where: { decisionId: { in: decisionIds }, withdrawnAt: null, authorId: { in: candidates } }, distinct: ["authorId"], select: { authorId: true } }),
  ]);
  const met = new Set([userId, ...inChannel.map((row) => row.userId), ...[...wrote, ...commented, ...dissented].flatMap((row) => (row.authorId ? [row.authorId] : []))]);
  return candidates.filter((id) => met.has(id));
}
