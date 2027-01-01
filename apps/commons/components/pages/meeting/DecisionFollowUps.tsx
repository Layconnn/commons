"use client";

import { ListChecks } from "lucide-react";

import { recordHeading } from "@/components/decision/recordStyles";

import { ActionItemRow } from "./ActionItemRow";
import { useDecisionFollowUps } from "./useMeeting";

// A decision record's "Follow-ups" (knowledge FRD, F14 step 4; FR-68): action
// items marked "Follow-up for" this decision in pages the viewer can read,
// with owner, due date and done state, open ones first. Ticking one ticks the
// to-do in its page. Live: page.content and every decision kind refresh it
// (pageTask.forDecision), so a new link or a tick elsewhere shows at once.
// Nothing shows while there are none.
export type DecisionFollowUpsProps = { workspaceId: string; decisionId: string };

export function DecisionFollowUps({ workspaceId, decisionId }: DecisionFollowUpsProps) {
  const followUps = useDecisionFollowUps(workspaceId, decisionId);
  const items = followUps.data ?? [];
  if (!items.length) return null;
  const done = items.filter((item) => item.checked).length;
  return <section aria-labelledby="decision-follow-ups-heading" className="min-w-0">
    <div className="flex items-center justify-between gap-3">
      <h2 id="decision-follow-ups-heading" className={recordHeading}>Follow-ups · {done} of {items.length} done</h2>
      <ListChecks size={15} aria-hidden="true" className="text-text-muted" />
    </div>
    <ul aria-label="Follow-ups" className="mt-2.5 flex list-none flex-col overflow-hidden rounded-sm border border-border-subtle bg-surface p-0">
      {items.map((item) => <li key={item.id} className="border-t border-border-subtle px-4 py-3 first:border-t-0">
        <ActionItemRow item={item} page />
      </li>)}
    </ul>
  </section>;
}
