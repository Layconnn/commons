"use client";

import Link from "next/link";
import { History } from "lucide-react";

import type { AutomationRunView } from "@repo/validators/automation";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { StatusPill, TableFrame, tableClasses, type StatusTone } from "@/components/ui/Canopy";
import { EMPTY_COPY, TRIGGER_LABELS } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

// A rule's log (work FRD, F15.3, FR-68): its last 100 runs of the last 30
// days, newest first, with the time, the event, the subject (a task key
// links to the task), the outcome in words and the reason. Live:
// automation.changed refetches automation.runs, so a run shows up while
// the log is open.

export const OUTCOME_LABELS: Record<AutomationRunView["outcome"], string> = { DONE: "Done", SKIPPED: "Skipped", FAILED: "Failed" };
const OUTCOME_TONES: Record<AutomationRunView["outcome"], StatusTone> = { DONE: "decided", SKIPPED: "neutral", FAILED: "attention" };
const KEY = /^[A-Z][A-Z0-9]{1,4}-\d+$/;

const timeFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function RuleLog({ workspaceId, automationId, ruleName }: { workspaceId: string; automationId: string; ruleName: string }) {
  const runs = trpc.automation.runs.useQuery({ workspaceId, automationId });

  if (runs.isLoading) return <LoadingState label="Loading the log…" />;
  if (runs.error) return <ErrorState title="The log didn't load" description={runs.error.message} onRetry={() => void runs.refetch()} retrying={runs.isFetching} />;
  const list = runs.data ?? [];
  if (!list.length) {
    return <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed border-border px-6 py-10 text-center">
      <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-surface-subtle text-text-muted"><History size={18} /></span>
      <p className="m-0 text-sm text-text-secondary">{EMPTY_COPY.ruleLog}</p>
    </div>;
  }

  return <div className="flex min-w-0 flex-col gap-2">
    <p className="m-0 text-xs text-text-muted">{list.length === 100 ? "The last 100 runs" : `${list.length} ${list.length === 1 ? "run" : "runs"}`} in the last 30 days.</p>
    <div className="overflow-hidden rounded-[12px] border border-border-subtle">
      <TableFrame label={`Runs of ${ruleName}`}>
        <table className={`${tableClasses.table} min-w-[36rem]`}>
          <caption className="sr-only">Runs of {ruleName}, newest first</caption>
          <thead className="bg-surface-subtle">
            <tr>
              <th scope="col" className={tableClasses.th}>Time</th>
              <th scope="col" className={tableClasses.th}>Event</th>
              <th scope="col" className={tableClasses.th}>Subject</th>
              <th scope="col" className={tableClasses.th}>Outcome</th>
              <th scope="col" className={tableClasses.th}>Reason</th>
            </tr>
          </thead>
          <tbody>
            {list.map((run) => <tr key={run.id} className={tableClasses.row}>
              <td className={`${tableClasses.td} whitespace-nowrap text-text-secondary`}><time dateTime={new Date(run.at).toISOString()}>{timeFormat.format(new Date(run.at))}</time></td>
              <td className={`${tableClasses.td} text-text-secondary`}>{sentence(TRIGGER_LABELS[run.trigger])}</td>
              <td className={`${tableClasses.td} whitespace-nowrap font-medium`}>
                {KEY.test(run.subjectLabel)
                  ? <Link href={`/workspace/${workspaceId}/tasks/${run.subjectLabel}`} className="text-text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{run.subjectLabel}</Link>
                  : <span className="text-text-primary">{run.subjectLabel}</span>}
              </td>
              <td className={tableClasses.td}><StatusPill tone={OUTCOME_TONES[run.outcome]}>{OUTCOME_LABELS[run.outcome]}</StatusPill></td>
              <td className={`${tableClasses.td} min-w-[12rem] break-words text-text-secondary`}>{run.detail ?? "—"}</td>
            </tr>)}
          </tbody>
        </table>
      </TableFrame>
    </div>
  </div>;
}
