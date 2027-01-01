import { Link2 } from "lucide-react";

import type { ReasonPremise } from "@repo/validators/premise";
import { answerWords } from "@/components/premises/writing/LinkPremise";
import { premiseCode } from "@/components/premises/writing/words";

// What a linked reason on a record rests on (Public Premises FR-29, FR-30):
// the premise's number, what it says now and its source. Row A7 makes the
// number a link to the premise's public page. `brief` leaves out the number and
// the answer, for under the bridge, which has just said both.
export function ReasonPremiseLine({ premise, onUnlink, pending = false, brief = false }: { premise: ReasonPremise; onUnlink?: () => void; pending?: boolean; brief?: boolean }) {
  const code = premiseCode(premise.number);
  return <p className="mt-1 min-w-0 wrap-anywhere text-xs leading-5 text-text-secondary">
    <Link2 size={12} aria-hidden="true" className="mr-1.5 inline align-[-2px]" />
    <span>{brief ? "" : `${code} · ${answerWords(premise)} · `}Source: {premise.sourceUrl.startsWith("https://")
      ? <a href={premise.sourceUrl} target="_blank" rel="noopener noreferrer" className="rounded-sm text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">{premise.sourceName}<span className="sr-only"> (opens in a new tab)</span></a>
      : premise.sourceName}</span>
    {onUnlink ? <button type="button" disabled={pending} onClick={onUnlink} className="ml-2 inline-flex min-h-8 items-center rounded-sm underline decoration-1 underline-offset-4 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60 max-sm:min-h-11">Unlink<span className="sr-only"> {code}</span></button> : null}
  </p>;
}
