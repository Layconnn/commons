"use client";

import { PremiseNotice } from "@/components/premises/writing/PremiseNotice";
import { usePremiseRecheck } from "@/hooks/usePremiseActions";

// Unanswered notices in the Finalize dialog, checked again on the saved text
// (Public Premises FR-69). They advise: Finalize stays one press, and while
// the check runs or when it fails the dialog is as it was without it.
const nothing = () => undefined;

export function FinalizeNotices({ workspaceId, decisionId }: { workspaceId: string; decisionId: string }) {
  const open = (usePremiseRecheck(workspaceId, decisionId).data ?? []).filter((notice) => !notice.answer);
  return <div aria-live="polite">
    {open.length ? <div className="mt-4 min-w-0">
      <h3 className="text-sm font-semibold text-text-primary">{open.length === 1 ? "This decision relies on a fact that is no longer true" : `This decision relies on ${open.length} facts that are no longer true`}</h3>
      <div className="mt-2 space-y-2">{open.map((notice) => <PremiseNotice key={notice.premise.number} entry={notice.premise} answer={null} draft={null} canAnswer={false} onAnswer={nothing} onDraft={nothing} />)}</div>
      <p className="mt-2 text-xs leading-5 text-text-secondary">You can finalize anyway. The record keeps showing this until someone answers it.</p>
    </div> : null}
  </div>;
}
