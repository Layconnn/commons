"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { PremiseDraft } from "@repo/validators/premise";

import { Button } from "@/components/ui/Button";
import { premiseNumber } from "@/lib/premises/name";
import { answerText, premiseDayOrMonthText, premiseDayText } from "@/lib/premises/words";
import { trpc } from "@/lib/trpc/api-client";
import { useFocusNext } from "../writing/focus";
import { fieldClasses, problemText, SourceButton, SourceLink, useRefreshCurator } from "./shared";

// One fact to read: everything that becomes public, the quotes behind it, and
// the source to compare them with (Public Premises FR-27). Publish sends the
// text that was on screen when it was opened, so nobody publishes words they
// did not read.

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section className="min-w-0">
    <h4 className="m-0 text-sm font-semibold text-text-primary">{title}</h4>
    <div className="mt-1.5 max-w-[72ch] text-base leading-relaxed text-text-secondary">{children}</div>
  </section>;
}

export function answerLine(draft: Pick<PremiseDraft, "answer" | "changedOn" | "seenOn" | "until">): string {
  if (draft.answer === "HOLDS") return draft.until ? `${answerText("HOLDS")}, until ${premiseDayText(draft.until)}` : answerText("HOLDS");
  if (draft.changedOn) return `${answerText("NO_LONGER")} since ${premiseDayText(draft.changedOn)}`;
  return draft.seenOn ? `${answerText("NO_LONGER")}, seen on ${premiseDayText(draft.seenOn)}` : answerText("NO_LONGER");
}

export function DraftReader({ draft, onDone }: { draft: PremiseDraft; onDone: (message: string) => void }) {
  const noteId = useId();
  const code = premiseNumber(draft.number);
  // The text being read. A new one may arrive live while this is open.
  const [read, setRead] = useState(draft.contentHash);
  const [note, setNote] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const focusNext = useFocusNext();
  const refresh = useRefreshCurator();
  const publish = trpc.premiseCurator.publish.useMutation({
    onSuccess: async () => { onDone(draft.published ? `The new text of ${code} is published.` : `${code} is published.`); await refresh(); },
    onError: () => { void refresh(); },
  });
  const sendBack = trpc.premiseCurator.sendBack.useMutation({ onSuccess: async () => { onDone(`${code} is sent back. It waits here until its text changes.`); await refresh(); } });
  const busy = publish.isPending || sendBack.isPending;
  const newer = draft.contentHash !== read;
  const error = problemText(publish.error, `Could not publish ${code}. Try again.`) ?? problemText(sendBack.error, `Could not send ${code} back. Try again.`);

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!note?.trim()) { setEmpty(true); focusNext(noteId); return; }
    publish.reset();
    sendBack.mutate({ number: draft.number, note: note.trim() });
  };

  return <div className="min-w-0 border-t border-border px-4 pb-5 pt-5 sm:px-6">
    {newer ? <div role="alert" className="mb-5 border-l-4 border-attention bg-attention-soft px-4 py-3 text-sm text-text-primary">
      <p><strong className="font-semibold">This text changed while it was open.</strong> Read it again before you publish it.</p>
      <Button size="sm" className="mt-2" onClick={() => { publish.reset(); setRead(draft.contentHash); }}>I have read the new text</Button>
    </div> : null}
    {draft.published ? <p className="mb-5 max-w-[72ch] text-sm text-text-secondary">{code} is public already, with its earlier text. This one is different in: {draft.changed.join(", ")}. The answer does not change.</p> : null}
    {draft.sentBack ? <p className="mb-5 max-w-[72ch] text-sm text-text-secondary"><strong className="font-semibold text-text-primary">Sent back on {premiseDayText(draft.sentBack.on)}:</strong> {draft.sentBack.note}</p> : null}

    <div className="grid min-w-0 gap-8 lg:grid-cols-2 lg:gap-12">
      <div className="flex min-w-0 flex-col gap-5">
        <Part title="What people will read"><p className="text-text-primary">{draft.answer === "HOLDS" ? draft.statement : draft.notice}.</p><p>{answerLine(draft)}.</p></Part>
        <Part title="Why it matters">{draft.why}</Part>
        {draft.holdsWhen ? <Part title="When it still holds">{draft.holdsWhen}</Part> : null}
        <Part title="If you relied on it">{draft.ifYouReliedOnIt}</Part>
        {draft.instead ? <Part title="What the project suggests instead">{draft.instead}</Part> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-5">
        <Part title="What the source says">
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {draft.evidence.map((item) => <li key={`${item.url} ${item.quote}`} className="min-w-0 border-l-2 border-border pl-3.5">
              <blockquote className="m-0 wrap-anywhere text-text-primary">“{item.quote}”</blockquote>
              <p className="mt-1 text-sm"><SourceLink href={item.url}>{item.url.replace(/^https:\/\//, "")}</SourceLink></p>
            </li>)}
          </ul>
        </Part>
        <Part title="What happened">
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {draft.history.map((item) => <li key={`${item.on} ${item.text}`}><span className="font-semibold text-text-primary">{premiseDayOrMonthText(item.on)}.</span> {item.text} <SourceLink href={item.sourceUrl}>Source<span className="sr-only"> for {premiseDayOrMonthText(item.on)}</span></SourceLink></li>)}
          </ul>
        </Part>
      </div>
    </div>

    <div className="mt-7 border-t border-border pt-5">
      {error ? <p role="alert" className="mb-3 text-sm text-danger">{error}</p> : null}
      {note === null ? <>
        <div className="flex flex-wrap items-center gap-2.5">
          <SourceButton href={draft.sourceUrl}>Open the source</SourceButton>
          <span className="hidden flex-1 sm:block" />
          <Button id={`${noteId}-open`} disabled={busy} onClick={() => { setNote(""); focusNext(noteId); }}>Send back<span className="sr-only"> {code}</span></Button>
          {draft.blocked ? null : <Button variant="primary" disabled={busy || newer} onClick={() => { sendBack.reset(); publish.mutate({ number: draft.number, contentHash: read }); }}>{publish.isPending ? "Publishing..." : draft.published ? "Publish the new text" : `Publish ${code}`}</Button>}
        </div>
        <p className="mt-3 max-w-[72ch] text-sm text-text-muted">{draft.blocked ?? "Compare the quotes with the source first. Publishing is public at once, and a published fact cannot be withdrawn."}</p>
      </> : <form onSubmit={send} noValidate aria-label={`Send ${code} back`} className="max-w-[72ch]">
        <label htmlFor={noteId} className="text-sm font-semibold text-text-primary">What should change?</label>
        <textarea id={noteId} rows={3} maxLength={1000} value={note} aria-required="true" aria-invalid={empty || undefined} aria-describedby={empty ? `${noteId}-problem` : undefined} onChange={(event) => { setEmpty(false); setNote(event.target.value); }} className={fieldClasses} />
        {empty ? <p id={`${noteId}-problem`} role="alert" className="mt-1 text-sm text-danger">Say what should change.</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy}>{sendBack.isPending ? "Sending..." : "Send back"}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => { setNote(null); setEmpty(false); focusNext(`${noteId}-open`); }}>Cancel</Button>
        </div>
      </form>}
    </div>
  </div>;
}
