import type { ConversationKind, Prisma } from "../../app/generated/prisma/client";

import { prisma } from "../db/prisma";
import { emitLive, type LiveNoticeInput } from "../live/publish";
import { participantIds } from "../services/conversation.access";

// Who hears about a change in a conversation (real time TDD, "Shared server
// modules"; FR-66, NFR-2). A public channel → one notice on the workspace
// channel. Private channels, direct and group messages → one notice per
// participant on their own channel, marked private (s: "p"), so the
// workspace never learns the conversation exists. Every message, typing,
// read and poll notice goes through here.

type Db = Prisma.TransactionClient | typeof prisma;

export type ConversationAudience = {
  id: string;
  workspaceId: string;
  kind: ConversationKind;
  // Known participants; read from db when omitted for a private conversation.
  participantIds?: string[];
};

// The notice without its routing fields, which this function sets.
export type ConversationNotice = Omit<LiveNoticeInput, "w" | "u" | "t" | "s">;

// Pass the transaction client when the conversation or its members were
// written in it, so new participants are found before the commit.
export async function emitConversation(conversation: ConversationAudience, notice: ConversationNotice, db: Db = prisma): Promise<void> {
  const base = { ...notice, w: conversation.workspaceId, t: conversation.id };
  if (conversation.kind === "PUBLIC_CHANNEL") {
    emitLive(base);
    return;
  }
  const recipients = conversation.participantIds ?? await participantIds(db, conversation.id);
  for (const userId of new Set(recipients)) emitLive({ ...base, u: userId, s: "p" });
}

// The same audience for people who just left a private conversation: they
// still need to hear that it changed (it leaves their sidebar).
export function emitToUsers(conversation: Pick<ConversationAudience, "id" | "workspaceId">, notice: ConversationNotice, userIds: string[]): void {
  for (const userId of new Set(userIds)) emitLive({ ...notice, w: conversation.workspaceId, t: conversation.id, u: userId, s: "p" });
}
