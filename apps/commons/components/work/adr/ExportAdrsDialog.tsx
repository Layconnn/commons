"use client";

import { FileArchive, GitPullRequest } from "lucide-react";
import { useId, useState } from "react";

import { DECISION_STATUSES, DECISION_TYPE_LABELS, DECISION_TYPES, type DecisionStatusValue, type DecisionType } from "@repo/validators/decision";
import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button, buttonClasses } from "@/components/ui/Button";
import { adrZipUrl, useGitHubSetup } from "@/hooks/useAdr";

import { PublishAdrsDialog } from "./PublishAdrsDialog";

// Export ADRs on the Decisions page (work FRD, F16.2, FR-73): choose types
// (all, or some), statuses (Decided and Superseded by default, Proposed
// optional) and whether names are included, then Download zip. Managers with
// a GitHub connection also get Publish to GitHub (F16.3).

export const ADR_STATUS_CHOICES: Record<DecisionStatusValue, string> = { DECIDED: "Decided", SUPERSEDED: "Superseded", PROPOSED: "Proposed" };
const STATUS_ORDER: DecisionStatusValue[] = ["DECIDED", "SUPERSEDED", "PROPOSED"];

const checkboxClasses = "size-4 shrink-0 accent-[var(--color-brand-link)]";
const chipClasses = "flex min-h-9 cursor-pointer items-center gap-2 rounded-[9px] border border-border-subtle bg-surface px-3 text-[0.8125rem] text-text-primary has-[:checked]:border-brand-link/50 has-[:checked]:bg-surface-active has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus-ring";

export function ExportAdrsDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const [types, setTypes] = useState<DecisionType[]>([]);
  const [statuses, setStatuses] = useState<DecisionStatusValue[]>(["DECIDED", "SUPERSEDED"]);
  const [names, setNames] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const github = useGitHubSetup(workspaceId);
  const ids = useId();
  const toggle = <T extends string>(list: T[], value: T) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  const ready = statuses.length > 0;
  const href = adrZipUrl(workspaceId, { types, statuses: DECISION_STATUSES.filter((status) => statuses.includes(status)), names });
  const canManage = Boolean(github.data?.canManage);
  const connected = Boolean(github.data?.connections.length);

  if (publishing) return <PublishAdrsDialog workspaceId={workspaceId} onClose={onClose} onBack={() => setPublishing(false)} />;

  return <DialogLayer><Modal title="Export ADRs" description="Download your decisions as architecture decision records: one Markdown file per decision and a README index." onClose={onClose} initialFocus="input[type=checkbox]">
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-text-primary">Types</legend>
        <div className="flex flex-wrap gap-2">
          <label className={chipClasses}>
            <input type="checkbox" className={checkboxClasses} checked={types.length === 0} onChange={() => setTypes([])} />
            All types
          </label>
          {DECISION_TYPES.map((type) => <label key={type} className={chipClasses}>
            <input type="checkbox" className={checkboxClasses} checked={types.includes(type)} onChange={() => setTypes((current) => toggle(current, type))} />
            {DECISION_TYPE_LABELS[type]}
          </label>)}
        </div>
      </fieldset>
      <fieldset aria-describedby={ready ? undefined : `${ids}-status-problem`}>
        <legend className="mb-2 text-sm font-medium text-text-primary">Statuses</legend>
        <div className="flex flex-wrap gap-2">
          {STATUS_ORDER.map((status) => <label key={status} className={chipClasses}>
            <input type="checkbox" className={checkboxClasses} checked={statuses.includes(status)} onChange={() => setStatuses((current) => toggle(current, status))} />
            {ADR_STATUS_CHOICES[status]}
          </label>)}
        </div>
        {ready ? null : <p id={`${ids}-status-problem`} role="alert" className="mt-2 text-sm text-danger">Choose at least one status.</p>}
      </fieldset>
      <label className="flex items-start gap-3 text-sm text-text-primary">
        <input type="checkbox" className={`${checkboxClasses} mt-0.5`} checked={names} onChange={(event) => setNames(event.target.checked)} aria-describedby={`${ids}-names`} />
        <span>Include people&apos;s names<span id={`${ids}-names`} className="mt-0.5 block text-xs leading-5 text-text-muted">Deciders and who dissented. Off leaves every name out.</span></span>
      </label>
      {canManage && github.data && !github.data.configured ? <p className="rounded-[10px] border border-border-subtle bg-surface-subtle px-3 py-2 text-xs leading-5 text-text-secondary">GitHub isn&apos;t set up on this server yet, so ADRs can&apos;t be published to a repository. Downloads work as usual.</p> : null}
    </div>
    <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-end">
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      {canManage && github.data?.configured && connected ? <Button variant="secondary" onClick={() => setPublishing(true)} icon={<GitPullRequest size={15} aria-hidden="true" />}>Publish to GitHub</Button> : null}
      {ready
        ? <a href={href} download="adr.zip" onClick={() => window.setTimeout(onClose, 0)} className={buttonClasses({ variant: "primary" })}><FileArchive size={15} aria-hidden="true" /> Download zip</a>
        : <Button variant="primary" disabled icon={<FileArchive size={15} aria-hidden="true" />}>Download zip</Button>}
    </div>
  </Modal></DialogLayer>;
}

// "Export ADRs" in the Decisions toolbar (F16.2).
export function ExportAdrsButton({ workspaceId, className = "" }: { workspaceId: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="secondary" size="sm" className={className} onClick={() => setOpen(true)} icon={<FileArchive size={14} aria-hidden="true" />}>Export ADRs</Button>
    {open ? <ExportAdrsDialog workspaceId={workspaceId} onClose={() => setOpen(false)} /> : null}
  </>;
}
