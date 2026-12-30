import type { NeedProvider } from "./home.service";

// "Needs you" items for messages (real time TDD; FRD FR-24, FR-65): unread
// direct messages and mentions in conversations, as DIRECT_MESSAGE and
// MESSAGE_MENTION items with conversationId and messageId set.
//
// Cross-row stub (row 1): row 3 replaces the body. Until then it adds nothing.
export const messageNeeds: NeedProvider = async (context) => {
  void context;
  return [];
};
