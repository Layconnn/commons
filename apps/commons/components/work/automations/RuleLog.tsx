"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

import type { AutomationRunView } from "@repo/validators/automation";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DataTable } from "@/components/ui/DataTable";
import { EMPTY_COPY, TRIGGER_LABELS } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

// A rule's log (work FRD, F15.3, FR-68): its last 100 runs of the last 30
// days, newest first, with the time, the event, the subject (a task key
// links to the task), the outcome in words and the reason. Live:
// automation.changed refetches automation.runs, so a run shows up while
// the log is open.

export const OUTCOME_LABELS: Record<AutomationRunView["outcome"], string> = { DONE: "Done", SKIPPED: "Skipped", FAILED: "Failed" };
const KEY = /^[A-Z][A-Z0-9]{1,4}-\d+$/;

const timeFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function RuleLog({ workspaceId, automationId, ruleName }: { workspaceId: string; automationId: string; ruleName: string }) {
  const runs = trpc.automation.runs.useQuery({ workspaceId, automationId });

  if (runs.isLoading) return <LoadingState label="Loading the log…" />;
  if (runs.error) return <ErrorState title="The log didn't load" description={runs.error.message} onRetry={() => void runs.refetch()} retrying={runs.isFetching} />;
  const list = runs.data ?? [];
  if (!list.length) {
    return <div className="border-y border-border py-8">
      <p className="m-0 text-text-secondary">{EMPTY_COPY.ruleLog}</p>
    </div>;
  }

  return <div className="flex min-w-0 flex-col gap-2">
    <p className="m-0 text-xs text-text-muted">{list.length === 100 ? "The last 100 runs" : `${list.length} ${list.length === 1 ? "run" : "runs"}`} in the last 30 days.</p>
    <DataTable
      label={`Runs of ${ruleName}`}
      rows={list}
      rowKey={(run) => run.id}
      rowName={(run) => `${run.subjectLabel}, ${timeFormat.format(new Date(run.at))}`}
      button={(run) => (KEY.test(run.subjectLabel) ? { key: "task", label: "Open task", icon: ArrowUpRight, href: `/workspace/${workspaceId}/tasks/${run.subjectLabel}` } : null)}
      columns={[
        { key: "subject", header: "Subject", cell: (run) => KEY.test(run.subjectLabel)
          ? <Link href={`/workspace/${workspaceId}/tasks/${run.subjectLabel}`} className="font-semibold underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{run.subjectLabel}</Link>
          : run.subjectLabel },
        { key: "outcome", header: "Outcome", width: "w-24", from: "sm", cell: (run) => <span className={run.outcome === "FAILED" ? "font-semibold text-attention-text" : ""}>{OUTCOME_LABELS[run.outcome]}</span> },
        { key: "time", header: "Time", width: "w-32", from: "sm", cell: (run) => <time dateTime={new Date(run.at).toISOString()}>{timeFormat.format(new Date(run.at))}</time> },
        { key: "reason", header: "Reason", width: "w-56", from: "lg", cell: (run) => run.detail ?? "None given" },
        { key: "event", header: "Event", from: "details", cell: (run) => sentence(TRIGGER_LABELS[run.trigger]) },
      ]}
    />
  </div>;
}
