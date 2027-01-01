"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// Audit log (H7 TDD, Client). Row 5 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function AuditLogPage({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="Audit log" />;
}
