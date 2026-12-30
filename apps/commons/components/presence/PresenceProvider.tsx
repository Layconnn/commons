"use client";

import type { ReactNode } from "react";

// Presence for the signed-in tab (FR-30, FR-31): Ably presence on the
// workspace channels (or the local driver's states), the idle timer,
// visibility, presence.set on transitions and a beacon on pagehide.
// Cross-row stub (real time TDD, Client): row 5 replaces the body. Until then it renders its children only.
export type PresenceProviderProps = {
  userId: string;
  children: ReactNode;
};

export function PresenceProvider({ children }: PresenceProviderProps) {
  return <>{children}</>;
}
