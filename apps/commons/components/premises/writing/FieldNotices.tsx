"use client";

import { PremiseNotice } from "./PremiseNotice";
import type { PremiseNotices } from "./usePremiseNotices";

// The notices under one field. Put it directly after the field, outside its label.
export function FieldNotices({ premises, fieldId }: { premises: PremiseNotices; fieldId: string }) {
  const notices = premises.noticesFor(fieldId);
  const more = premises.moreAt(fieldId);
  if (!notices.length) return null;
  return <div className="mt-2 min-w-0 space-y-2">
    {notices.map(({ entry, answer, draft }) => <PremiseNotice
      key={entry.number}
      entry={entry}
      answer={answer}
      draft={draft}
      savedDraft={premises.draftOf(entry.number)}
      onChange={() => premises.change(entry.number)}
      onAnswer={(value) => premises.answer(entry.number, value)}
      onDraft={(text) => premises.write(entry.number, text)}
    />)}
    {more ? <button type="button" aria-expanded={more.expanded} onClick={more.toggle} className="inline-flex min-h-9 items-center rounded-sm text-sm font-medium text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-sm:min-h-11">
      {more.expanded ? "Show fewer" : `${more.count} more`}<span className="sr-only"> facts that are no longer true</span>
    </button> : null}
  </div>;
}

// Says each new notice once, politely. One for the whole form, always mounted:
// a live region that arrives together with its words is often not read.
export function PremiseAnnouncer({ premises }: { premises: PremiseNotices }) {
  return <p role="status" aria-live="polite" className="sr-only">{premises.announcement}</p>;
}
