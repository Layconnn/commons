"use client";

import type { ConversationDetail } from "@repo/validators/conversation";

// A channel's header (F3): name, topic, participant count and Channel details.
// Cross-row stub (real time TDD, Client): row 2 replaces the body. Until then it renders nothing.
export type ChannelHeaderProps = {
  workspaceId: string;
  conversation: ConversationDetail;
};

export function ChannelHeader(props: ChannelHeaderProps) {
  void props;
  return null;
}
