"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { useCapabilities } from "@/hooks/useCapabilities";
import { CapabilityList } from "./CapabilityList";

// What you can do in a workspace and why, in Settings > Workspaces (H7
// FR-19, F3.3). Loads when opened; policy and grant changes follow live.
export function YourPermissions({ workspaceId, workspaceName }: {
  workspaceId: string;
  workspaceName: string;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const capabilities = useCapabilities(workspaceId, open);
  return <div className="mt-2 sm:pl-14">
    <button type="button" aria-expanded={open} aria-controls={panelId} aria-label={`Your permissions in ${workspaceName}`} onClick={() => setOpen((value) => !value)}
      className="-ml-2 inline-flex min-h-9 items-center gap-1.5 pointer-coarse:min-h-11 rounded-sm px-2 text-sm font-semibold text-brand-link hover:bg-surface-hover">
      Your permissions
      <ChevronDown size={14} aria-hidden="true" className={`transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
    </button>
    <div id={panelId} hidden={!open} className="mt-2 rounded-sm border border-border bg-surface-subtle px-4 py-1.5">
      {!open ? null
        : capabilities.data ? <CapabilityList data={capabilities.data} label={`Your permissions in ${workspaceName}`} className="lg:columns-2 lg:gap-8 lg:[&>li]:break-inside-avoid" />
          : capabilities.isLoading ? <div className="py-2"><LoadingState label="Loading your permissions…" /></div>
            : <p role="alert" className="m-0 py-2 text-sm text-danger">{capabilities.denied ? "You're no longer a member of this workspace." : "Could not load your permissions. Please try again in a moment."}</p>}
    </div>
  </div>;
}
