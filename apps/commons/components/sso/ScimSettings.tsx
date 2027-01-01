"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// SCIM (H7 TDD, Client). Row 10 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function ScimSettings({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="SCIM" />;
}
