"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// Data (H7 TDD, Client). Row 11 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function DataPage({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="Data" />;
}
