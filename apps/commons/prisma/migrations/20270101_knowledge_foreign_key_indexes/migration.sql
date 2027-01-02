-- Indexes for foreign keys that are cleared or cascaded from the referenced side.
-- Without them, deleting a comment, conversation, message or page scans the
-- whole Notification table (and Message, for replies) once per deleted row.
-- Additive only.

-- CreateIndex
CREATE INDEX "Notification_commentId_idx" ON "Notification"("commentId");

-- CreateIndex
CREATE INDEX "Notification_conversationId_idx" ON "Notification"("conversationId");

-- CreateIndex
CREATE INDEX "Notification_messageId_idx" ON "Notification"("messageId");

-- CreateIndex
CREATE INDEX "Notification_pageId_idx" ON "Notification"("pageId");

-- CreateIndex
CREATE INDEX "Message_replyToId_idx" ON "Message"("replyToId");
