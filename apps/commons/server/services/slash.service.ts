import type { SlashDecideInput, SlashDecideResult } from "@repo/validators/slash";

import { prisma } from "../db/prisma";
import { emitConversation } from "../realtime/audience";
import { decisionService } from "./decision.service";
import { messageService } from "./message.service";

// Slash commands (real time TDD, APIs; FRD FR-48 to FR-55). Every other
// command runs in the browser through the router that owns its action; only
// /decide has its own procedure, because it writes in two places.

// One key per run: a retry of the same /decide (same client nonce) replays the
// card and the proposal instead of duplicating either (NFR-12).
const decideKey = (clientNonce: string) => `slash-decide:${clientNonce}`;

export const slashService = {
  // /decide <question> (FR-49). In a discussion: a General proposal from that
  // discussion, owned by the sender, and nothing is posted. In a channel or
  // conversation: a decision card message (kind DECISION) is posted as the
  // sender, the proposal is created with the card as its source message
  // (so the record links back and the activity event names no private
  // conversation), and the card then carries the decision's id.
  async decide(userId: string, input: SlashDecideInput): Promise<SlashDecideResult> {
    const idempotencyKey = decideKey(input.clientNonce);
    if (input.discussionId) {
      const decision = await decisionService.create(userId, {
        workspaceId: input.workspaceId,
        sourceDiscussionId: input.discussionId,
        question: input.question,
        idempotencyKey,
      });
      return { decisionId: decision.id, messageId: null };
    }

    // Posting checks the sender can post here (requireConversation "post").
    const card = await messageService.send(userId, {
      workspaceId: input.workspaceId,
      conversationId: input.conversationId!,
      body: input.question,
      kind: "USER",
      clientNonce: input.clientNonce,
    }, { kind: "DECISION" });
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: card.conversationId }, select: { id: true, workspaceId: true, kind: true } });

    let decisionId: string;
    try {
      const decision = await decisionService.create(userId, {
        workspaceId: input.workspaceId,
        sourceMessageId: card.id,
        question: input.question,
        idempotencyKey,
      });
      decisionId = decision.id;
    } catch (error) {
      await withdrawCard(card.id);
      throw error;
    }

    // The card links to its decision; its readers refetch it.
    const linked = await prisma.message.updateMany({
      where: { id: card.id, kind: "DECISION", deletedAt: null },
      data: { metadata: { decisionId } },
    });
    if (linked.count) await emitConversation(conversation, { k: "message.updated", c: card.id, by: userId });
    return { decisionId, messageId: card.id };
  },
};

// The proposal failed after the card was posted: the card goes, so a
// conversation never shows a decision card without its decision. Nothing
// announced it (a failed request publishes no live notices) and its
// notifications skip a missing message, so removing it leaves no trace, and
// a retry of the same /decide posts a fresh card. A card that already has a
// decision (an earlier run of the same nonce) is left alone.
async function withdrawCard(messageId: string) {
  const linked = await prisma.decision.count({ where: { sourceMessageId: messageId } });
  if (linked) return;
  await prisma.message.deleteMany({ where: { id: messageId, kind: "DECISION" } });
}
