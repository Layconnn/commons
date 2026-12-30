-- Real time (H3 TDD, Data model). Additive only: new enums, enum values,
-- nullable columns (and three with defaults), new tables and indexes, and two
-- relaxed CHECKs (reactions and attachments gain a message target). Existing
-- rows read unchanged; every workspace gets #general with all its current
-- members, nobody starting with unread messages (FR-8, NFR-1).
--
-- Enum values added to existing types here are not used by any statement in
-- this migration (PostgreSQL refuses a new value in the transaction that adds
-- it). The new enum types are created, not altered, so the backfill may use them.

-- CreateEnum
CREATE TYPE "ConversationKind" AS ENUM ('PUBLIC_CHANNEL', 'PRIVATE_CHANNEL', 'DIRECT', 'GROUP');

-- CreateEnum
CREATE TYPE "ConversationNotifyLevel" AS ENUM ('ALL', 'MENTIONS', 'NOTHING');

-- CreateEnum
CREATE TYPE "MessageKind" AS ENUM ('USER', 'ME', 'SYSTEM', 'POLL', 'DECISION');

-- CreateEnum
CREATE TYPE "ChannelCreation" AS ENUM ('MEMBERS', 'MANAGERS');

-- CreateEnum
CREATE TYPE "ScheduledStatus" AS ENUM ('PENDING', 'SENT', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "ReminderStatus" AS ENUM ('PENDING', 'FIRED', 'DONE', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityKind" ADD VALUE 'CHANNEL_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'CHANNEL_UPDATED';
ALTER TYPE "ActivityKind" ADD VALUE 'CHANNEL_ARCHIVED';
ALTER TYPE "ActivityKind" ADD VALUE 'CHANNEL_UNARCHIVED';
ALTER TYPE "ActivityKind" ADD VALUE 'POLL_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'POLL_CLOSED';
ALTER TYPE "ActivityKind" ADD VALUE 'POLL_CONVERTED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_PROMOTED_FROM_MESSAGE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivitySubjectType" ADD VALUE 'CHANNEL';
ALTER TYPE "ActivitySubjectType" ADD VALUE 'POLL';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'DIRECT_MESSAGE';
ALTER TYPE "NotificationType" ADD VALUE 'CHANNEL_MESSAGE';
ALTER TYPE "NotificationType" ADD VALUE 'CHANNEL_ADDED';
ALTER TYPE "NotificationType" ADD VALUE 'REMINDER_DUE';
ALTER TYPE "NotificationType" ADD VALUE 'SCHEDULED_SEND_FAILED';
ALTER TYPE "NotificationType" ADD VALUE 'POLL_CLOSED';

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "messageId" TEXT;

-- AlterTable
ALTER TABLE "Decision" ADD COLUMN     "sourceConversationId" TEXT,
ADD COLUMN     "sourceMessageId" TEXT,
ADD COLUMN     "sourcePollId" TEXT;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "conversationId" TEXT,
ADD COLUMN     "messageId" TEXT;

-- AlterTable
ALTER TABLE "Reaction" ADD COLUMN     "messageId" TEXT;

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "dndUntil" TIMESTAMP(3),
ADD COLUMN     "pushPreviews" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "quietEnd" INTEGER,
ADD COLUMN     "quietStart" INTEGER,
ADD COLUMN     "setAway" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "statusEmoji" TEXT,
ADD COLUMN     "statusExpiresAt" TIMESTAMP(3),
ADD COLUMN     "statusText" TEXT;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "channelCreation" "ChannelCreation" NOT NULL DEFAULT 'MEMBERS';

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "ConversationKind" NOT NULL,
    "name" TEXT,
    "topic" TEXT,
    "description" TEXT,
    "isGeneral" BOOLEAN NOT NULL DEFAULT false,
    "dmKey" TEXT,
    "memberCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "lastMessageAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationMember" (
    "conversationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifyLevel" "ConversationNotifyLevel",
    "hiddenAt" TIMESTAMP(3),

    CONSTRAINT "ConversationMember_pkey" PRIMARY KEY ("conversationId","userId")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "authorId" TEXT,
    "authorLabel" TEXT NOT NULL,
    "kind" "MessageKind" NOT NULL DEFAULT 'USER',
    "body" TEXT NOT NULL,
    "metadata" JSONB,
    "replyToId" TEXT,
    "clientNonce" TEXT,
    "scheduledMessageId" TEXT,
    "editCount" INTEGER NOT NULL DEFAULT 0,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT clock_timestamp(),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    -- Full-text search (H3 FR-28): the same 'simple' configuration as the other vectors.
    "searchVector" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce("body", ''))) STORED,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageRevision" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "editorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageMention" (
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageMention_pkey" PRIMARY KEY ("messageId","userId")
);

-- CreateTable
CREATE TABLE "Poll" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT,
    "messageId" TEXT,
    "discussionId" TEXT,
    "commentId" TEXT,
    "question" TEXT NOT NULL,
    "multiple" BOOLEAN NOT NULL DEFAULT false,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "closesAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "closedByLabel" TEXT,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "armedFor" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Poll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollOption" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,

    CONSTRAINT "PollOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollVote" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PollVote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduledMessage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "conversationId" TEXT,
    "discussionId" TEXT,
    "parentCommentId" TEXT,
    "body" TEXT NOT NULL,
    "sendAt" TIMESTAMP(3) NOT NULL,
    "timeZone" TEXT NOT NULL,
    "status" "ScheduledStatus" NOT NULL DEFAULT 'PENDING',
    "failureReason" TEXT,
    "sentMessageId" TEXT,
    "sentCommentId" TEXT,
    "armedFor" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduledMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reminder" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "note" TEXT,
    "remindAt" TIMESTAMP(3) NOT NULL,
    "status" "ReminderStatus" NOT NULL DEFAULT 'PENDING',
    "messageId" TEXT,
    "commentId" TEXT,
    "discussionId" TEXT,
    "decisionId" TEXT,
    "firedAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),
    "snoozeCount" INTEGER NOT NULL DEFAULT 0,
    "armedFor" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Reminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "deviceLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSuccessAt" TIMESTAMP(3),

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Conversation_workspaceId_kind_archivedAt_idx" ON "Conversation"("workspaceId", "kind", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_workspaceId_id_key" ON "Conversation"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_workspaceId_name_key" ON "Conversation"("workspaceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_workspaceId_dmKey_key" ON "Conversation"("workspaceId", "dmKey");

-- CreateIndex
CREATE INDEX "ConversationMember_userId_workspaceId_idx" ON "ConversationMember"("userId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "Message_scheduledMessageId_key" ON "Message"("scheduledMessageId");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_id_idx" ON "Message"("conversationId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Message_searchVector_idx" ON "Message" USING GIN ("searchVector");

-- CreateIndex
CREATE UNIQUE INDEX "Message_workspaceId_id_key" ON "Message"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Message_authorId_clientNonce_key" ON "Message"("authorId", "clientNonce");

-- CreateIndex
CREATE INDEX "MessageRevision_messageId_createdAt_idx" ON "MessageRevision"("messageId", "createdAt");

-- CreateIndex
CREATE INDEX "MessageMention_userId_conversationId_createdAt_idx" ON "MessageMention"("userId", "conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Poll_messageId_key" ON "Poll"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "Poll_commentId_key" ON "Poll"("commentId");

-- CreateIndex
CREATE INDEX "Poll_workspaceId_idx" ON "Poll"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PollOption_pollId_position_key" ON "PollOption"("pollId", "position");

-- CreateIndex
CREATE INDEX "PollVote_pollId_userId_idx" ON "PollVote"("pollId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PollVote_optionId_userId_key" ON "PollVote"("optionId", "userId");

-- CreateIndex
CREATE INDEX "ScheduledMessage_status_sendAt_idx" ON "ScheduledMessage"("status", "sendAt");

-- CreateIndex
CREATE INDEX "ScheduledMessage_authorId_status_sendAt_idx" ON "ScheduledMessage"("authorId", "status", "sendAt");

-- CreateIndex
CREATE INDEX "Reminder_status_remindAt_idx" ON "Reminder"("status", "remindAt");

-- CreateIndex
CREATE INDEX "Reminder_userId_status_remindAt_idx" ON "Reminder"("userId", "status", "remindAt");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

-- CreateIndex
CREATE INDEX "Attachment_messageId_position_idx" ON "Attachment"("messageId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "Decision_sourcePollId_key" ON "Decision"("sourcePollId");

-- CreateIndex
CREATE INDEX "Decision_sourceMessageId_idx" ON "Decision"("sourceMessageId");

-- CreateIndex
CREATE INDEX "Notification_recipientUserId_conversationId_readAt_idx" ON "Notification"("recipientUserId", "conversationId", "readAt");

-- CreateIndex
CREATE UNIQUE INDEX "Reaction_messageId_userId_emoji_key" ON "Reaction"("messageId", "userId", "emoji");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_sourceMessageId_fkey" FOREIGN KEY ("sourceMessageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_sourcePollId_fkey" FOREIGN KEY ("sourcePollId") REFERENCES "Poll"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reaction" ADD CONSTRAINT "Reaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_workspaceId_conversationId_fkey" FOREIGN KEY ("workspaceId", "conversationId") REFERENCES "Conversation"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_workspaceId_conversationId_fkey" FOREIGN KEY ("workspaceId", "conversationId") REFERENCES "Conversation"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageRevision" ADD CONSTRAINT "MessageRevision_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageMention" ADD CONSTRAINT "MessageMention_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Poll" ADD CONSTRAINT "Poll_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Poll" ADD CONSTRAINT "Poll_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Poll" ADD CONSTRAINT "Poll_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollOption" ADD CONSTRAINT "PollOption_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "Poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollVote" ADD CONSTRAINT "PollVote_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "Poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollVote" ADD CONSTRAINT "PollVote_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "PollOption"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledMessage" ADD CONSTRAINT "ScheduledMessage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledMessage" ADD CONSTRAINT "ScheduledMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledMessage" ADD CONSTRAINT "ScheduledMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written: what Prisma cannot express.
-- ---------------------------------------------------------------------------

-- Conversations (FR-2, FR-8, FR-11, FR-12): channels have a lower-case name
-- and no dmKey; direct and group messages a dmKey and no name. Only a public
-- channel can be #general, and a workspace has exactly one.
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_shape_check" CHECK (
  ("kind" IN ('PUBLIC_CHANNEL', 'PRIVATE_CHANNEL') AND "name" IS NOT NULL AND "name" ~ '^[a-z0-9_-]{1,80}$' AND "dmKey" IS NULL)
  OR ("kind" IN ('DIRECT', 'GROUP') AND "dmKey" IS NOT NULL AND "name" IS NULL)
);
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_general_check" CHECK (NOT "isGeneral" OR "kind" = 'PUBLIC_CHANNEL');
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_topic_check" CHECK ("topic" IS NULL OR char_length("topic") <= 250);
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_description_check" CHECK ("description" IS NULL OR char_length("description") <= 1000);
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_memberCount_check" CHECK ("memberCount" >= 0);
CREATE UNIQUE INDEX "Conversation_one_general_key" ON "Conversation"("workspaceId") WHERE "isGeneral";

-- Messages (FR-16): at most 4,000 characters; "" once deleted.
ALTER TABLE "Message" ADD CONSTRAINT "Message_body_check" CHECK (char_length("body") <= 4000);
ALTER TABLE "Message" ADD CONSTRAINT "Message_editCount_check" CHECK ("editCount" >= 0);

-- Polls (FR-35): posted as exactly one message or one discussion reply.
ALTER TABLE "Poll" ADD CONSTRAINT "Poll_target_check" CHECK (num_nonnulls("messageId", "commentId") = 1);
ALTER TABLE "Poll" ADD CONSTRAINT "Poll_question_check" CHECK (char_length(btrim("question")) BETWEEN 1 AND 300);
ALTER TABLE "PollOption" ADD CONSTRAINT "PollOption_label_check" CHECK (char_length(btrim("label")) BETWEEN 1 AND 120);
ALTER TABLE "PollOption" ADD CONSTRAINT "PollOption_position_check" CHECK ("position" BETWEEN 0 AND 9);

-- Scheduled messages (FR-41): to a conversation or a discussion, never both.
ALTER TABLE "ScheduledMessage" ADD CONSTRAINT "ScheduledMessage_target_check" CHECK (num_nonnulls("conversationId", "discussionId") = 1);
ALTER TABLE "ScheduledMessage" ADD CONSTRAINT "ScheduledMessage_body_check" CHECK (char_length(btrim("body")) >= 1);
ALTER TABLE "ScheduledMessage" ADD CONSTRAINT "ScheduledMessage_failureReason_check"
  CHECK ("failureReason" IS NULL OR "failureReason" IN ('LEFT', 'REMOVED', 'ARCHIVED', 'DELETED', 'NO_ACCESS'));

-- Reminders (FR-45): about at most one item; a free-standing one needs a note.
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_target_check" CHECK (
  num_nonnulls("messageId", "commentId", "discussionId", "decisionId") <= 1
  AND ("note" IS NOT NULL OR num_nonnulls("messageId", "commentId", "discussionId", "decisionId") = 1)
);
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_note_check" CHECK ("note" IS NULL OR char_length(btrim("note")) BETWEEN 1 AND 300);
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_snoozeCount_check" CHECK ("snoozeCount" >= 0);

-- Status and quiet hours (FR-32, FR-61): quiet hours are both set or both
-- null, in minutes after midnight.
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_quiet_hours_check" CHECK (
  ("quietStart" IS NULL AND "quietEnd" IS NULL)
  OR ("quietStart" IS NOT NULL AND "quietEnd" IS NOT NULL AND "quietStart" BETWEEN 0 AND 1439 AND "quietEnd" BETWEEN 0 AND 1439)
);
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_statusText_check" CHECK ("statusText" IS NULL OR char_length("statusText") BETWEEN 1 AND 100);

-- Relaxed: reactions and attachments gain a message target (FR-20, FR-21).
-- The emoji CHECK is unchanged.
ALTER TABLE "Reaction" DROP CONSTRAINT "Reaction_one_subject_check";
ALTER TABLE "Reaction" ADD CONSTRAINT "Reaction_one_subject_check" CHECK (num_nonnulls("discussionId", "commentId", "messageId") = 1);
ALTER TABLE "Attachment" DROP CONSTRAINT "Attachment_target_check";
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_target_check" CHECK (
  ("status" = 'PENDING' AND num_nonnulls("discussionId", "commentId", "decisionId", "messageId") = 0)
  OR ("status" = 'ATTACHED' AND num_nonnulls("discussionId", "commentId", "decisionId", "messageId") = 1)
);

-- The due runner's claims (TDD, Background work): only pending items.
CREATE INDEX "Poll_closesAt_open_idx" ON "Poll"("closesAt") WHERE "closedAt" IS NULL AND "closesAt" IS NOT NULL;
CREATE INDEX "ScheduledMessage_sendAt_pending_idx" ON "ScheduledMessage"("sendAt") WHERE "status" = 'PENDING';
CREATE INDEX "Reminder_remindAt_pending_idx" ON "Reminder"("remindAt") WHERE "status" = 'PENDING';

-- Backfill (FR-8): every workspace gets #general, and every current member
-- joins it, read up to now so nobody starts with unread messages. Written to
-- be safe to run again (real-time.integration.test.mjs runs it in a
-- rolled-back transaction).
INSERT INTO "Conversation" ("id", "workspaceId", "kind", "name", "isGeneral", "createdByLabel", "memberCount", "createdAt", "updatedAt")
SELECT 'c' || substr(md5(w."id" || ':general:' || random()::text), 1, 24), w."id", 'PUBLIC_CHANNEL', 'general', true, 'Commons', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Workspace" w
WHERE NOT EXISTS (SELECT 1 FROM "Conversation" g WHERE g."workspaceId" = w."id" AND g."isGeneral");

INSERT INTO "ConversationMember" ("conversationId", "workspaceId", "userId", "joinedAt", "lastReadAt")
SELECT c."id", m."workspaceId", m."userId", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "WorkspaceMember" m
JOIN "Conversation" c ON c."workspaceId" = m."workspaceId" AND c."isGeneral"
ON CONFLICT ("conversationId", "userId") DO NOTHING;

UPDATE "Conversation" c
SET "memberCount" = (SELECT count(*) FROM "ConversationMember" cm WHERE cm."conversationId" = c."id")
WHERE c."isGeneral";
