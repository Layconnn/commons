"use client";

// A presence dot on an avatar (FR-34): shape as well as colour, and an
// accessible name such as "Ada, Active".
// Cross-row stub (real time TDD, Client): row 5 replaces the body. Until then it renders nothing.
export type PresenceDotProps = {
  workspaceId: string;
  userId: string;
  label: string;
  className?: string;
};

export function PresenceDot(props: PresenceDotProps) {
  void props;
  return null;
}
