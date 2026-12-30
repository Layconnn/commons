"use client";

// "Remind me" on a message, reply, discussion or decision (F12, FR-45):
// a menu item in menus, a button elsewhere.
// Cross-row stub (real time TDD, Client): row 7 replaces the body. Until then it renders nothing.
export type RemindMeTarget = { messageId: string } | { commentId: string } | { discussionId: string } | { decisionId: string };

export type RemindMeItemProps = {
  workspaceId: string;
  target: RemindMeTarget;
  variant: "menu" | "button";
};

export function RemindMeItem(props: RemindMeItemProps) {
  void props;
  return null;
}
