"use client";

import { Download } from "lucide-react";

import type { ExportStatus, ExportView } from "@repo/validators/enterprise";

import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";

const STATUS: Readonly<Record<ExportStatus, { label: string; tone: StatusTone }>> = {
  QUEUED: { label: "Waiting", tone: "neutral" },
  BUILDING: { label: "Being prepared", tone: "proposal" },
  READY: { label: "Ready", tone: "decided" },
  FAILED: { label: "Failed", tone: "attention" },
  EXPIRED: { label: "Expired", tone: "neutral" },
};
const whenFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false });
const dayFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "long" });

// "820 KB", "12.4 MB".
export function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const nameOf = (entry: ExportView) => `Export from ${whenFormat.format(new Date(entry.createdAt))}`;

// Exports the sweep builds, of the workspace or the audit log (H7 FR-29,
// FR-74). Download is a plain link: the route checks access again and sends
// the file.
export function ExportsTable({ label, exports }: { label: string; exports: ExportView[] }) {
  return <DataTable
    label={label}
    rows={exports}
    rowKey={(entry) => entry.id}
    rowName={nameOf}
    columns={[
      { key: "export", header: "Export", cell: (entry) => <RowTitle>{nameOf(entry)}</RowTitle> },
      { key: "status", header: "Status", width: "w-36", cell: (entry) => <StatusPill tone={STATUS[entry.status].tone}>{STATUS[entry.status].label}</StatusPill> },
      { key: "problem", header: "Problem", from: "details", cell: (entry) => entry.status === "FAILED" ? entry.error ?? "The export could not be prepared." : "None" },
      { key: "by", header: "Started by", width: "w-32", from: "lg", cell: (entry) => entry.requestedBy.label },
      { key: "size", header: "Size", width: "w-24", from: "lg", cell: (entry) => entry.sizeBytes && entry.status !== "FAILED" ? sizeLabel(entry.sizeBytes) : "—" },
      { key: "until", header: "Available until", width: "w-32", from: "lg", cell: (entry) => entry.status === "READY" && entry.expiresAt ? <time dateTime={new Date(entry.expiresAt).toISOString()}>{dayFormat.format(new Date(entry.expiresAt))}</time> : "—" },
    ]}
    details="button"
    button={(entry) => entry.status === "READY" ? { key: "download", label: "Download", icon: Download, href: `/api/exports/${entry.id}`, file: true } : null}
  />;
}
