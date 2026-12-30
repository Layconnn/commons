"use client";

// The sidebar's Direct messages section (FR-14): conversations by latest
// message with presence, unread counts, Close and New message.
// Cross-row stub (real time TDD, Client): row 4 replaces the body. Until then it renders nothing.
export type DirectMessagesNavProps = {
  workspaceId?: string;
  collapsed?: boolean;
  onNavigate?: () => void;
};

export function DirectMessagesNav(props: DirectMessagesNavProps) {
  void props;
  return null;
}
