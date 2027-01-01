"use client";

import type { AuditFilters } from "@repo/validators/enterprise";

// Exports the filtered audit log as CSV or JSON Lines (H7 FR-29). Row 5
// replaces this body.
export function AuditExportButton({ workspaceId, filters }: { workspaceId: string; filters: AuditFilters }) {
  void workspaceId; void filters;
  return null;
}
