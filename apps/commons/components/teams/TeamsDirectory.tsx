"use client";

import { ComingSoon } from "@/components/organization/ComingSoon";

// Teams (H7 TDD, Client). Row 2 replaces this body and sets its page's
// `built` to true in lib/enterprise/capabilities.ts.
export function TeamsDirectory({ workspaceId }: { workspaceId: string }) {
  void workspaceId;
  return <ComingSoon title="Teams" />;
}
