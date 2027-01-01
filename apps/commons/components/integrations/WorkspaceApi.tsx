"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// API (H7 TDD, Client). Row 6 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function WorkspaceApi({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="API" />;
}
