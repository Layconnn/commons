"use client";

import { BookOpenCheck, ExternalLink, Undo2 } from "lucide-react";
import { useState } from "react";
import type { PremiseDraft } from "@repo/validators/premise";

import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { premiseNumber } from "@/lib/premises/name";
import { useFocusNext } from "../writing/focus";
import { answerLine, DraftReader } from "./DraftReader";
import { SendBackDialog } from "./SendBackDialog";
import { AnswerPill } from "./shared";

// The facts waiting for the curator, one read at a time. There is no way to
// publish several, nor one that is not open (FR-27).
const titleId = (number: number) => `draft-${number}`;

export function Drafts({ drafts, onMessage }: { drafts: PremiseDraft[]; onMessage: (message: string) => void }) {
  const [dialog, setDialog] = useState<{ kind: "read" | "back"; number: number } | null>(null);
  const focusNext = useFocusNext();
  const groups = [
    { title: "Ready to read", note: null, items: drafts.filter((draft) => !draft.sentBack && !draft.blocked) },
    { title: "Waiting for daily checks", note: "These are still true. They can be published once something watches them every day.", items: drafts.filter((draft) => !draft.sentBack && draft.blocked) },
    { title: "Sent back", note: "These wait for a new text.", items: drafts.filter((draft) => draft.sentBack) },
  ].filter((group) => group.items.length);
  const open = dialog ? drafts.find((draft) => draft.number === dialog.number) : undefined;

  // The fact leaves its list, so the keyboard goes on to the next one.
  const done = (message: string) => {
    const group = groups.find(({ items }) => items.some((draft) => draft.number === dialog?.number))?.items ?? [];
    const index = group.findIndex((draft) => draft.number === dialog?.number);
    const next = group[index + 1] ?? group[index - 1];
    setDialog(null);
    onMessage(message);
    focusNext(next ? titleId(next.number) : "drafts-heading");
  };

  return <>
    {groups.map((group) => <div key={group.title} className="mt-6 min-w-0">
      <h3 className="m-0 text-base font-semibold text-text-primary">{group.title} <span className="font-normal text-text-muted">({group.items.length})</span></h3>
      {group.note ? <p className="mt-1 text-sm text-text-muted">{group.note}</p> : null}
      <div className="mt-3"><DataTable
        label={group.title}
        rows={group.items}
        rowKey={(draft) => String(draft.number)}
        rowName={(draft) => draft.statement}
        details={false}
        columns={[
          { key: "fact", header: "Fact", cell: (draft) => <RowTitle>
            <button type="button" id={titleId(draft.number)} onClick={() => setDialog({ kind: "read", number: draft.number })} className="block w-full truncate rounded-sm text-left hover:underline focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-focus-ring">{draft.statement}</button>
          </RowTitle> },
          { key: "number", header: "Number", width: "w-24", from: "md", cell: (draft) => premiseNumber(draft.number) },
          { key: "text", header: "Text", width: "w-24", from: "xl", cell: (draft) => draft.published ? "New text" : "First text" },
          { key: "answer", header: "Answer", width: "w-36", from: "sm", cell: (draft) => <AnswerPill answer={draft.answer} /> },
          { key: "since", header: "In full", width: "w-64", from: "xl", cell: answerLine },
        ]}
        button={(draft) => ({ key: "read", label: "Read", icon: BookOpenCheck, onSelect: () => setDialog({ kind: "read", number: draft.number }) })}
        actions={(draft) => [
          ...(draft.sourceUrl.startsWith("https://") ? [{ key: "source", label: "Open the source", icon: ExternalLink, href: draft.sourceUrl, external: true }] : []),
          { key: "back", label: "Send back", icon: Undo2, onSelect: () => setDialog({ kind: "back", number: draft.number }) },
        ]}
      /></div>
    </div>)}
    {open && dialog?.kind === "read" ? <DialogLayer><Modal key={open.number} size="wide" title={open.statement} description={`${premiseNumber(open.number)} · ${answerLine(open)}`} onClose={() => setDialog(null)}><DraftReader draft={open} onDone={done} /></Modal></DialogLayer> : null}
    {open && dialog?.kind === "back" ? <SendBackDialog draft={open} onClose={() => setDialog(null)} onDone={done} /> : null}
  </>;
}
