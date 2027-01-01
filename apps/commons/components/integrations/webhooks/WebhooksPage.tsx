"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// Webhooks (H7 TDD, Client). Row 7 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function WebhooksPage({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="Webhooks" />;
}
