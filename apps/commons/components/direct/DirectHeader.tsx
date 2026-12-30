"use client";

import type { ConversationDetail } from "@repo/validators/conversation";

// A direct or group message's header (F4): the people, with presence.
// Cross-row stub (real time TDD, Client): row 4 replaces the body. Until then it renders nothing.
export type DirectHeaderProps = {
  workspaceId: string;
  conversation: ConversationDetail;
};

export function DirectHeader(props: DirectHeaderProps) {
  void props;
  return null;
}
