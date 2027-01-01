"use client";

import { Download, PackageOpen } from "lucide-react";

import type { DataControlsView, ExportStatus, ExportView } from "@repo/validators/enterprise";

import { Button, buttonClasses } from "@/components/ui/Button";
import { SectionLabel, StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { dataError, useDataActions } from "@/hooks/useDataControls";
import { EXPORT_LIFETIME_DAYS, EXPORTS_PER_DAY } from "@/lib/enterprise/limits";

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

function ExportRow({ entry }: { entry: ExportView }) {
  const when = whenFormat.format(new Date(entry.createdAt));
  return <li className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border-subtle px-4 py-3.5 first:border-t-0 sm:px-5">
    <div className="min-w-0 flex-[1_1_16rem]">
      <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-text-primary">
        <StatusPill tone={STATUS[entry.status].tone}>{STATUS[entry.status].label}</StatusPill>
        <span className="min-w-0 wrap-anywhere"><time dateTime={new Date(entry.createdAt).toISOString()}>{when}</time> by {entry.requestedBy.label}</span>
      </p>
      {entry.status === "FAILED" && entry.error ? <p className="m-0 mt-1 text-xs text-danger">{entry.error}</p> : null}
      {entry.sizeBytes !== null && entry.status !== "FAILED" ? <p className="m-0 mt-1 text-xs text-text-muted">{sizeLabel(entry.sizeBytes)}{entry.status === "READY" && entry.expiresAt ? <>, available until <time dateTime={new Date(entry.expiresAt).toISOString()}>{dayFormat.format(new Date(entry.expiresAt))}</time></> : null}</p> : null}
    </div>
    {/* A plain link: the route checks access again and sends the file. */}
    {entry.status === "READY" ? <a href={`/api/exports/${entry.id}`} className={buttonClasses({ size: "sm" })} aria-label={`Download the export from ${when}`}><Download size={14} aria-hidden="true" />Download</a> : null}
  </li>;
}

// The whole workspace as a zip (H7 FRD, F11; FR-74, FR-75). Live:
// data.changed moves a job from waiting to ready in every open tab.
export function ExportsList({ workspaceId, view }: { workspaceId: string; view: DataControlsView }) {
  const { startExport } = useDataActions(workspaceId);
  const running = view.exports.some((entry) => entry.status === "QUEUED" || entry.status === "BUILDING");
  const problem = dataError(startExport.error, "Could not start the export. Please try again.");
  return <section aria-labelledby="exports-title">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-[1_1_24rem]">
        <SectionLabel id="exports-title">Export workspace</SectionLabel>
        <p className="m-0 mt-1.5 max-w-[70ch] text-sm leading-6 text-text-muted">
          Members, teams, decisions with their full record, discussions, public channels, pages, databases, tasks, projects and the audit log, as one zip. Private channels, direct messages and private pages are left out.
        </p>
      </div>
      {view.storageConfigured ? <Button variant="primary" icon={<Download size={15} aria-hidden="true" />} disabled={running || startExport.isPending} onClick={() => startExport.mutate({ workspaceId })}>{startExport.isPending ? "Starting…" : "Start export"}</Button> : null}
    </div>
    <p role="status" className={running ? "m-0 mt-3 rounded-sm border border-callout-line bg-callout px-4 py-3 text-sm text-text-primary" : "sr-only"}>{running ? "Preparing your export. We'll notify you when it's ready." : ""}</p>
    {problem ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{problem}</p> : null}
    {view.storageConfigured ? null : <p className="m-0 mt-3 rounded-sm border border-border-subtle bg-surface-subtle px-4 py-3 text-sm text-text-secondary">Workspace export needs file storage, which isn&rsquo;t set up on this server.</p>}
    {view.exports.length ? <ul aria-label="Exports" className="m-0 mt-3 list-none overflow-hidden rounded-sm border border-border-subtle bg-surface p-0">
      {view.exports.map((entry) => <ExportRow key={entry.id} entry={entry} />)}
    </ul> : view.storageConfigured ? <div className="mt-3 flex flex-col items-center gap-3 rounded-sm border border-dashed border-border px-6 py-10 text-center">
      <span aria-hidden="true" className="grid size-11 place-items-center rounded-sm bg-surface-subtle text-text-muted"><PackageOpen size={20} /></span>
      <p className="m-0 max-w-[46ch] text-sm leading-6 text-text-secondary">Nothing exported yet. An export is ready within a few minutes and stays for {EXPORT_LIFETIME_DAYS} days, up to {EXPORTS_PER_DAY} a day.</p>
    </div> : null}
  </section>;
}
