"use client";

// The composer's Poll button (F10, FR-35): opens the poll dialog for a
// conversation, or for a discussion reply.
// Cross-row stub (real time TDD, Client): row 6 replaces the body. Until then it renders nothing.
export type PollButtonProps = {
  workspaceId: string;
  conversationId?: string;
  discussionId?: string;
  parentCommentId?: string | null;
  disabled?: boolean;
  // Prefill from /poll (FR-50).
  initial?: { question: string; options: string[] };
};

export function PollButton(props: PollButtonProps) {
  void props;
  return null;
}
