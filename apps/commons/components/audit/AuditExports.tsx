"use client";

import { ExportsTable } from "@/components/data/ExportsTable";
import { trpc } from "@/lib/trpc/api-client";

// Large exports the sweep builds (H7 FR-29), where the "Export ready"
// notification lands. Nothing shows until there is one. Live: data.changed.
export function AuditExports({ workspaceId }: { workspaceId: string }) {
  const exports = trpc.audit.exports.useQuery({ workspaceId });
  if (!exports.data?.length) return null;
  return <section aria-labelledby="audit-exports-title" className="border-t border-border pt-4">
    <h2 id="audit-exports-title" className="type-card-title m-0">Large exports</h2>
    <div className="mt-2"><ExportsTable label="Large exports" exports={exports.data} /></div>
  </section>;
}
