"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// Permissions (H7 TDD, Client). Row 3 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function PermissionsPage({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="Permissions" />;
}
