"use client";

import Link from "next/link";
import { useParams, useSelectedLayoutSegment } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { ErrorState } from "@/components/common/StateNotice";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { DecisionRail } from "@/components/decision/DecisionRail";
import { DecisionsNav, viewOf } from "@/components/decision-insights/DecisionsNav";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";

// Decisions v2 (dashboard redesign): the grouped list beside the record. On
// large screens both show; on smaller ones the list is the index page and a
// record opens on its own, with a way back. Timeline, Graph and Health
// (signature depth FRD, F10 to F12) use the full width under the same tabs.
export default function DecisionsLayout({ children }: { children: ReactNode }) {
  const { workspaceId, decisionId } = useParams<{ workspaceId: string; decisionId?: string }>();
  const view = viewOf(useSelectedLayoutSegment());
  const workspace = useWorkspaceDetail(workspaceId);
  const denied = ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(workspace.error?.data?.code ?? "");
  // A guest opens one decision, without the workspace's list (H7 FR-20).
  const guest = useViewerIsGuest();
  if (guest) return <>{children}</>;
  if (denied) {
    return <div className="max-w-[52rem] space-y-4"><ErrorState title="Decision access restricted" description="You may no longer have access to this workspace's decisions." /><Link href="/workspace" className="font-semibold text-brand-link">All workspaces</Link></div>;
  }
  // The tabs and the list read filters from the address (Suspense for useSearchParams).
  const nav = <Suspense fallback={<div className="mb-6 h-10 border-b border-border-subtle" />}><DecisionsNav workspaceId={workspaceId} current={view} /></Suspense>;
  if (view !== "list") return <div className="min-w-0">{nav}{children}</div>;
  return <div className="min-w-0">
    {nav}
    <div className="flex min-w-0 flex-col gap-8 lg:flex-row lg:items-start lg:gap-0">
      <aside className={`min-w-0 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7.5rem)] lg:w-[21rem] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-border-subtle lg:pr-5 ${decisionId ? "max-lg:hidden" : ""}`}>
        <Suspense fallback={null}>
          <DecisionRail workspaceId={workspaceId} workspaceName={workspace.data?.name ?? "Workspace"} selectedId={decisionId} />
        </Suspense>
      </aside>
      <div className={`min-w-0 flex-1 lg:pl-10 ${decisionId ? "" : "max-lg:hidden"}`}>{children}</div>
    </div>
  </div>;
}
