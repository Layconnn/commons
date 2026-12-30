import type { ConversationKind } from "@repo/validators/conversation";
import type { MessageItem, SendMessageInput, SystemMetadata } from "@repo/validators/message";

import { AppError } from "../errors/app-error";
import type { Tx } from "./decision-record";

// Messages (real time TDD, APIs; FRD FR-16 to FR-27). Other rows post through
// this service: the due runner sends scheduled messages (row 7), channels post
// system lines (row 2), polls and /decide post their cards (rows 6 and 8).
//
// Cross-row stub (row 1): row 3 replaces each body. Until then both refuse
// with SERVICE_UNAVAILABLE.
function notBuiltYet(): never {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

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

export const messageService = {
  // Checks requireConversation(..., "post"), stores the message once per
  // client nonce, updates the read point and lastMessageAt, then emits
  // message.created through emitConversation and enqueues its notifications.
  async send(userId: string, input: SendMessageInput, options: SendOptions = {}): Promise<MessageItem> {
    void userId; void input; void options;
    return notBuiltYet();
  },

  // A system line ("Ada joined.") in the caller's transaction, rendered from
  // its metadata so names stay current (FRD, States and copy).
  async postSystem(tx: Tx, conversation: SystemLineConversation, actor: { userId: string; label: string }, metadata: SystemMetadata): Promise<{ id: string }> {
    void tx; void conversation; void actor; void metadata;
    return notBuiltYet();
  },
};
