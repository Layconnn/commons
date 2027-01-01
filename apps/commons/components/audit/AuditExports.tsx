"use client";

import type { ExportStatus } from "@repo/validators/enterprise";

import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { trpc } from "@/lib/trpc/api-client";

const STATUS: Readonly<Record<ExportStatus, { label: string; tone: StatusTone }>> = {
  QUEUED: { label: "Waiting", tone: "neutral" },
  BUILDING: { label: "Being prepared", tone: "proposal" },
  READY: { label: "Ready", tone: "decided" },
  FAILED: { label: "Failed", tone: "attention" },
  EXPIRED: { label: "Expired", tone: "neutral" },
};
const dateFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

// Large exports the sweep builds (H7 FR-29), where the "Export ready"
// notification lands. Nothing shows until there is one. Live: data.changed.
export function AuditExports({ workspaceId }: { workspaceId: string }) {
  const exports = trpc.audit.exports.useQuery({ workspaceId });
  if (!exports.data?.length) return null;
  return <section aria-labelledby="audit-exports-title" className="rounded-sm border border-border-subtle bg-surface px-4 py-3.5">
    <h2 id="audit-exports-title" className="type-canopy-label m-0">Large exports</h2>
    <ul className="m-0 mt-2 list-none divide-y divide-border-subtle p-0">
      {exports.data.map((entry) => <li key={entry.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm text-text-secondary">
        <StatusPill tone={STATUS[entry.status].tone}>{STATUS[entry.status].label}</StatusPill>
        <span className="min-w-0 wrap-anywhere">Started by {entry.requestedBy.label} on {dateFormat.format(new Date(entry.createdAt))}</span>
        {entry.status === "READY" ? <a href={`/api/exports/${entry.id}`} aria-label={`Download the export started on ${dateFormat.format(new Date(entry.createdAt))}`} className="ml-auto font-medium text-brand-link underline-offset-2 hover:underline">Download</a> : null}
      </li>)}
    </ul>
  </section>;
}
