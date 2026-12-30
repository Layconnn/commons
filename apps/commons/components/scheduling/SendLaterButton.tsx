"use client";

// "Send later" next to Send (F11, FR-41).
// Cross-row stub (real time TDD, Client): row 7 replaces the body. Until then it renders nothing.
export type SendLaterTarget = { conversationId: string } | { discussionId: string; parentCommentId: string | null };

export type SendLaterButtonProps = {
  workspaceId: string;
  target: SendLaterTarget;
  body: string;
  disabled?: boolean;
  // Clears the composer after scheduling.
  onScheduled: () => void;
};

export function SendLaterButton(props: SendLaterButtonProps) {
  void props;
  return null;
}
