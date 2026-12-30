"use client";

import type { ConversationDetail } from "@repo/validators/conversation";

// Instead of the composer (F2, FR-7): "Join channel" for public channels you
// have not joined, and the archived bar.
// Cross-row stub (real time TDD, Client): row 2 replaces the body. Until then it renders nothing.
export type ChannelJoinBarProps = {
  workspaceId: string;
  conversation: ConversationDetail;
};

export function ChannelJoinBar(props: ChannelJoinBarProps) {
  void props;
  return null;
}
