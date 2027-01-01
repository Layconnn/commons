"use client";

import { useId, useState } from "react";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { SectionLabel } from "@/components/ui/Canopy";
import { useAuth } from "@/hooks/useAuth";
import { CapabilityList } from "./CapabilityList";
import { useExplain, usePeople } from "./usePermissions";

// "What can this person do?" (H7 FRD, F3.2, FR-19): managers pick any full
// member; a member sees the same answers about themselves.
export function ExplainPanel({ workspaceId, manager }: { workspaceId: string; manager: boolean }) {
  const ids = { title: useId(), person: useId() };
  const { user } = useAuth();
  const { people, loading, failed } = usePeople(workspaceId, manager);
  const [picked, setPicked] = useState<string | null>(null);
  const userId = (manager ? picked : null) ?? user?.id;
  const explain = useExplain(workspaceId, userId);
  const person = people.find((item) => item.userId === userId);
  const gone = explain.error?.data?.code === "NOT_FOUND";

  return <section aria-labelledby={ids.title} className="min-w-0 rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
    <SectionLabel id={ids.title}>{manager ? "What can this person do?" : "What you can do"}</SectionLabel>
    {manager ? <div className="mt-3">
      <label htmlFor={ids.person} className="text-[0.8125rem] font-medium text-text-primary">Person</label>
      <select id={ids.person} value={userId ?? ""} onChange={(event) => setPicked(event.target.value)}
        className="mt-1.5 min-h-10 w-full rounded-[10px] border border-control-border bg-surface px-3 text-sm text-text-primary">
        {person ? null : <option value={userId ?? ""}>{loading ? "Loading people…" : "Choose a person"}</option>}
        {people.map((item) => <option key={item.userId} value={item.userId}>{item.label}{item.userId === user?.id ? " (you)" : ""}</option>)}
      </select>
      {failed ? <p role="alert" className="m-0 mt-1.5 text-xs text-danger">Could not load the member list.</p> : null}
    </div> : null}
    <div className="mt-3">
      {explain.data && !explain.error ? <CapabilityList data={explain.data} label={manager ? `What ${person?.label ?? "this person"} can do` : "What you can do"} />
        : explain.error ? <ErrorState title={gone ? "That person isn't a member any more." : "Could not load their permissions"} onRetry={gone ? undefined : () => void explain.refetch()} retrying={explain.isFetching} />
          : <LoadingState label="Loading permissions…" />}
    </div>
  </section>;
}
