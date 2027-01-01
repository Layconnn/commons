"use client";

import Link from "next/link";

import { ErrorState } from "@/components/common/StateNotice";
import { sideTitle, waiting } from "@/components/home/styles";
import { useHomeReasons } from "@/hooks/useHome";

// "What we rely on": the reasons under the decisions in force, in every
// workspace of the member. Their state is what a person last wrote on the
// decision, and nobody checks it, so a reason that holds reads "marked as
// holding" and never "still true".

const SPAN = 266;
const PER_ROW = 20;
const MAX_ROWS = 3;
const ROW = 50;

// One pier for each reason under one beam, those that gave way last: coral,
// dropped and outlined. The sentence below says the same.
function Piers({ holding, failed }: { holding: number; failed: number }) {
  const total = holding + failed;
  const perRow = Math.min(total, PER_ROW);
  const rows = Math.ceil(total / PER_ROW);
  if (rows > MAX_ROWS) return null;
  const width = Math.min(22, (SPAN / perRow) * 0.47);
  const step = perRow > 1 ? (SPAN - 2 - width) / (perRow - 1) : 0;
  return <svg viewBox={`0 0 ${SPAN} ${rows * ROW}`} aria-hidden="true" className="mb-3.5 block w-full max-w-[306px] text-text-primary">
    {Array.from({ length: rows }, (_, row) => <rect key={row} y={row * ROW} width={SPAN} height="9" fill="currentColor" />)}
    {Array.from({ length: total }, (_, index) => {
      const gaveWay = index >= holding;
      const x = perRow > 1 ? 1 + (index % PER_ROW) * step : (SPAN - width) / 2;
      const top = Math.floor(index / PER_ROW) * ROW + 9;
      return <rect
        key={index} x={x} y={top + (gaveWay ? 6 : 0)} width={width} height="33"
        className={gaveWay ? "fill-pier-broken" : "fill-current"} stroke={gaveWay ? "currentColor" : undefined} strokeWidth={gaveWay ? 1 : undefined}
      />;
    })}
  </svg>;
}

export function holdingLine(holding: number, failed: number) {
  const total = holding + failed;
  if (total === 1) return holding ? "The one reason written down is marked as holding." : "The one reason written down is marked as no longer true.";
  if (!failed) return `All ${total} reasons are marked as holding.`;
  return `${holding} of ${total} reasons ${holding === 1 ? "is" : "are"} marked as holding.`;
}

export function ReliedOn() {
  const reasons = useHomeReasons();
  const data = reasons.data;
  return <section aria-labelledby="relied-on-heading" className="min-w-0">
    <h2 id="relied-on-heading" className={sideTitle}>What we rely on</h2>
    <div className="mt-4">
      {reasons.isLoading ? <div role="status" aria-label="Loading reasons"><span aria-hidden="true" className={`${waiting} h-12`} /><span aria-hidden="true" className={`${waiting} mt-3.5 h-5 w-4/5`} /></div> : null}
      {reasons.error ? <ErrorState title="Could not load reasons" onRetry={() => void reasons.refetch()} retrying={reasons.isFetching} /> : null}
      {data ? data.holding + data.failed ? <>
        <Piers holding={data.holding} failed={data.failed} />
        <p className="m-0">{holdingLine(data.holding, data.failed)}</p>
        {data.gaveWay.length ? <ul aria-label="Marked as no longer true" className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
          {data.gaveWay.map((reason) => <li key={reason.id} className="min-w-0 wrap-anywhere text-text-secondary">
            <span className="text-text-primary">&ldquo;{reason.text}&rdquo;</span> is marked as no longer true, in{" "}
            <Link href={`/workspace/${reason.decision.workspaceId}/decisions/${reason.decision.id}`} className="text-text-primary underline decoration-1 underline-offset-4 hover:decoration-2">{reason.decision.question}</Link>
          </li>)}
        </ul> : null}
      </> : <p className="m-0 text-text-secondary">Write down what a decision rests on, and its reasons are counted here.</p> : null}
    </div>
  </section>;
}
