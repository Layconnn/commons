import type { PremiseFindingRow } from "@repo/validators/premise";

import { itemActions, itemLayout, itemLead, itemTitle } from "@/components/home/styles";
import { ButtonLink } from "@/components/ui/Button";
import { premiseNumber } from "@/lib/premises/name";

// On a curator's Home: what a daily check found and a person must look at
// (Public Premises FR-18). Nobody else's Home has the data.
export function FindingsNeed({ findings }: { findings: PremiseFindingRow[] | undefined }) {
  if (!findings?.length) return null;
  return <ul aria-label="Public facts to confirm" className="m-0 list-none p-0">
    {findings.map((finding) => <li key={finding.id} className="@container min-w-0"><div className={itemLayout}>
      <div className="min-w-0">
        <p className={itemLead}>A check found a change in a public fact · {premiseNumber(finding.number)}</p>
        <h3 className={itemTitle}>{finding.statement}</h3>
      </div>
      <div className={itemActions}><ButtonLink href={`/premises/curate/${finding.id}`}>Look at it<span className="sr-only">: {finding.statement}</span></ButtonLink></div>
    </div></li>)}
  </ul>;
}
