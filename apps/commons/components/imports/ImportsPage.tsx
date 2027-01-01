"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// Imports (H7 TDD, Client). Row 8 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function ImportsPage({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="Imports" />;
}
