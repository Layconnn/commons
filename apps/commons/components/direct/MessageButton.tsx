"use client";

// "Message" beside a member (FR-15): opens or starts the conversation with them.
// Cross-row stub (real time TDD, Client): row 4 replaces the body. Until then it renders nothing.
export type MessageButtonProps = {
  workspaceId: string;
  userId: string;
  // The member's name, for the accessible name ("Message Ada Lovelace").
  label: string;
};

export function MessageButton(props: MessageButtonProps) {
  void props;
  return null;
}
