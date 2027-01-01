"use client";

import { CheckCheck } from "lucide-react";
import { useState } from "react";

import { CATCH_UP_WINDOWS, type CatchUpWindow } from "@repo/validators/intelligence";

import { ErrorState } from "@/components/common/StateNotice";
import { NeedCard, type NeedItem } from "@/components/home/HomePage";
import { IntelligenceShell } from "@/components/intelligence/IntelligenceShell";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { useDismissNeeds } from "@/hooks/useHome";
import { trpc } from "@/lib/trpc/api-client";

import { BriefPanel, BriefSources } from "./BriefPanel";
import { WINDOW_OPTIONS, windowLine } from "./labels";
import { WhatChanged } from "./WhatChanged";

// Catch me up (H6 FRD, F3, FR-18 to FR-24): the window and Mark as caught
// up, what needs the member in this workspace, the brief, and What changed.
// Everything but the brief works without AI. Live: catchUp.changes and
// catchUp.cachedBrief follow every change they list, and catchup.changed
// (personal) refreshes every tab of the member when they catch up.

const fieldClasses = "min-h-9 min-w-0 rounded-[9px] border border-control-border bg-surface px-3 py-1.5 text-[0.8125rem] text-text-primary focus-visible:border-focus-ring focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/25";

// The chosen window is kept for the session (FR-18), per workspace.
const storageKey = (workspaceId: string) => `catchUp:window:${workspaceId}`;

function readWindow(workspaceId: string): CatchUpWindow {
  try {
    const stored = sessionStorage.getItem(storageKey(workspaceId));
    return CATCH_UP_WINDOWS.includes(stored as CatchUpWindow) ? (stored as CatchUpWindow) : "visit";
  } catch {
    return "visit";
  }
}

// Workspace pages render in the browser after sign-in, so storage can be read
// while the page starts (the route keys the page by workspace).
function useSessionWindow(workspaceId: string): [CatchUpWindow, (window: CatchUpWindow) => void] {
  const [window, setWindow] = useState<CatchUpWindow>(() => readWindow(workspaceId));
  const choose = (next: CatchUpWindow) => {
    setWindow(next);
    try { sessionStorage.setItem(storageKey(workspaceId), next); } catch { /* no storage: this tab only */ }
  };
  return [window, choose];
}

// FR-20: the member's Needs you items in this workspace, from Home's provider.
function NeedsYouHere({ workspaceId, now }: { workspaceId: string; now: number }) {
  const needs = trpc.home.needsYou.useQuery({ all: true });
  const { dismiss } = useDismissNeeds();
  const items = ((needs.data?.items ?? []) as NeedItem[]).filter((item) => item.workspace.id === workspaceId);
  if (!items.length) return null;
  const done = (item: NeedItem) => { if (item.notificationId) dismiss.mutate({ notificationIds: [item.notificationId] }); };
  return <section aria-labelledby="catch-up-needs-heading" className="min-w-0 pt-2">
    <SectionLabel id="catch-up-needs-heading" className="mb-3.5">Needs you · {items.length}</SectionLabel>
    <ul aria-label="Needs you" className="flex flex-col gap-3.5">
      {items.map((item) => <li key={item.id} className="min-w-0"><NeedCard item={item} now={now} onDone={() => done(item)} doneDisabled={dismiss.isPending} /></li>)}
    </ul>
  </section>;
}

export function CatchUpPage({ workspaceId }: { workspaceId: string }) {
  const [window, setWindow] = useSessionWindow(workspaceId);
  const changes = trpc.catchUp.changes.useQuery({ workspaceId, window }, { placeholderData: (previous) => previous });
  const utils = trpc.useUtils();
  const caughtUp = trpc.catchUp.markCaughtUp.useMutation({
    onSuccess: () => {
      setWindow("visit");
      void Promise.all([utils.catchUp.changes.invalidate({ workspaceId }), utils.catchUp.cachedBrief.invalidate({ workspaceId }), utils.catchUp.homeCards.invalidate()]);
    },
  });
  const data = changes.data;
  // Relative times follow the data: each refetch is a fresh "now".
  const now = changes.dataUpdatedAt;

  const actions = <div className="flex flex-wrap items-center gap-2">
    <label className="sr-only" htmlFor="catch-up-window">Window</label>
    <select id="catch-up-window" value={window} onChange={(event) => setWindow(event.target.value as CatchUpWindow)} className={fieldClasses}>
      {WINDOW_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
    <Button variant="secondary" disabled={caughtUp.isPending} onClick={() => caughtUp.mutate({ workspaceId })} icon={<CheckCheck size={15} aria-hidden="true" />}>
      {caughtUp.isPending ? "Marking…" : "Mark as caught up"}
    </Button>
  </div>;

  return <IntelligenceShell
    title="Catch me up"
    description={data ? <span suppressHydrationWarning>{windowLine(window, data.from, now)}</span> : "What changed since your last visit, with what needs you first."}
    actions={actions}
    aside={<BriefSources workspaceId={workspaceId} window={window} />}
  >
    {caughtUp.error ? <div className="mb-4"><ErrorState title="Could not mark as caught up" description={caughtUp.error.message} onRetry={() => caughtUp.mutate({ workspaceId })} retrying={caughtUp.isPending} /></div> : null}
    <NeedsYouHere workspaceId={workspaceId} now={now} />
    {data && !data.total ? null : <BriefPanel workspaceId={workspaceId} window={window} changes={data} />}
    <WhatChanged changes={data} loading={changes.isLoading} error={Boolean(changes.error) && !data} onRetry={() => void changes.refetch()} retrying={changes.isFetching} now={now} />
  </IntelligenceShell>;
}
