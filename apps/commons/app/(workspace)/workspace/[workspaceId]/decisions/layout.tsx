"use client";

import Link from "next/link";
import { useParams, useSelectedLayoutSegment } from "next/navigation";
import { Suspense, useEffect, useRef, type ReactNode } from "react";

import { ErrorState } from "@/components/common/StateNotice";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { DecisionRail } from "@/components/decision/DecisionRail";
import { DecisionsNav, viewOf } from "@/components/decision-insights/DecisionsNav";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { scrollPageBy } from "@/lib/motion";

// Where the list was when a record opened from it, put back on the way back.
// The list stays mounted, so its text filter and loaded pages are still there.
function useListScroll(listShown: boolean) {
  const place = useRef(0);
  useEffect(() => {
    if (!listShown) return;
    // After the router's own scroll to the top of the new page.
    const frame = requestAnimationFrame(() => { if (place.current) scrollPageBy(place.current - window.scrollY); });
    return () => cancelAnimationFrame(frame);
  }, [listShown]);
  useEffect(() => {
    if (!listShown) return;
    // On the press, before anything navigates and the page moves.
    const remember = () => { place.current = window.scrollY; };
    document.addEventListener("click", remember, { capture: true });
    return () => document.removeEventListener("click", remember, { capture: true });
  }, [listShown]);
}

// The grouped list beside the record from 1,600 px (arch redesign TDD, "Decision
// record"). On narrower screens the list is the index page and a record opens on
// its own, with a way back to where the list was. Timeline, Graph and Health
// (signature depth FRD, F10 to F12) use the full width under the same tabs.
// With the shell's own padding, the gutters are the design's: 20 px up to 800 px
// wide, then 48.
const GUTTERS = "min-w-0 sm:max-[800px]:-mx-2 min-[801px]:max-lg:px-5 lg:px-2";

export default function DecisionsLayout({ children }: { children: ReactNode }) {
  const { workspaceId, decisionId } = useParams<{ workspaceId: string; decisionId?: string }>();
  const view = viewOf(useSelectedLayoutSegment());
  const workspace = useWorkspaceDetail(workspaceId);
  const denied = ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(workspace.error?.data?.code ?? "");
  // A guest opens one decision, without the workspace's list (H7 FR-20).
  const guest = useViewerIsGuest();
  useListScroll(!decisionId && view === "list" && !guest);
  if (guest) return <>{children}</>;
  if (denied) {
    return <div className="max-w-[52rem] space-y-4"><ErrorState title="Decision access restricted" description="You may no longer have access to this workspace's decisions." /><Link href="/workspace" className="font-semibold text-brand-link">All workspaces</Link></div>;
  }
  // The tabs and the list read filters from the address (Suspense for useSearchParams).
  const nav = <Suspense fallback={<div className="mb-6 h-10 border-b border-border" />}><DecisionsNav workspaceId={workspaceId} current={view} /></Suspense>;
  if (view !== "list") return <div className={GUTTERS}>{nav}{children}</div>;
  return <div className={GUTTERS}>
    {nav}
    <div className="min-w-0 min-[1600px]:flex min-[1600px]:items-start">
      <aside className={`min-w-0 min-[1600px]:sticky min-[1600px]:top-24 min-[1600px]:max-h-[calc(100dvh-7.5rem)] min-[1600px]:w-[21rem] min-[1600px]:shrink-0 min-[1600px]:overflow-y-auto min-[1600px]:border-r min-[1600px]:border-border min-[1600px]:pr-6 ${decisionId ? "max-[1599px]:hidden" : ""}`}>
        <Suspense fallback={null}>
          <DecisionRail workspaceId={workspaceId} selectedId={decisionId} />
        </Suspense>
      </aside>
      <div className={`min-w-0 flex-1 min-[1600px]:pl-10 ${decisionId ? "" : "max-[1599px]:hidden"}`}>{children}</div>
    </div>
  </div>;
}
