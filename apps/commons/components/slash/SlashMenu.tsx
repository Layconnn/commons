"use client";

import type { SlashPlace } from "@repo/validators/slash";

// The slash command menu (F13, FR-48): a listbox of the commands available
// here, filtered as the member types, keyboard operable.
// Cross-row stub (real time TDD, Client): row 8 replaces the body. Until then it renders nothing.
export type SlashMenuProps = {
  workspaceId: string;
  place: SlashPlace;
  conversationId?: string;
  discussionId?: string;
  parentCommentId?: string | null;
  // The composer's text; the menu shows while it starts with "/".
  text: string;
  // Completes a command in the composer.
  onReplace: (text: string) => void;
  // After a command ran: the composer clears.
  onRan: () => void;
};

export function SlashMenu(props: SlashMenuProps) {
  void props;
  return null;
}
