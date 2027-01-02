
import { Prisma } from "../../app/generated/prisma/client";
import { redis } from "../cache/redis";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive, withLiveChanges } from "../live/publish";
import { invalidateUserSessions } from "../middleware/auth";
import { captureError } from "../observability/sentry";
import { erasePagesForMember, pagesNamingMember, rewriteMentionsOfMember } from "../pages/erase-member";
import { pagesAfterMemberLeft } from "../pages/page-membership";
import { recordActivity } from "./activity.service";
import { confirmIdentity } from "./confirm.service";
import { withdrawReviewsForMember } from "./decision-review.service";
import { clearOwnerForMember } from "./decision-record";
import { afterMemberLeft } from "./conversation-membership";
import { exportKnowledge } from "./page-export.service";
import { presenceKey } from "./presence.service";
import type { FileStorage } from "./files/storage";
import { recordSecurityEvent, sessionService, type Client } from "./session.service";
import { verifyTwoStepCode } from "./two-step.service";
import { eraseIntelligenceForMember } from "../intelligence/erase-member";
import { exportIntelligence } from "../intelligence/intelligence-export";
import { eraseWorkForMember } from "../work/erase-member";
import { exportWork } from "../work/work-export";
import { afterMemberRemoved, invalidateUserWorkspaceLists, invalidateWorkspaceCache } from "./workspace.service";
import { eraseEnterpriseForMember } from "../enterprise/erase-member";
import { exportEnterprise } from "../enterprise/enterprise-export";
import { erasePremisesForMember } from "../premises/erase-member";
import { exportPremises } from "../premises/premises-export";
import { fullMemberWhere } from "../enterprise/membership";
import { heldWorkspaces, twoStepNeededMessage } from "../two-step/context";

// Your data (settings PRD, FR-17 to FR-19): download it, close the account
// with a 30-day grace period, and erase it once that has passed. Erasing keeps
// the user row so discussions, replies and decisions stay in their
// workspaces, attributed to "Former member"; everything personal goes.

export const GRACE_DAYS = 30;
export const FORMER_MEMBER = "Former member";
const DAY = 24 * 60 * 60 * 1000;

type Options = { client?: Client; sessionId?: string };

// Drops every row of these workspaces, however deep it sits.
function withoutWorkspaces<T>(value: T, leftOut: ReadonlyMap<string, string>): T {
  if (Array.isArray(value)) {
    return value
      .filter((row) => !(row && typeof row === "object" && "workspaceId" in row && leftOut.has(row.workspaceId as string)))
      .map((row) => withoutWorkspaces(row, leftOut)) as T;
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withoutWorkspaces(entry, leftOut)])) as T;
  }
  return value;
}

async function endEverySession(userId: string): Promise<void> {
  await invalidateUserSessions(userId, null);
  const open = await prisma.userSession.findMany({ where: { userId, endedAt: null }, select: { id: true } });
  await sessionService.endSessions(userId, open.map((row) => row.id));
}

export const accountService = {
  // FR-17: everything a person put into Commons, as one JSON document. What
  // they wrote in a workspace that waits for their two-step sign-in is left
  // out and named, until they turn it on (H7 FR-84).
  async exportData(userId: string, options: Options = {}) {
    const [user, memberships, discussions, comments, decisions, reactions, saved, preference, levels, digest, digestOptOuts, connections, views, dissents, questions, revisits, outcomes, links] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true, username: true, name: true, createdAt: true, usernameChangedAt: true, totpEnabledAt: true } }),
      // membership: guest-aware (the person's own memberships)
    prisma.workspaceMember.findMany({ where: { userId }, select: { role: true, createdAt: true, workspace: { select: { id: true, name: true, slug: true } } }, orderBy: { createdAt: "asc" } }),
      prisma.discussion.findMany({ where: { authorId: userId }, select: { id: true, workspaceId: true, title: true, body: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: "asc" } }),
      prisma.comment.findMany({ where: { authorId: userId }, select: { id: true, workspaceId: true, discussionId: true, parentCommentId: true, body: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: "asc" } }),
      prisma.decision.findMany({
        where: { createdById: userId, deletedAt: null },
        select: {
          id: true, workspaceId: true, sourceDiscussionId: true, question: true, outcome: true, rationale: true, alternatives: true, followUp: true, status: true, decidedAt: true, createdAt: true, updatedAt: true,
          // Signature depth (H2 FRD, FR-44): the structure the person gave
          // their decisions, with the assumptions written on them.
          type: true, templateFields: true, optionsMatrix: true, confidence: true, reversibility: true, revisitAt: true, outcomeReviewAt: true,
          assumptions: { select: { text: true, state: true, note: true, checkedAt: true, createdAt: true }, orderBy: { position: "asc" } },
          // Intelligence (H6 FRD, FR-35): proposed from an AI draft.
          aiAssisted: true,
          // Enterprise (H7 FRD, FR-18, FR-79): the right it was finalized
          // with, the team that owns it, and how it was made.
          finalizedAuthority: true, createdVia: true, team: { select: { name: true, handle: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.reaction.findMany({ where: { userId }, select: { workspaceId: true, discussionId: true, commentId: true, messageId: true, emoji: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      prisma.savedItem.findMany({ where: { userId }, select: { workspaceId: true, discussionId: true, commentId: true, decisionId: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      prisma.userPreference.findUnique({
        where: { userId },
        select: {
          theme: true, motion: true, density: true, startPage: true, defaultWorkspaceId: true, mutedKinds: true, digestHour: true, timeZone: true,
          // Real time (H3 FRD, FR-68): push previews, quiet hours and status.
          pushPreviews: true, quietStart: true, quietEnd: true,
          statusEmoji: true, statusText: true, statusExpiresAt: true, dndUntil: true, setAway: true,
        },
      }),
      prisma.workspaceNotificationLevel.findMany({ where: { userId }, select: { workspaceId: true, level: true } }),
      prisma.digestPreference.findUnique({ where: { userId }, select: { enabled: true } }),
      prisma.digestWorkspaceOptOut.findMany({ where: { userId }, select: { workspaceId: true } }),
      // Google and GitHub (Google and GitHub sign-in FRD, FR-27): which ones
      // and their emails, never a token (none are stored).
      prisma.oAuthAccount.findMany({ where: { userId }, select: { provider: true, email: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      // Saved views (signature depth TDD, Security and privacy).
      prisma.savedView.findMany({ where: { userId }, select: { workspaceId: true, name: true, page: true, query: true, position: true, createdAt: true }, orderBy: [{ workspaceId: "asc" }, { position: "asc" }] }),
      // Signature depth (H2 FRD, FR-44): dissent notes with their earlier
      // wordings, questions asked, revisits, outcome reviews and links made.
      prisma.decisionDissent.findMany({
        where: { authorId: userId },
        select: { workspaceId: true, decisionId: true, body: true, withdrawnAt: true, createdAt: true, updatedAt: true, revisions: { select: { body: true, createdAt: true }, orderBy: { createdAt: "asc" } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.commentQuestion.findMany({ where: { askerId: userId }, select: { workspaceId: true, discussionId: true, commentId: true, answeredAt: true, answerCommentId: true, answerDecisionId: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      prisma.decisionRevisit.findMany({ where: { actorId: userId }, select: { workspaceId: true, decisionId: true, dueAt: true, nextAt: true, choice: true, assumptions: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      prisma.decisionOutcome.findMany({ where: { actorId: userId }, select: { workspaceId: true, decisionId: true, result: true, learning: true, nextStep: true, nextAt: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      prisma.decisionLink.findMany({ where: { createdById: userId }, select: { workspaceId: true, fromId: true, toId: true, type: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    ]);
    const realTime = await exportRealTime(userId);
    // Knowledge (H4 FRD, FR-74): pages as Markdown, databases as CSV, page
    // comments, named versions and action items; links point at the app.
    const knowledge = await exportKnowledge(userId, process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ?? "");
    // Work (H5 FRD, FR-80): tasks, task comments, projects and rules.
    const work = await exportWork(userId);
    // Intelligence (H6 FRD, FR-50): AI preferences, ratings and usage counts.
    const intelligence = await exportIntelligence(userId);
    // Enterprise (H7 FRD, FR-79): teams, guest access, tokens (never a
    // secret), sign-in links, imports and their own admin actions.
    const enterprise = await exportEnterprise(userId);
    // Public Premises: their answers to notices, and what they did as a curator.
    const premises = await exportPremises(userId);
    await recordSecurityEvent(userId, "DATA_EXPORTED", options);
    const { statusEmoji, statusText, statusExpiresAt, dndUntil, setAway, ...preferences } = preference ?? {};
    const held = heldWorkspaces(userId);
    const content = withoutWorkspaces({
      discussions,
      replies: comments,
      decisions,
      reactions,
      savedItems: saved,
      savedViews: views,
      dissentNotes: dissents.map(({ revisions, ...row }) => ({ ...row, earlierWordings: revisions })),
      questionsAsked: questions,
      revisits,
      outcomeReviews: outcomes,
      decisionLinks: links,
      ...realTime,
      ...knowledge,
      ...work,
      ...intelligence,
      ...enterprise,
      ...premises,
    }, held);
    return {
      format: "commons-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      ...(held.size ? { leftOut: [...held].map(([workspaceId, workspace]) => ({ workspaceId, workspace, reason: twoStepNeededMessage(workspace) })) } : {}),
      profile: { ...user, twoStepSignIn: Boolean(user.totpEnabledAt), totpEnabledAt: undefined },
      memberships: memberships.map((row) => ({ workspaceId: row.workspace.id, workspace: row.workspace.name, slug: row.workspace.slug, role: row.role, joinedAt: row.createdAt })),
      ...content,
      connectedAccounts: connections.map((row) => ({ provider: row.provider === "GOOGLE" ? "google" : "github", email: row.email, connectedAt: row.createdAt })),
      settings: {
        preferences: preference ? preferences : null,
        status: preference ? { emoji: statusEmoji ?? null, text: statusText ?? null, expiresAt: statusExpiresAt ?? null, doNotDisturbUntil: dndUntil ?? null, setAway: setAway ?? false } : null,
        notificationLevels: levels,
        dailyDigest: { enabled: digest?.enabled ?? true, workspacesLeftOut: digestOptOuts.map((row) => row.workspaceId) },
      },
    };
  },

  // FR-18: the password (and a code with two-step on); refused while the
  // person owns a workspace; every session ends.
  async close(userId: string, input: { password?: string; code?: string }, options: Options = {}) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true, totpEnabledAt: true, closedAt: true } });
    if (user.closedAt) throw new AppError("CONFLICT", "This account is already closed.");
    await confirmIdentity(user, input.password, options.sessionId);
    if (user.totpEnabledAt) {
      if (!input.code) throw new AppError("BAD_REQUEST", "Enter a code from your authenticator app or a recovery code.");
      if (!(await verifyTwoStepCode(userId, input.code, options))) throw new AppError("FORBIDDEN", "That code didn't work.");
    }
    // membership: full (owners only)
    const owned = await prisma.workspaceMember.findMany({ where: { userId, role: "OWNER" }, select: { workspace: { select: { name: true } } }, orderBy: { createdAt: "asc" } });
    if (owned.length) {
      const names = owned.map((row) => row.workspace.name);
      throw new AppError("CONFLICT", `Transfer ownership or delete ${names.length === 1 ? "this workspace" : "these workspaces"} first: ${names.join(", ")}.`);
    }

    const { count } = await prisma.user.updateMany({ where: { id: userId, closedAt: null }, data: { closedAt: new Date() } });
    if (count !== 1) throw new AppError("CONFLICT", "This account is already closed.");
    await recordSecurityEvent(userId, "ACCOUNT_CLOSED", options);
    await endEverySession(userId);
    return { closed: true as const, eraseAfter: new Date(Date.now() + GRACE_DAYS * DAY) };
  },

  // Enterprise FR-68: an account a workspace created (SSO or SCIM) closes
  // when that workspace deactivates it and it belongs to no other, as a guest
  // or a member. No password: the workspace decides. The usual 30 days follow.
  async closeManaged(userId: string, workspaceId: string) {
    const { count } = await prisma.user.updateMany({
      // membership: guest-aware (a guest still belongs somewhere)
      where: { id: userId, managedByWorkspaceId: workspaceId, closedAt: null, memberships: { none: {} } },
      data: { closedAt: new Date() },
    });
    if (count !== 1) return false;
    await recordSecurityEvent(userId, "ACCOUNT_CLOSED");
    await endEverySession(userId);
    return true;
  },

  // Signing in during the grace period restores the account (FR-18).
  async restoreIfClosed(userId: string, options: Options = {}) {
    const { count } = await prisma.user.updateMany({ where: { id: userId, closedAt: { not: null }, erasedAt: null }, data: { closedAt: null } });
    if (count === 1) await recordSecurityEvent(userId, "ACCOUNT_RESTORED", options);
    return count === 1;
  },

  // FR-19: accounts closed more than 30 days ago, a few at a time. An account
  // that owns a workspace again (ownership handed to it during the grace
  // period) is skipped and reported.
  async eraseClosedAccounts(options: { storage: FileStorage | null; deadline: number; now?: Date; batch?: number }) {
    const now = options.now ?? new Date();
    const result = { erased: 0, skipped: [] as string[], done: false };
    const due = await prisma.user.findMany({
      where: { closedAt: { lt: new Date(now.getTime() - GRACE_DAYS * DAY) }, erasedAt: null },
      select: { id: true },
      orderBy: { closedAt: "asc" },
      take: options.batch ?? 20,
    });
    for (const { id } of due) {
      if (Date.now() > options.deadline) return result;
      // Live notices from inside the erasure wait until it has committed.
      const outcome = await withLiveChanges(() => eraseAccount(id, options.storage), (result) => result === "erased");
      if (outcome === "erased") result.erased += 1;
      else result.skipped.push(id);
    }
    result.done = due.length < (options.batch ?? 20) || result.erased === 0;
    return result;
  },
};

// Real time (H3 FRD, FR-68; NFR-2): the person's messages, conversations,
// polls, own votes, scheduled messages, reminders and push devices. A
// conversation's name is included only where they can still see it (a public
// channel of a workspace they belong to, or one they are in), so a private
// channel they have left is never named; nobody else's vote is included.
async function exportRealTime(userId: string) {
  const [workspaces, joined, messages, polls, votes, scheduled, reminders, devices] = await Promise.all([
    prisma.workspaceMember.findMany({ where: fullMemberWhere(undefined, userId), select: { workspaceId: true } }),
    prisma.conversationMember.findMany({
      where: { userId },
      select: { conversationId: true, workspaceId: true, joinedAt: true, lastReadAt: true, notifyLevel: true, conversation: { select: { kind: true, name: true, archivedAt: true } } },
      orderBy: { joinedAt: "asc" },
    }),
    prisma.message.findMany({
      where: { authorId: userId, kind: { not: "SYSTEM" } },
      select: {
        id: true, workspaceId: true, conversationId: true, kind: true, body: true, replyToId: true, editedAt: true, deletedAt: true, createdAt: true,
        conversation: { select: { kind: true, name: true } },
        revisions: { select: { body: true, createdAt: true }, orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.poll.findMany({
      where: { createdById: userId },
      select: {
        id: true, workspaceId: true, conversationId: true, discussionId: true, question: true, multiple: true, anonymous: true, closesAt: true, closedAt: true, createdAt: true,
        options: { select: { label: true }, orderBy: { position: "asc" } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.pollVote.findMany({
      where: { userId },
      select: { pollId: true, createdAt: true, option: { select: { label: true } }, poll: { select: { workspaceId: true, conversationId: true, question: true, conversation: { select: { kind: true } } } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.scheduledMessage.findMany({
      where: { authorId: userId },
      select: { id: true, workspaceId: true, conversationId: true, discussionId: true, parentCommentId: true, body: true, sendAt: true, timeZone: true, status: true, failureReason: true, createdAt: true },
      orderBy: { sendAt: "asc" },
    }),
    prisma.reminder.findMany({
      where: { userId },
      select: { workspaceId: true, note: true, remindAt: true, status: true, messageId: true, commentId: true, discussionId: true, decisionId: true, firedAt: true, doneAt: true, createdAt: true },
      orderBy: { remindAt: "asc" },
    }),
    // Labels only: endpoints and keys are capability secrets.
    prisma.pushSubscription.findMany({ where: { userId }, select: { deviceLabel: true, createdAt: true, lastSuccessAt: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const memberOf = new Set(workspaces.map((row) => row.workspaceId));
  const inConversation = new Set(joined.map((row) => row.conversationId));
  const canSee = (conversationId: string, workspaceId: string, kind: string) =>
    inConversation.has(conversationId) || (kind === "PUBLIC_CHANNEL" && memberOf.has(workspaceId));
  const channelName = (conversationId: string, workspaceId: string, conversation: { kind: string; name: string | null }) =>
    conversation.name && canSee(conversationId, workspaceId, conversation.kind) ? conversation.name : null;

  return {
    conversations: joined.map((row) => ({
      conversationId: row.conversationId,
      workspaceId: row.workspaceId,
      kind: row.conversation.kind,
      name: row.conversation.name,
      archived: Boolean(row.conversation.archivedAt),
      joinedAt: row.joinedAt,
      lastReadAt: row.lastReadAt,
      notifyLevel: row.notifyLevel,
    })),
    messages: messages.map(({ conversation, revisions, ...row }) => ({
      ...row,
      conversationKind: conversation.kind,
      conversation: channelName(row.conversationId, row.workspaceId, conversation),
      earlierWordings: revisions,
    })),
    polls: polls.map(({ options, ...row }) => ({ ...row, options: options.map((option) => option.label) })),
    pollVotes: votes.map((vote) => {
      const { poll } = vote;
      // A discussion poll is visible to the workspace; a conversation poll to
      // whoever can see the conversation.
      const visible = poll.conversationId && poll.conversation ? canSee(poll.conversationId, poll.workspaceId, poll.conversation.kind) : !poll.conversationId && memberOf.has(poll.workspaceId);
      return visible
        ? { pollId: vote.pollId, workspaceId: poll.workspaceId, question: poll.question, option: vote.option.label, votedAt: vote.createdAt }
        : { pollId: vote.pollId, workspaceId: poll.workspaceId, question: null, option: null, votedAt: vote.createdAt };
    }),
    scheduledMessages: scheduled,
    reminders,
    pushDevices: devices.map((row) => ({ device: row.deviceLabel, addedAt: row.createdAt, lastDeliveredAt: row.lastSuccessAt })),
  };
}

async function eraseAccount(userId: string, storage: FileStorage | null): Promise<"erased" | "skipped"> {
  // membership: full (owners only)
  const owns = await prisma.workspaceMember.count({ where: { userId, role: "OWNER" } });
  if (owns) return "skipped";
  const before = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { avatarKey: true, username: true, email: true } });
  // membership: guest-aware (erasure removes every membership)
  const memberships = await prisma.workspaceMember.findMany({ where: { userId }, select: { workspaceId: true, role: true } });
  // Pages whose content may mention them, rewritten after the transaction (H4 FR-74).
  const namingPages = await pagesNamingMember(userId, memberships.map((row) => row.workspaceId));

  await prisma.$transaction(async (tx) => {
    // Strip the row first, so every label written below reads "Former member".
    await tx.user.update({
      where: { id: userId },
      data: {
        email: `erased-${userId}@invalid.commons`,
        username: `former_${userId.slice(-22).toLowerCase()}`,
        name: FORMER_MEMBER,
        passwordHash: null,
        avatarKey: null,
        totpSecret: null,
        totpEnabledAt: null,
        totpLastStep: null,
        usernameChangedAt: null,
        erasedAt: new Date(),
      },
    });
    for (const membership of memberships) {
      // membership: guest-aware (erasure removes every membership)
      await tx.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId: membership.workspaceId, userId } } });
      await withdrawReviewsForMember(tx, membership.workspaceId, userId, { userId, label: FORMER_MEMBER });
      await clearOwnerForMember(tx, membership.workspaceId, userId);
      await afterMemberLeft(tx, membership.workspaceId, userId);
      await pagesAfterMemberLeft(tx, membership.workspaceId, userId);
      await recordActivity(tx, {
        workspaceId: membership.workspaceId,
        actorUserId: userId,
        actorLabel: FORMER_MEMBER,
        kind: "MEMBER_REMOVED",
        subjectType: "MEMBER",
        subjectId: userId,
        summary: { member: FORMER_MEMBER, previousRole: membership.role, left: true },
      });
    }
    // Personal data.
    await tx.userSession.deleteMany({ where: { userId } });
    await tx.securityEvent.deleteMany({ where: { userId } });
    await tx.userPreference.deleteMany({ where: { userId } });
    await tx.savedItem.deleteMany({ where: { userId } });
    await tx.savedView.deleteMany({ where: { userId } });
    await tx.discussionFollow.deleteMany({ where: { userId } });
    await tx.recoveryCode.deleteMany({ where: { userId } });
    // The user row stays as "Former member", so its connections are deleted
    // here, not by the cascade (Google and GitHub sign-in FRD, FR-27).
    await tx.oAuthAccount.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { recipientUserId: userId } });
    await tx.digestDelivery.deleteMany({ where: { userId } });
    await tx.digestPreference.deleteMany({ where: { userId } });
    await tx.digestWorkspaceOptOut.deleteMany({ where: { userId } });
    // Names copied next to content.
    await tx.decision.updateMany({ where: { createdById: userId }, data: { createdByLabel: FORMER_MEMBER } });
    await tx.decisionRevision.updateMany({ where: { actorUserId: userId }, data: { actorLabel: FORMER_MEMBER } });
    await tx.decisionReview.updateMany({ where: { reviewerId: userId }, data: { reviewerLabel: FORMER_MEMBER } });
    await tx.decisionReview.updateMany({ where: { requestedById: userId }, data: { requestedByLabel: FORMER_MEMBER } });
    await tx.decisionSupersession.updateMany({ where: { authorizedById: userId }, data: { authorizedByLabel: FORMER_MEMBER } });
    await tx.activityEvent.updateMany({ where: { actorUserId: userId }, data: { actorLabel: FORMER_MEMBER } });
    await tx.discussionRevision.updateMany({ where: { editedById: userId }, data: { editorLabel: FORMER_MEMBER } });
    await tx.commentRevision.updateMany({ where: { editedById: userId }, data: { editorLabel: FORMER_MEMBER } });
    // Signature depth (H2 FRD, FR-44): dissent notes, revisits, outcome
    // reviews and links keep their text, shown as "Former member" with the
    // id gone; questions stay on their replies without an asker.
    await tx.decisionDissent.updateMany({ where: { authorId: userId }, data: { authorId: null, authorLabel: FORMER_MEMBER } });
    await tx.decisionRevisit.updateMany({ where: { actorId: userId }, data: { actorId: null, actorLabel: FORMER_MEMBER } });
    await tx.decisionOutcome.updateMany({ where: { actorId: userId }, data: { actorId: null, actorLabel: FORMER_MEMBER } });
    await tx.decisionLink.updateMany({ where: { createdById: userId }, data: { createdById: null, createdByLabel: FORMER_MEMBER } });
    await tx.commentQuestion.updateMany({ where: { askerId: userId }, data: { askerId: null } });
    await tx.decisionRevision.updateMany({ where: { ownerId: userId }, data: { ownerLabel: FORMER_MEMBER } });
    // Real time (H3 FRD, FR-68): messages, polls and channels stay with the
    // author shown as "Former member"; votes keep their counts without the
    // voter; scheduled messages, reminders, mentions and push subscriptions
    // go (status went with the preferences above; conversation memberships
    // went with the workspace memberships).
    await tx.message.updateMany({ where: { authorId: userId }, data: { authorLabel: FORMER_MEMBER } });
    await tx.poll.updateMany({ where: { createdById: userId }, data: { createdByLabel: FORMER_MEMBER } });
    await tx.poll.updateMany({ where: { closedById: userId }, data: { closedByLabel: FORMER_MEMBER } });
    await tx.conversation.updateMany({ where: { createdById: userId }, data: { createdByLabel: FORMER_MEMBER } });
    await tx.pollVote.updateMany({ where: { userId }, data: { userId: null } });
    await tx.scheduledMessage.deleteMany({ where: { authorId: userId } });
    await tx.reminder.deleteMany({ where: { userId } });
    await tx.messageMention.deleteMany({ where: { userId } });
    await tx.pushSubscription.deleteMany({ where: { userId } });
    // Knowledge (H4 FRD, FR-74): pages they created stay as "Former member",
    // their private pages are purged, comments stay as "Former member", and
    // they leave version authors, page editors and action-item owners.
    await erasePagesForMember(tx, userId, FORMER_MEMBER);
    // Work (H5 FRD, FR-80): tasks, comments, projects and rules stay as
    // "Former member"; they are unassigned and stop leading projects;
    // mentions of them in descriptions and comments are rewritten.
    await eraseWorkForMember(tx, { userId, username: before.username, workspaceIds: memberships.map((row) => row.workspaceId), label: FORMER_MEMBER });
    // Intelligence (H6 FRD, FR-50): cached AI output goes (visit times went
    // with the memberships, AI preferences with the preferences); usage rows
    // and ratings stay as counts without them; decisions keep aiAssisted.
    await eraseIntelligenceForMember(tx, userId);
    // Enterprise (H7 FRD, FR-79): personal tokens and sign-in identities go
    // (teams, grants and guest access went with the memberships); what they
    // set up for a workspace and the admin log stay as "Former member".
    await eraseEnterpriseForMember(tx, { userId, email: before.email, username: before.username, label: FORMER_MEMBER });
    // Public Premises: answers on decisions stay as "Former member", and what
    // a curator did stays as "A curator"; the facts do not change.
    await erasePremisesForMember(tx, userId, FORMER_MEMBER);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "ActivityEvent" SET "summary" = jsonb_set("summary"::jsonb, '{member}', to_jsonb(${FORMER_MEMBER}::text))
      WHERE "subjectType" = 'MEMBER' AND "subjectId" = ${userId} AND "summary" ? 'member'`);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "ActivityEvent" SET "summary" = jsonb_set("summary"::jsonb, '{reviewer}', to_jsonb(${FORMER_MEMBER}::text))
      WHERE "summary"->>'reviewerId' = ${userId}`);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "ActivityEvent" SET "summary" = jsonb_set("summary"::jsonb, '{owner}', to_jsonb(${FORMER_MEMBER}::text))
      WHERE "kind" = 'DECISION_DETAILS_CHANGED' AND "summary"->>'ownerId' = ${userId} AND "summary" ? 'owner'`);
  }, { timeout: 30_000 });

  if (before.avatarKey && storage) await storage.delete(before.avatarKey).catch(() => undefined);
  // Mentions of them in page content now read "Former member" (page.content).
  await rewriteMentionsOfMember(userId, FORMER_MEMBER, namingPages);
  await invalidateUserSessions(userId, null);
  await invalidateUserWorkspaceLists(userId);
  // The presence mirror goes at once rather than when it expires, and
  // teammates' open pages redraw the name as "Former member" (H3 FR-68).
  await redis.del(presenceKey(userId)).catch((error: unknown) => captureError(error, { area: "account", step: "erase-presence" }));
  for (const membership of memberships) {
    await afterMemberRemoved(membership.workspaceId, userId);
    await invalidateWorkspaceCache(membership.workspaceId);
    emitLive({ k: "profile.changed", w: membership.workspaceId, by: userId });
  }
  return "erased";
}
