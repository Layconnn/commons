"use client";

import { BellRing, FileDown, Replace, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { useSaveAction } from "@/components/common/useSaveAction";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { RemindMeDialog } from "@/components/scheduling/RemindMeItem";
import type { RowAction } from "@/components/ui/RowMenu";
import { adrDownloadUrl } from "@/hooks/useAdr";
import { useAuth } from "@/hooks/useAuth";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useDecisionDetail } from "@/hooks/useDecision";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";

import { DeleteDecisionDialog } from "./DeleteDecisionDialog";
import { SupersedeDecisionDialog } from "./SupersedeDecisionDialog";

// A decision as any list shows it; a list may know less about it than the
// record does (who proposed it, its number, its team).
export type DecisionRow = {
  id: string;
  question: string | null;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED" | null;
  createdById?: string | null;
  teamId?: string | null;
  number?: number | null;
};

const nameOf = (decision: DecisionRow) => decision.question ?? "Decision";

type Kind = "remind" | "replace" | "delete";

// What a person can do to a decision from a list of decisions: the record's
// own menu, with each action's dialog opened over the list. Editing and
// finalizing stay on the record, where the whole text is there to check.
export function useDecisionRows(workspaceId: string) {
  const { user } = useAuth();
  const workspace = useWorkspaceDetail(workspaceId);
  const capabilities = useCapabilities(workspaceId);
  const { saveAction, saveDialog } = useSaveAction(workspaceId);
  const { say, copyAction, notice } = useListNotice();
  const [dialog, setDialog] = useState<{ kind: Kind; decision: DecisionRow } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const role = workspace.data?.viewerRole;
  const manager = role === "OWNER" || role === "ADMIN";

  const open = (kind: Kind, decision: DecisionRow) => () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDialog({ kind, decision });
  };
  const close = () => {
    setDialog(null);
    requestAnimationFrame(() => opener.current?.focus());
  };

  const actions = (decision: DecisionRow): RowAction[] => [
    copyAction(`/workspace/${workspaceId}/decisions/${decision.id}`),
    ...saveAction({ decisionId: decision.id }, nameOf(decision)),
    { key: "remind", label: "Remind me", icon: BellRing, onSelect: open("remind", decision) },
    ...(decision.number ? [{ key: "adr", label: "Download as ADR", icon: FileDown, href: adrDownloadUrl(decision.id), download: true }] : []),
    ...(decision.status === "DECIDED" && capabilities.can("FINALIZE_DECISION", { teamId: decision.teamId })
      ? [{ key: "replace", label: "Supersede", icon: Replace, onSelect: open("replace", decision) }] : []),
    ...(decision.status && (manager || (decision.status === "PROPOSED" && user && decision.createdById === user.id))
      ? [{ key: "delete", label: decision.status === "PROPOSED" ? "Delete proposal" : "Delete decision", icon: Trash2, danger: true, onSelect: open("delete", decision) }] : []),
  ];

  const dialogs = <>
    {dialog ? <DialogLayer>
      {dialog.kind === "remind" ? <RemindMeDialog workspaceId={workspaceId} target={{ decisionId: dialog.decision.id }} onClose={close} />
        : <ChangeDialog workspaceId={workspaceId} kind={dialog.kind} decision={dialog.decision} onClose={close} onDeleted={() => { setDialog(null); say("Decision deleted."); }} />}
    </DialogLayer> : null}
    {saveDialog}
    {notice}
  </>;
  return { actions, dialogs };
}

// Replacing and deleting name the version they change, so the record is read first.
function ChangeDialog({ workspaceId, kind, decision, onClose, onDeleted }: { workspaceId: string; kind: "replace" | "delete"; decision: DecisionRow; onClose: () => void; onDeleted: () => void }) {
  const record = useDecisionDetail(workspaceId, decision.id);
  if (!record.data) {
    return <Modal title={nameOf(decision)} onClose={onClose}>
      {record.error ? <ErrorState title="Could not load this decision" description="Please try again in a moment." onRetry={() => void record.refetch()} retrying={record.isFetching} /> : <LoadingState label="Loading decision…" />}
    </Modal>;
  }
  const { id, question, version, status } = record.data;
  return kind === "delete"
    ? <DeleteDecisionDialog workspaceId={workspaceId} decision={{ id, question, version, status }} onClose={onClose} onDeleted={onDeleted} />
    : <SupersedeDecisionDialog workspaceId={workspaceId} oldDecision={{ id, question, version }} onClose={onClose} />;
}
