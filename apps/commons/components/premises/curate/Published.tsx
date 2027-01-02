"use client";

import { ArrowUpRight, Bell, BellOff, ExternalLink, PencilLine, RefreshCw, Undo2 } from "lucide-react";
import { useState } from "react";
import type { CuratedPremise } from "@repo/validators/premise";

import { ActionModal } from "@/components/common/ActionModal";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { premiseNumber, premisePath } from "@/lib/premises/name";
import { premiseDayText } from "@/lib/premises/words";
import { trpc } from "@/lib/trpc/api-client";
import { ChangeDialog } from "./ChangeDialog";
import { CorrectDialog, UndoDialog, undoUntil, untilWords } from "./LastChange";
import { AnswerPill, problemText, useIsAhead, useRefreshCurator } from "./shared";

// More than one in five "Not about this": the words match too much (TDD, "For the curator").
export const wordsNeedALook = (notices: CuratedPremise["notices"]) => notices !== null && notices.notAbout / notices.answered > 0.2;

const answered = ({ notices }: CuratedPremise) => notices ? `${notices.answered} notices answered, ${notices.notAbout} “Not about this”` : "Fewer than 10 notices answered";

export function Published({ premises, onMessage }: { premises: CuratedPremise[]; onMessage: (message: string) => void }) {
  const [dialog, setDialog] = useState<{ kind: "change" | "last" | "notices"; number: number } | null>(null);
  const target = premises.find((premise) => premise.number === dialog?.number);
  const close = () => setDialog(null);
  const done = (message: string) => { close(); onMessage(message); };
  // Undo turns into Correct by itself when its 10 minutes have passed.
  const isAhead = useIsAhead(premises.map((premise) => undoUntil(premise.lastChange)));
  const undoable = (premise: CuratedPremise) => isAhead(undoUntil(premise.lastChange));
  const last = target?.lastChange;

  return <>
    {premises.some((premise) => premise.blocked) ? <p className="mt-2 max-w-[72ch] text-sm text-text-muted">An answer can go back to “Still true” only while a daily check watches it. If a fact here is wrong, switch its notices off.</p> : null}
    <div className="mt-4"><DataTable
      label="Published facts"
      rows={premises}
      rowKey={(premise) => String(premise.number)}
      rowName={(premise) => premise.statement}
      columns={[
        { key: "fact", header: "Fact", cell: (premise) => <RowTitle><RowLink href={premisePath(premise.number)}>{premise.statement}</RowLink></RowTitle> },
        { key: "number", header: "Number", width: "w-24", from: "md", cell: (premise) => premiseNumber(premise.number) },
        { key: "answer", header: "Answer", width: "w-36", from: "sm", cell: (premise) => <AnswerPill answer={premise.answer} /> },
        { key: "last", header: "Last change", width: "w-52", from: "lg", cell: (premise) => undoable(premise) && premise.lastChange ? untilWords(premise.lastChange) : premise.changedOn ? `Since ${premiseDayText(premise.changedOn)}` : "None" },
        { key: "notices", header: "Notices", width: "w-48", from: "xl", cell: (premise) => <span className="flex items-center gap-2">{premise.matchingOn ? "On" : "Off"}{wordsNeedALook(premise.notices) ? <StatusPill tone="attention">Check these words</StatusPill> : null}</span> },
        { key: "answered", header: "Answers", width: "w-60", from: "2xl", cell: answered },
      ]}
      button={(premise) => premise.blocked
        ? { key: "open", label: "Open", icon: ArrowUpRight, href: premisePath(premise.number) }
        : { key: "change", label: "Change answer", icon: PencilLine, onSelect: () => setDialog({ kind: "change", number: premise.number }) }}
      actions={(premise) => [
        ...(premise.blocked ? [] : [{ key: "open", label: "Open the public page", icon: ArrowUpRight, href: premisePath(premise.number) }]),
        ...(premise.sourceUrl.startsWith("https://") ? [{ key: "source", label: "Open the source", icon: ExternalLink, href: premise.sourceUrl, external: true }] : []),
        ...(premise.lastChange ? [undoable(premise)
          ? { key: "undo", label: "Undo the last change", icon: Undo2, onSelect: () => setDialog({ kind: "last", number: premise.number }) }
          : { key: "correct", label: "Correct the last change", icon: RefreshCw, onSelect: () => setDialog({ kind: "last", number: premise.number }) }] : []),
        { key: "notices", label: premise.matchingOn ? "Turn notices off" : "Turn notices on", icon: premise.matchingOn ? BellOff : Bell, onSelect: () => setDialog({ kind: "notices", number: premise.number }) },
      ]}
    /></div>
    {target && dialog?.kind === "change" ? <ChangeDialog premise={target} onClose={close} onDone={done} /> : null}
    {target && last && dialog?.kind === "last" ? undoable(target) ? <UndoDialog change={last} onClose={close} onDone={done} /> : <CorrectDialog change={last} onClose={close} onDone={done} /> : null}
    {target && dialog?.kind === "notices" ? <NoticesDialog premise={target} onClose={close} onDone={done} /> : null}
  </>;
}

function NoticesDialog({ premise, onClose, onDone }: { premise: CuratedPremise; onClose: () => void; onDone: (message: string) => void }) {
  // What was asked for when it opened, also if another tab switches it meanwhile.
  const [on] = useState(!premise.matchingOn);
  const code = premiseNumber(premise.number);
  const refresh = useRefreshCurator();
  const save = trpc.premiseCurator.setMatching.useMutation({ onSuccess: () => onDone(`Notices for ${code} are ${on ? "on" : "off"}.`), onSettled: () => refresh() });
  return <ActionModal title={`Turn notices ${on ? "on" : "off"}?`} description={on ? `People who write about ${code} are told of it again: “${premise.statement}”.` : `Nobody who writes about ${code} is told of it any more: “${premise.statement}”. Its public page stays.`}
    confirmLabel={on ? "Turn on" : "Turn off"} busy={save.isPending} error={problemText(save.error, "Could not save this. Try again.")} onClose={onClose}
    onConfirm={() => save.mutate({ number: premise.number, on })} />;
}
