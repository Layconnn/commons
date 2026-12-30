"use client";

import type { ConversationDetail } from "@repo/validators/conversation";

// The conversation's message log (real time FRD, F5, FR-17, FR-24): day
// dividers, author grouping, the "New messages" line, the jump pill and older
// pages, appending through message.since on message.created.
// Cross-row stub (real time TDD, Client): row 3 replaces the body. Until then it renders nothing.
export type ConversationViewProps = {
  workspaceId: string;
  conversation: ConversationDetail;
  // A message to scroll to and highlight (?m= from a notification or a link).
  focusMessageId?: string | null;
};

export function ConversationView(props: ConversationViewProps) {
  void props;
  return null;
}
