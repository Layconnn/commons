"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// Guests (H7 TDD, Client). Row 4 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function GuestsPage({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="Guests" />;
}
