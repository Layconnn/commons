import type { NotificationJobData } from "../queue/notification.queue";

// Message notifications (real time TDD, Background work; FRD FR-23, FR-25,
// FR-65). The queue consumer expands a message_created event here: DIRECT_MESSAGE
// or CHANNEL_MESSAGE once per unread burst, and MENTION per mention.
//
// Cross-row stub (row 1): row 3 replaces the body. Until then a send notifies nobody.
export type MessageCreatedEvent = {
  kind: "message_created";
  requestId: string;
  actorUserId: string;
  workspaceId: string;
  conversationId: string;
  messageId: string;
  occurredAt: string;
};

export async function planMessageDeliveries(event: MessageCreatedEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
