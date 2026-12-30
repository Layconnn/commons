"use client";

// "Ada is typing…" under the messages (F9, FR-33). Never announced.
// Cross-row stub (real time TDD, Client): row 5 replaces the body. Until then it renders nothing.
export type TypingIndicatorProps = {
  workspaceId: string;
  conversationId: string;
  viewerId: string;
};

export function TypingIndicator(props: TypingIndicatorProps) {
  void props;
  return null;
}
