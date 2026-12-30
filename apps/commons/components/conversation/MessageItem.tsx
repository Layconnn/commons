"use client";

import type { ConversationKind } from "@repo/validators/conversation";
import type { MessageItem as MessageData } from "@repo/validators/message";
import { PollCard } from "@/components/poll/PollCard";

// One message (F5, FR-18 to FR-22): author, time, Markdown body, "(edited)",
// quote, files, reactions and its menu.
// Cross-row stub (real time TDD, Client): row 3 replaces the body. Until then it renders nothing.
export type MessageItemProps = {
  workspaceId: string;
  conversationKind: ConversationKind;
  message: MessageData;
  // Shares the header of the message above (same author within 5 minutes).
  grouped: boolean;
  viewerId: string;
  canManage: boolean;
};

export function MessageItem(props: MessageItemProps) {
  void props;
  return (
    <>
      {/* H3 slots (message body): real-time rows replace their own placeholder with one line. */}
      {props.message.pollId ? <PollCard workspaceId={props.workspaceId} pollId={props.message.pollId} privateSource={props.conversationKind !== "PUBLIC_CHANNEL"} /> : null}
      {/* /H3 slots */}
      {/* H3 slots (message menu): real-time rows replace their own placeholder with one line. */}
      {/* H3 row 7: <RemindMeItem workspaceId={workspaceId} target={{ messageId: message.id }} variant="menu" /> */}
      {/* /H3 slots */}
    </>
  );
}
