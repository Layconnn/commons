"use client";

// The account menu's status, do not disturb and "Set yourself as away" (F8).
// Cross-row stub (real time TDD, Client): row 5 replaces the body. Until then it renders nothing.
export type StatusMenuProps = {
  onDone?: () => void;
};

export function StatusMenu(props: StatusMenuProps) {
  void props;
  return null;
}
