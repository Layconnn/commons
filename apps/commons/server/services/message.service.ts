import type { ConversationKind, ConversationPerson } from "@repo/validators/conversation";
import { REACTION_EMOJI } from "@repo/validators/discussion";
import {
  MESSAGE_PAGE,
  MESSAGE_SINCE_MAX,
  QUOTE_PREVIEW_MAX,
  type EditMessageInput,
  type ListMessagesInput,
  type MessageItem,
  type MessagePage,
  type MessageReaction,
  type MessageRefInput,
  type MessageRevisionItem,
  type MessagesSinceInput,
  type MoveToDiscussionInput,
  type ReactToMessageInput,
  type SendMessageInput,
  type SystemMetadata,
} from "@repo/validators/message";
import { Prisma } from "../../app/generated/prisma/client";

import { decodeMessageCursor, encodeMessageCursor } from "../../lib/realtime/codecs";
import { conversationSourceTitle, ERROR_COPY, systemLineText } from "../../lib/realtime/labels";
import { BROADCAST_MAX } from "../../lib/realtime/limits";
import { redis } from "../cache/redis";
import { prisma, prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { guestDecisionAccess, guestIdsAmong } from "../guests/guest-access";
import { emitConversation } from "../realtime/audience";
import { extractMentions } from "../utils/mentions";
import { extractTeamHandles } from "../../lib/enterprise/team-handles";
import { activeTeamHandles } from "../teams/team-mentions";
import { activityActorLabel } from "./activity.service";
import { participantIds, requireConversation, type AccessibleConversation } from "./conversation.access";
import type { Tx } from "./decision-record";
import { discussionService } from "./discussion.service";
import { attachmentService, attachmentsSelect } from "./files/attachment.service";
import { notificationService } from "./notification.service";

// Messages (real time TDD, APIs; FRD FR-16 to FR-27). Other rows post through
// this service: the due runner sends scheduled messages (row 7), channels post
// system lines (row 2), polls and /decide post their cards (rows 6 and 8).
//
// Every read and write checks the conversation with requireConversation, so a
// private conversation answers NOT_FOUND to anyone outside it (NFR-2, NFR-7).
// Notices go through emitConversation (private ones only to participants'
// own channels) and carry ids, never text; tabs fetch through message.since
// and message.get.

export type SendOptions = {
  // Post inside the caller's transaction (the due runner, polls, /decide).
  tx?: Tx;
  // The scheduled message this send delivers (FR-43): stored on the message.
  scheduledMessageId?: string;
  // POLL and DECISION cards (rows 6 and 8); USER and ME otherwise.
  kind?: "POLL" | "DECISION";
  metadata?: { decisionId: string } | null;
};

export type SystemLineConversation = { id: string; workspaceId: string; kind: ConversationKind };

// What the sender sees after a send that mentions people (FR-23): someone not
// in a public channel (notified; "Ada isn't in #x. Add them?") or who cannot
// see a private conversation (not notified; "Ada can't see this conversation.").
export type MentionNotices = { notInConversation: ConversationPerson[]; cannotSee: ConversationPerson[] };
export type SentMessage = MessageItem & { mentionNotices: MentionNotices };

type Db = Tx;

const MESSAGE_NOT_FOUND = "Message not found.";
const PEOPLE_SHOWN = 10;
// message.since also returns this much before its anchor, so a message that
// committed late with an earlier time is never skipped (FR-17).
const SINCE_LOOKBACK_MS = 10_000;
// A discussion's body limit (createDiscussionInputSchema).
const DISCUSSION_BODY_MAX = 5000;

const personSelect = { id: true, name: true, username: true, avatarKey: true } as const;

const messageSelect = {
  id: true, workspaceId: true, conversationId: true, authorId: true, authorLabel: true, kind: true, body: true, metadata: true,
  replyToId: true, clientNonce: true, createdAt: true, editedAt: true, deletedAt: true,
  author: { select: personSelect },
  attachments: attachmentsSelect,
  reactions: { select: { emoji: true, userId: true, user: { select: { name: true, username: true } } }, orderBy: { createdAt: "asc" } },
  replyTo: { select: { id: true, authorLabel: true, body: true, deletedAt: true, author: { select: { name: true, username: true } } } },
  poll: { select: { id: true } },
  promotedDecisions: { where: { deletedAt: null }, select: { id: true, question: true }, orderBy: { createdAt: "asc" }, take: 1 },
} as const satisfies Prisma.MessageSelect;

type MessageRow = Prisma.MessageGetPayload<{ select: typeof messageSelect }>;

// guests: who is a guest of the workspace, named "(Guest)" in the list (H7 FR-23).
export function summarizeReactions(rows: Array<{ emoji: string; userId: string; user: { name: string | null; username: string } }>, viewerId: string, guests: ReadonlySet<string> = new Set()): MessageReaction[] {
  return REACTION_EMOJI.flatMap((emoji) => {
    const matching = rows.filter((row) => row.emoji === emoji);
    if (!matching.length) return [];
    const ordered = [...matching].sort((a, b) => Number(b.userId === viewerId) - Number(a.userId === viewerId));
    return [{
      emoji,
      count: matching.length,
      mine: matching.some((row) => row.userId === viewerId),
      people: ordered.slice(0, PEOPLE_SHOWN).map((row) => (row.userId === viewerId ? "You" : `${activityActorLabel(row.user)}${guests.has(row.userId) ? " (Guest)" : ""}`)),
    }];
  });
}

// The first characters of a message, on one line (FR-22).
export function quotePreview(body: string, length = QUOTE_PREVIEW_MAX): string {
  const plain = body.replace(/\s+/g, " ").trim();
  return plain.length > length ? `${plain.slice(0, length - 1).trimEnd()}…` : plain;
}

function toItem(row: MessageRow, viewerId: string, guests: ReadonlySet<string>): MessageItem {
  const deleted = Boolean(row.deletedAt);
  return {
    id: row.id,
    conversationId: row.conversationId,
    workspaceId: row.workspaceId,
    kind: row.kind,
    // The author's current name, or the label kept after they left or were erased.
    author: row.author
      ? { id: row.author.id, label: activityActorLabel(row.author), username: row.author.username, avatarKey: row.author.avatarKey }
      : { id: null, label: row.authorLabel, username: null, avatarKey: null },
    body: deleted ? "" : row.body,
    metadata: (row.metadata ?? null) as MessageItem["metadata"],
    replyTo: row.replyTo ? {
      id: row.replyTo.id,
      authorLabel: row.replyTo.author ? activityActorLabel(row.replyTo.author) : row.replyTo.authorLabel,
      preview: row.replyTo.deletedAt ? "" : quotePreview(row.replyTo.body),
      deleted: Boolean(row.replyTo.deletedAt),
    } : null,
    reactions: deleted ? [] : summarizeReactions(row.reactions, viewerId, guests),
    attachments: deleted ? [] : row.attachments,
    pollId: row.poll?.id ?? null,
    promotedDecision: row.promotedDecisions[0] ?? null,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    deletedAt: row.deletedAt,
    // Only the author's own tabs need it, to match an optimistic send.
    clientNonce: row.authorId === viewerId ? row.clientNonce : null,
  };
}

// Items for rows, with system lines worded from their metadata at read time,
// so names stay current (FRD, States and copy): the body of a SYSTEM item is
// its sentence ("Ada added Sam and Lin.").
async function toItems(db: Db, rows: MessageRow[], viewerId: string): Promise<MessageItem[]> {
  const first = rows[0];
  if (!first) return [];
  const guests = await guestIdsAmong(db, first.workspaceId, [viewerId, ...rows.flatMap((row) => row.reactions.map((reaction) => reaction.userId))]);
  const items = rows.map((row) => toItem(row, viewerId, guests));
  // A guest sees the decision a message became only when it is shared with them (H7 FR-20).
  if (guests.has(viewerId)) {
    for (const item of items) {
      if (item.promotedDecision && !(await guestDecisionAccess(db, viewerId, item.promotedDecision.id))) item.promotedDecision = null;
    }
  }
  const system = items.filter((item) => item.kind === "SYSTEM" && item.metadata && "action" in item.metadata);
  if (!system.length) return items;
  const ids = [...new Set(system.flatMap((item) => (item.metadata as SystemMetadata).userIds ?? []))];
  const people = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, username: true } }) : [];
  const names = new Map(people.map((person) => [person.id, activityActorLabel(person)]));
  for (const item of system) {
    item.body = systemLineText(item.metadata as SystemMetadata, item.author.id === viewerId ? "You" : item.author.label, (id) => (id === viewerId ? "you" : names.get(id) ?? "a former member"));
  }
  return items;
}

const isChannel = (kind: ConversationKind) => kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL";
const isManager = (conversation: Pick<AccessibleConversation, "role">) => conversation.role === "OWNER" || conversation.role === "ADMIN";

// Who is Active for @here (FR-23, FR-30): the presence mirror in Redis that
// presence.set writes (real time TDD, Push: `presence:<userId>` with
// `visible: true`, expiring after 6 minutes). Without Redis, nobody is.
export async function activeUserIds(userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  try {
    const values = await redis.mget(...userIds.map((id) => `presence:${id}`));
    const active = new Set<string>();
    values.forEach((value, index) => {
      if (!value) return;
      try {
        const state = JSON.parse(value) as { visible?: boolean; state?: string; s?: string };
        const report = state.state ?? state.s;
        if (state.visible === true && (report === undefined || report === "active")) active.add(userIds[index]!);
      } catch {
        // A plain marker counts as visible.
        if (value === "1" || value === "active") active.add(userIds[index]!);
      }
    });
    return active;
  } catch {
    return new Set();
  }
}

type ResolvedMentions = { userIds: string[]; notices: MentionNotices };

// @username, @channel and @here in a message (FR-23). Participants who are
// named are mentioned; in a public channel a member who is not in it is
// mentioned too (they can read it); in a private conversation they are not.
// @channel is everyone in it, @here those Active; both are open to anyone in
// channels up to BROADCAST_MAX participants and to managers above that.
async function resolveMentions(db: Db, conversation: AccessibleConversation, authorId: string, body: string): Promise<ResolvedMentions> {
  const names = extractMentions(body);
  const notices: MentionNotices = { notInConversation: [], cannotSee: [] };
  if (!names.length) return { userIds: [], notices };
  const everyone = names.includes("channel");
  const here = names.includes("here");
  if ((everyone || here) && isChannel(conversation.kind) && conversation.memberCount > BROADCAST_MAX && !isManager(conversation)) {
    throw new AppError("BAD_REQUEST", ERROR_COPY.channelMentionLimit);
  }
  const usernames = names.filter((name) => name !== "channel" && name !== "here");
  const [participants, named] = await Promise.all([
    participantIds(db, conversation.id),
    usernames.length
      // membership: guest-aware (a guest is mentioned only where they take part; checked below)
      ? db.workspaceMember.findMany({ where: { workspaceId: conversation.workspaceId, user: { username: { in: usernames } } }, select: { role: true, user: { select: personSelect } } })
      : Promise.resolve([]),
  ]);
  const inConversation = new Set(participants);
  const mentioned = new Set<string>();
  for (const { user, role } of named) {
    if (user.id === authorId) continue;
    // A guest outside the conversation is not named, like anyone who is not a
    // member; and a guest who writes reaches only the people in it (H7 FR-2, FR-24).
    if ((role === "GUEST" || conversation.role === "GUEST") && !inConversation.has(user.id)) continue;
    const person = { id: user.id, label: activityActorLabel(user), username: user.username, avatarKey: user.avatarKey };
    if (inConversation.has(user.id)) mentioned.add(user.id);
    else if (conversation.kind === "PUBLIC_CHANNEL") { mentioned.add(user.id); notices.notInConversation.push(person); }
    else notices.cannotSee.push(person);
  }
  const others = participants.filter((id) => id !== authorId);
  if (everyone) for (const id of others) mentioned.add(id);
  else if (here) for (const id of await activeUserIds(others)) mentioned.add(id);
  return { userIds: [...mentioned].sort(), notices };
}

async function authorLabelOf(db: Db, userId: string): Promise<string> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  if (!user) throw new AppError("UNAUTHORIZED", "Sign in again.");
  return activityActorLabel(user);
}

async function readItem(db: Db, messageId: string, viewerId: string): Promise<MessageItem> {
  const [item] = await toItems(db, [await db.message.findUniqueOrThrow({ where: { id: messageId }, select: messageSelect })], viewerId);
  return item!;
}

// A message and its conversation, checked for the caller; hidden ones answer
// NOT_FOUND like the conversation itself.
async function requireMessage(userId: string, input: MessageRefInput, mode: "read" | "post" = "read", guests = true) {
  const row = await prisma.message.findFirst({
    where: { id: input.messageId, workspaceId: input.workspaceId },
    select: { id: true, conversationId: true, authorId: true, kind: true, body: true, createdAt: true, deletedAt: true, editedAt: true, authorLabel: true },
  });
  if (!row) throw new AppError("NOT_FOUND", MESSAGE_NOT_FOUND);
  try {
    const conversation = await requireConversation(prisma, userId, row.conversationId, mode, { workspaceId: input.workspaceId, guests });
    return { message: row, conversation };
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") throw new AppError("NOT_FOUND", MESSAGE_NOT_FOUND);
    throw error;
  }
}

// A unique conflict on send: the (author, nonce) pair raced; replay() checks.
function isUniqueConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

const utcTime = (value: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(value);

// The discussion's opening text when messages move to it (FR-27): where they
// came from, then each message quoted with its author, time and a link,
// shortened evenly so everything fits the discussion's limit.
export function movedDiscussionBody(input: {
  source: string;
  workspaceId: string;
  conversationId: string;
  messages: Array<{ id: string; authorLabel: string; body: string; createdAt: Date }>;
}): string {
  const header = `Moved from ${input.source}.`;
  const heads = input.messages.map((message) => `**${message.authorLabel.replace(/([*_`[\]])/g, "\\$1")}** · ${utcTime(message.createdAt)} UTC · [Open message](/workspace/${input.workspaceId}/c/${input.conversationId}?m=${message.id})`);
  const fixed = header.length + heads.reduce((sum, head) => sum + head.length + 4, 0) + input.messages.length * 8;
  const budget = Math.max(40, Math.floor((DISCUSSION_BODY_MAX - fixed) / Math.max(1, input.messages.length)));
  const quote = (body: string) => {
    const text = body.trim() || "(files only)";
    const cut = text.length > budget ? `${text.slice(0, budget - 1).trimEnd()}…` : text;
    return cut.split("\n").map((line) => `> ${line}`).join("\n");
  };
  const body = [header, ...input.messages.map((message, index) => `${heads[index]}\n${quote(message.body)}`)].join("\n\n");
  return body.length > DISCUSSION_BODY_MAX ? `${body.slice(0, DISCUSSION_BODY_MAX - 1)}…` : body;
}

export const messageService = {
  // The newest page first, then older pages by cursor (FR-17). Items come
  // oldest to newest within the page; nextCursor points further back.
  async list(userId: string, input: ListMessagesInput): Promise<MessagePage> {
    const conversation = await requireConversation(prisma, userId, input.conversationId, "read", { workspaceId: input.workspaceId, guests: true });
    const take = input.take ?? MESSAGE_PAGE;
    const cursor = input.cursor ? decodeMessageCursor(input.cursor) : null;
    if (input.cursor && !cursor) throw new AppError("BAD_REQUEST", "That page link is not valid.");
    const rows = await prisma.message.findMany({
      where: {
        conversationId: conversation.id,
        ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: take + 1,
      select: messageSelect,
    });
    const page = rows.slice(0, take);
    const oldest = page.at(-1);
    return {
      items: await toItems(prisma, page.reverse(), userId),
      nextCursor: rows.length > take && oldest ? encodeMessageCursor({ createdAt: oldest.createdAt, id: oldest.id }) : null,
    };
  },

  // Messages after the newest one the view has (on message.created), oldest
  // first, up to MESSAGE_SINCE_MAX, plus a short look back so a message that
  // committed late with an earlier time still arrives. The view merges by id.
  async since(userId: string, input: MessagesSinceInput): Promise<MessageItem[]> {
    const conversation = await requireConversation(prisma, userId, input.conversationId, "read", { workspaceId: input.workspaceId, guests: true });
    const anchor = await prisma.message.findFirst({ where: { id: input.afterId, conversationId: conversation.id }, select: { id: true, createdAt: true } });
    if (!anchor) throw new AppError("NOT_FOUND", MESSAGE_NOT_FOUND);
    const [newer, recent] = await Promise.all([
      prisma.message.findMany({
        where: { conversationId: conversation.id, OR: [{ createdAt: { gt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { gt: anchor.id } }] },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: MESSAGE_SINCE_MAX,
        select: messageSelect,
      }),
      prisma.message.findMany({
        where: { conversationId: conversation.id, createdAt: { gte: new Date(anchor.createdAt.getTime() - SINCE_LOOKBACK_MS), lte: anchor.createdAt }, id: { not: anchor.id } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: MESSAGE_SINCE_MAX,
        select: messageSelect,
      }),
    ]);
    return toItems(prisma, [...recent, ...newer], userId);
  },

  async get(userId: string, input: MessageRefInput): Promise<MessageItem> {
    const { message } = await requireMessage(userId, input);
    return readItem(prisma, message.id, userId);
  },

  // Checks requireConversation(..., "post"), stores the message once per
  // client nonce, updates the read point and lastMessageAt, then emits
  // message.created through emitConversation and enqueues its notifications
  // (FR-16, FR-21 to FR-23, NFR-12). With options.tx it writes in the
  // caller's transaction; inside a request its notice goes out afterwards.
  async send(userId: string, input: SendMessageInput, options: SendOptions = {}): Promise<SentMessage> {
    const db: Db = options.tx ?? prismaTx;
    const empty: MentionNotices = { notInConversation: [], cannotSee: [] };
    // A retry of a send that already landed returns it (NFR-12).
    const replay = async () => {
      const existing = await db.message.findUnique({ where: { authorId_clientNonce: { authorId: userId, clientNonce: input.clientNonce } }, select: { id: true, conversationId: true } });
      if (!existing) return null;
      if (existing.conversationId !== input.conversationId) throw new AppError("CONFLICT", "This send was already used for another conversation.");
      return { ...(await readItem(db, existing.id, userId)), mentionNotices: empty };
    };
    const earlier = await replay();
    if (earlier) return earlier;

    const conversation = await requireConversation(db, userId, input.conversationId, "post", { workspaceId: input.workspaceId, guests: true });
    if (input.replyToId) {
      const original = await db.message.findFirst({ where: { id: input.replyToId, conversationId: conversation.id }, select: { id: true } });
      if (!original) throw new AppError("BAD_REQUEST", "You can only reply to a message in this conversation.");
    }
    const body = input.body.trim() ? input.body : "";
    const mentions = await resolveMentions(db, conversation, userId, body);
    const attachmentIds = await attachmentService.verifyUploads(userId, input.workspaceId, input.attachmentIds ?? []);
    const authorLabel = await authorLabelOf(db, userId);

    const write = async (tx: Tx) => {
      const created = await tx.message.create({
        data: {
          workspaceId: conversation.workspaceId,
          conversationId: conversation.id,
          authorId: userId,
          authorLabel,
          kind: options.kind ?? input.kind ?? "USER",
          body,
          metadata: options.metadata ?? undefined,
          replyToId: input.replyToId ?? null,
          clientNonce: input.clientNonce,
          scheduledMessageId: options.scheduledMessageId ?? null,
        },
        select: { id: true, createdAt: true },
      });
      if (attachmentIds.length) await attachmentService.attach(tx, { userId, workspaceId: conversation.workspaceId, attachmentIds, target: { messageId: created.id } });
      if (mentions.userIds.length) {
        await tx.messageMention.createMany({ data: mentions.userIds.map((mentioned) => ({ messageId: created.id, conversationId: conversation.id, userId: mentioned, createdAt: created.createdAt })), skipDuplicates: true });
      }
      await tx.conversation.update({ where: { id: conversation.id }, data: { lastMessageAt: created.createdAt } });
      // The sender has read their own message; a closed conversation reopens for everyone (FR-14).
      await tx.conversationMember.updateMany({ where: { conversationId: conversation.id, userId, lastReadAt: { lt: created.createdAt } }, data: { lastReadAt: created.createdAt } });
      await tx.conversationMember.updateMany({ where: { conversationId: conversation.id, hiddenAt: { not: null } }, data: { hiddenAt: null } });
      return created;
    };

    let created: { id: string; createdAt: Date };
    try {
      created = options.tx ? await write(options.tx) : await prisma.$transaction(write);
    } catch (error) {
      // Two retries raced: the other one stored it.
      if (!options.tx && isUniqueConflict(error)) {
        const raced = await replay();
        if (raced) return raced;
      }
      throw error;
    }

    await emitConversation(conversation, { k: "message.created", c: created.id, by: userId }, db);
    await notificationService.enqueueMessageCreated({ actorUserId: userId, workspaceId: conversation.workspaceId, conversationId: conversation.id, messageId: created.id });
    return { ...(await readItem(db, created.id, userId)), mentionNotices: mentions.notices };
  },

  // Your own message only (FR-18): the old text is kept as a revision, the
  // message shows "(edited)", and only people newly mentioned are notified.
  async edit(userId: string, input: EditMessageInput): Promise<MessageItem> {
    const { message, conversation } = await requireMessage(userId, input, "post");
    if (message.authorId !== userId || (message.kind !== "USER" && message.kind !== "ME")) throw new AppError("FORBIDDEN", "You can edit only your own messages.");
    if (message.deletedAt) throw new AppError("CONFLICT", "This message was deleted.");
    if (message.body === input.body) return readItem(prisma, message.id, userId);
    const mentions = await resolveMentions(prisma, conversation, userId, input.body);
    const existing = new Set((await prisma.messageMention.findMany({ where: { messageId: message.id }, select: { userId: true } })).map((row) => row.userId));
    const added = mentions.userIds.filter((id) => !existing.has(id));
    const editedAt = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.messageRevision.create({ data: { messageId: message.id, body: message.body, editorId: userId } });
      await tx.message.update({ where: { id: message.id }, data: { body: input.body, editCount: { increment: 1 }, editedAt } });
      // Mentions follow the text, keeping the message's time for the counts.
      await tx.messageMention.deleteMany({ where: { messageId: message.id, userId: { notIn: mentions.userIds } } });
      if (added.length) await tx.messageMention.createMany({ data: added.map((mentioned) => ({ messageId: message.id, conversationId: conversation.id, userId: mentioned, createdAt: message.createdAt })), skipDuplicates: true });
    });
    await emitConversation(conversation, { k: "message.updated", c: message.id, by: userId });
    // Teams the edit newly mentions (H7 FR-10).
    const before = new Set(extractTeamHandles(message.body));
    const teams = await activeTeamHandles(prismaTx, conversation.workspaceId, extractTeamHandles(input.body).filter((handle) => !before.has(handle)));
    if (added.length || teams.length) {
      await notificationService.enqueueMessageCreated({ actorUserId: userId, workspaceId: conversation.workspaceId, conversationId: conversation.id, messageId: message.id, editedAt: editedAt.toISOString(), mentionUserIds: added, mentionTeamHandles: teams });
    }
    return readItem(prisma, message.id, userId);
  },

  // Your own message, or any message in a channel for a manager (FR-19): the
  // text, files, edit history, mentions and reactions go; it reads "This
  // message was deleted." A promoted decision keeps its quote.
  async delete(userId: string, input: MessageRefInput): Promise<{ deleted: true }> {
    const { message, conversation } = await requireMessage(userId, input);
    const own = message.authorId === userId && message.kind !== "SYSTEM";
    if (!own && !(isManager(conversation) && isChannel(conversation.kind))) throw new AppError("FORBIDDEN", "You can delete only your own messages.");
    if (message.deletedAt) return { deleted: true };
    await prisma.$transaction(async (tx) => {
      await tx.message.update({ where: { id: message.id }, data: { body: "", deletedAt: new Date(), deletedById: userId } });
      await tx.messageRevision.deleteMany({ where: { messageId: message.id } });
      // Storage objects are queued for deletion by the DeletedFile trigger.
      await tx.attachment.deleteMany({ where: { messageId: message.id } });
      await tx.messageMention.deleteMany({ where: { messageId: message.id } });
      await tx.reaction.deleteMany({ where: { messageId: message.id } });
    });
    await emitConversation(conversation, { k: "message.updated", c: message.id, by: userId });
    return { deleted: true };
  },

  // Every version, newest first (FR-18): the current text, then each earlier
  // one with who wrote it and when. Nothing once the message is deleted.
  async history(userId: string, input: MessageRefInput): Promise<MessageRevisionItem[]> {
    const { message } = await requireMessage(userId, input);
    if (message.deletedAt) return [];
    const revisions = await prisma.messageRevision.findMany({
      where: { messageId: message.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, body: true, editorId: true, createdAt: true },
    });
    const editorIds = [...new Set(revisions.map((row) => row.editorId).filter((id): id is string => Boolean(id)))];
    const editors = editorIds.length ? await prisma.user.findMany({ where: { id: { in: editorIds } }, select: { id: true, name: true, username: true } }) : [];
    const nameOf = new Map(editors.map((editor) => [editor.id, activityActorLabel(editor)]));
    const editorLabel = (editorId: string | null) => (editorId ? nameOf.get(editorId) ?? "Former member" : "Former member");
    const current = await readItem(prisma, message.id, userId);
    // Version 1 is the original by the author; version n + 1 was written by
    // the editor of revision n, at that revision's time.
    const versions: MessageRevisionItem[] = revisions.map((revision, index) => {
      const writer = index === 0 ? null : revisions[index - 1]!;
      return { id: revision.id, body: revision.body, editorLabel: writer ? editorLabel(writer.editorId) : current.author.label, createdAt: writer ? writer.createdAt : message.createdAt };
    });
    const last = revisions.at(-1);
    versions.push({ id: message.id, body: current.body, editorLabel: last ? editorLabel(last.editorId) : current.author.label, createdAt: last ? last.createdAt : message.createdAt });
    return versions.reverse();
  },

  // Adds or removes one of the eight reactions (FR-20); participants of an
  // open conversation only.
  async react(userId: string, input: ReactToMessageInput): Promise<{ messageId: string; reactions: MessageReaction[] }> {
    const { message, conversation } = await requireMessage(userId, input, "post");
    if (message.deletedAt || message.kind === "SYSTEM") throw new AppError("BAD_REQUEST", "You can't react to this message.");
    const removed = await prisma.reaction.deleteMany({ where: { messageId: message.id, userId, emoji: input.emoji } });
    if (!removed.count) {
      try {
        await prisma.reaction.create({ data: { workspaceId: conversation.workspaceId, messageId: message.id, userId, emoji: input.emoji } });
      } catch (error) {
        // A double click: one reaction stays.
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
      }
    }
    await emitConversation(conversation, { k: "message.updated", c: message.id, by: userId });
    const rows = await prisma.reaction.findMany({ where: { messageId: message.id }, select: { emoji: true, userId: true, user: { select: { name: true, username: true } } }, orderBy: { createdAt: "asc" } });
    return { messageId: message.id, reactions: summarizeReactions(rows, userId, await guestIdsAmong(prisma, conversation.workspaceId, rows.map((row) => row.userId))) };
  },

  // Move to a discussion (FR-27): a participant (or a manager who can read
  // it) starts a discussion quoting the message and up to 20 following ones
  // from the same conversation; a system line links to it.
  async moveToDiscussion(userId: string, input: MoveToDiscussionInput, context: { requestId: string }): Promise<{ discussionId: string }> {
    // Discussions belong to the workspace's members, so a guest can't start one (H7 FR-20).
    const { message, conversation } = await requireMessage(userId, input, "read", false);
    if (!conversation.participant && !isManager(conversation)) throw new AppError("FORBIDDEN", "Join the channel first.");
    if (conversation.archivedAt) throw new AppError("FORBIDDEN", ERROR_COPY.archived);
    if (message.deletedAt || message.kind === "SYSTEM") throw new AppError("BAD_REQUEST", "This message can't be moved.");
    const following = input.followingIds.length ? await prisma.message.findMany({
      where: { id: { in: input.followingIds }, conversationId: conversation.id, deletedAt: null, kind: { not: "SYSTEM" }, createdAt: { gte: message.createdAt } },
      select: { id: true },
    }) : [];
    if (following.length !== input.followingIds.length || input.followingIds.includes(message.id)) throw new AppError("BAD_REQUEST", "Choose messages that follow this one in the same conversation.");
    const chosen = await prisma.message.findMany({
      where: { id: { in: [message.id, ...input.followingIds] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, body: true, createdAt: true, authorLabel: true, author: { select: { name: true, username: true } } },
    });
    const body = movedDiscussionBody({
      source: conversationSourceTitle(conversation.kind, conversation.name),
      workspaceId: conversation.workspaceId,
      conversationId: conversation.id,
      messages: chosen.map((row) => ({ id: row.id, body: row.body, createdAt: row.createdAt, authorLabel: row.author ? activityActorLabel(row.author) : row.authorLabel })),
    });
    const discussion = await discussionService.create(userId, { workspaceId: conversation.workspaceId, title: input.title, body }, context);
    const actor = { userId, label: await authorLabelOf(prisma, userId) };
    await prisma.$transaction((tx) => messageService.postSystem(tx, conversation, actor, { action: "discussion_started", discussionId: discussion.id, title: input.title }));
    return { discussionId: discussion.id };
  },

  // A system line ("Ada joined.") in the caller's transaction, rendered from
  // its metadata so names stay current (FRD, States and copy). Its
  // message.created notice goes out after the request, with the line. A
  // rule's line (H5 automation_post) has no user: no author and no `by`.
  async postSystem(tx: Tx, conversation: SystemLineConversation, actor: { userId: string | null; label: string }, metadata: SystemMetadata): Promise<{ id: string }> {
    const created = await tx.message.create({
      data: { workspaceId: conversation.workspaceId, conversationId: conversation.id, authorId: actor.userId, authorLabel: actor.label, kind: "SYSTEM", body: "", metadata },
      select: { id: true, createdAt: true },
    });
    await tx.conversation.update({ where: { id: conversation.id }, data: { lastMessageAt: created.createdAt } });
    await emitConversation(conversation, { k: "message.created", c: created.id, ...(actor.userId ? { by: actor.userId } : {}) }, tx);
    return { id: created.id };
  },
};
