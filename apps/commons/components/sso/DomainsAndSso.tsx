"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// Domains and SSO (H7 TDD, Client). Row 9 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function DomainsAndSso({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="Domains and SSO" />;
}
