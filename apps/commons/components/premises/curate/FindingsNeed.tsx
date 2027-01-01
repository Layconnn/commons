import type { PremiseFindingRow } from "@repo/validators/premise";

import { ButtonLink } from "@/components/ui/Button";
import { premiseNumber } from "@/lib/premises/name";

// On a curator's Home: what a daily check found and a person must look at
// (Public Premises FR-18). Nobody else's Home has the data.
export function FindingsNeed({ findings }: { findings: PremiseFindingRow[] | undefined }) {
  if (!findings?.length) return null;
  return <ul aria-label="Public facts to confirm" className="m-0 mb-3.5 flex list-none flex-col gap-3.5 p-0">
    {findings.map((finding) => <li key={finding.id} className="flex min-w-0 flex-wrap items-center gap-3.5 rounded-sm border border-border bg-surface px-5 py-4">
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className="text-sm text-text-muted">A check found a change in a public fact</p>
        <h3 className="m-0 mt-1 font-semibold text-text-primary wrap-anywhere">{premiseNumber(finding.number)} · {finding.statement}</h3>
      </div>
      <ButtonLink href={`/premises/curate/${finding.id}`}>Look at it<span className="sr-only">: {finding.statement}</span></ButtonLink>
    </li>)}
  </ul>;
}
