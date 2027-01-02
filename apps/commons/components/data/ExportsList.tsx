"use client";

import { Download } from "lucide-react";

import type { DataControlsView } from "@repo/validators/enterprise";

import { Button } from "@/components/ui/Button";
import { dataError, useDataActions } from "@/hooks/useDataControls";
import { EXPORT_LIFETIME_DAYS, EXPORTS_PER_DAY } from "@/lib/enterprise/limits";

import { ExportsTable } from "./ExportsTable";

// The whole workspace as a zip (H7 FRD, F11; FR-74, FR-75). Live:
// data.changed moves a job from waiting to ready in every open tab.
export function ExportsList({ workspaceId, view }: { workspaceId: string; view: DataControlsView }) {
  const { startExport } = useDataActions(workspaceId);
  const running = view.exports.some((entry) => entry.status === "QUEUED" || entry.status === "BUILDING");
  const problem = dataError(startExport.error, "Could not start the export. Please try again.");
  return <section aria-labelledby="exports-title">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-[1_1_24rem]">
        <h2 id="exports-title" className="type-section-title m-0">Export workspace</h2>
        <p className="m-0 mt-1.5 max-w-[70ch] text-sm leading-6 text-text-muted">
          Members, teams, decisions with their full record, discussions, public channels, pages, databases, tasks, projects and the audit log, as one zip. Private channels, direct messages and private pages are left out.
        </p>
      </div>
      {view.storageConfigured ? <Button variant="primary" icon={<Download size={15} aria-hidden="true" />} disabled={running || startExport.isPending} onClick={() => startExport.mutate({ workspaceId })}>{startExport.isPending ? "Starting…" : "Start export"}</Button> : null}
    </div>
    <p role="status" className={running ? "m-0 mt-3 border-y border-border py-3.5 text-text-primary" : "sr-only"}>{running ? "Preparing your export. We'll notify you when it's ready." : ""}</p>
    {problem ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{problem}</p> : null}
    {view.storageConfigured ? null : <p className="m-0 mt-3 border-y border-border py-3.5 text-text-secondary">Workspace export needs file storage, which isn&rsquo;t set up on this server.</p>}
    {view.exports.length ? <div className="mt-3"><ExportsTable label="Exports" exports={view.exports} /></div> : view.storageConfigured ? <div className="mt-3 border-y border-border py-8">
      <p className="m-0 max-w-[60ch] text-text-secondary">Nothing exported yet. An export is ready within a few minutes and stays for {EXPORT_LIFETIME_DAYS} days, up to {EXPORTS_PER_DAY} a day.</p>
    </div> : null}
  </section>;
}
