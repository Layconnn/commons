"use client";

import { ArrowRightLeft, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";

import { deliveryError, useDeliveryActions } from "./useDelivery";

// A replaced decision with open tasks (work FRD, F6.4, FR-25): "This decision
// was replaced. 3 open tasks still point at it." and, for its owner or a
// manager, "Move tasks to the new decision" (confirmed first). Closed tasks
// stay with the old decision.
export type MoveToReplacementProps = {
  workspaceId: string;
  decisionId: string;
  open: number;
  replacement: { id: string; question: string } | null;
  canMove: boolean;
};

const tasks = (count: number) => `${count} open ${count === 1 ? "task still points" : "tasks still point"}`;

export function MoveToReplacement({ workspaceId, decisionId, open, replacement, canMove }: MoveToReplacementProps) {
  const { moveToReplacement: move } = useDeliveryActions();
  const [confirming, setConfirming] = useState(false);
  const [moved, setMoved] = useState<number | null>(null);
  if (!open && moved === null) return null;
  const error = deliveryError(move.error, "The tasks could not be moved. Please try again.");
  return <div className="mt-3 flex min-w-0 flex-col gap-2 rounded-xl border border-border-subtle bg-status-replaced/40 px-4 py-3 sm:flex-row sm:items-center">
    <p className="m-0 min-w-0 flex-1 text-sm leading-6 text-text-secondary">
      {open ? <>This decision was replaced. {tasks(open)} at it.</> : null}
      {moved !== null && !open ? <span role="status">{moved} {moved === 1 ? "task now serves" : "tasks now serve"} the new decision.</span> : null}
      {replacement ? <> <Link href={`/workspace/${workspaceId}/decisions/${replacement.id}`} className="font-medium text-brand-link underline-offset-4 hover:underline">Open the new decision</Link></> : null}
    </p>
    {open && canMove && replacement ? <Button variant="secondary" size="sm" icon={<ArrowRightLeft size={14} aria-hidden="true" />} onClick={() => { move.reset(); setConfirming(true); }}>Move tasks to the new decision</Button> : null}
    {confirming && replacement ? <DialogLayer><Modal title="Move open tasks?" description={<>The {open === 1 ? "open task" : `${open} open tasks`} will serve “{replacement.question}”. Done and canceled tasks stay with this decision. Each task&apos;s history records the move.</>} onClose={() => setConfirming(false)} busy={move.isPending}>
      {error ? <p role="alert" className="mt-4 text-sm text-danger">{error}</p> : null}
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={() => setConfirming(false)} disabled={move.isPending}>Cancel</Button>
        <Button variant="primary" disabled={move.isPending} icon={move.isPending ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : undefined}
          onClick={() => move.mutate({ workspaceId, decisionId }, { onSuccess: (result) => { setMoved(result.moved); setConfirming(false); } })}>
          {move.isPending ? "Moving…" : "Move tasks"}
        </Button>
      </div>
    </Modal></DialogLayer> : null}
  </div>;
}
