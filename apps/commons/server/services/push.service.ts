import type { NotificationType } from "../../app/generated/prisma/client";

// Web push (real time TDD, Background work; FRD FR-58 to FR-63).
//
// Cross-row stub (row 1): row 9 replaces the bodies. deliverForNotifications
// does nothing until then, so the notification processor can call it.
export type PushableNotification = {
  id: string;
  recipientUserId: string;
  workspaceId: string;
  type: NotificationType;
  message: string;
  conversationId: string | null;
  discussionId: string | null;
};

export const pushService = {
  // Sends newly written notifications of push kinds to the recipients'
  // devices, unless they are visible, in do not disturb or in quiet hours.
  // Never throws: in-app delivery is never blocked (FR-63).
  async deliverForNotifications(rows: PushableNotification[]): Promise<void> {
    void rows;
  },
};
