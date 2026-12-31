"use client";

import { useState } from "react";

import { ErrorState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { DecisionPicker } from "@/components/work/tasks/DecisionPicker";
import { EMPTY_COPY } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { DecisionCard, TaskSourceLine } from "./WhyChainView";

// The Why panel on a task (work FRD, F3.2, FR-56): the decision it serves
// and where that came from, then the task's own source; "Choose decision"
// without one. Live: why.forTask follows task.changed (i), github.changed
// (i) and every decision notice (lib/live/rules.ts), so a teammate's change
// to the task or its decision shows here without a reload.
export type WhyPanelProps = { workspaceId: string; taskId: string };

function ChooseDecision({ workspaceId, taskId }: WhyPanelProps) {
  const utils = trpc.useUtils();
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = trpc.task.update.useMutation({
    onSettled: () => Promise.allSettled([
      utils.why.forTask.invalidate({ workspaceId, taskId }),
      utils.task.get.invalidate({ workspaceId }),
      utils.task.history.invalidate({ workspaceId, taskId }),
    ]),
  });
  const choose = async (decisionId: string | null) => {
    if (!decisionId) return;
    setError(null);
    try {
      await update.mutateAsync({ workspaceId, taskId, decisionId });
      setChoosing(false);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "Could not link the decision. Try again.");
    }
  };
  return <div className="rounded-xl border border-dashed border-border px-4 py-4 sm:px-5">
    <p className="m-0 text-sm leading-6 text-text-secondary">{EMPTY_COPY.noDecision}</p>
    {choosing ? <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <DecisionPicker workspaceId={workspaceId} value={null} onChange={(decisionId) => void choose(decisionId)} label="Which decision does this serve?" disabled={update.isPending} />
      </div>
      <Button size="sm" variant="ghost" onClick={() => { setChoosing(false); setError(null); }}>Cancel</Button>
    </div> : <Button className="mt-3" size="sm" onClick={() => setChoosing(true)}>Choose decision</Button>}
    {error ? <p role="alert" className="m-0 mt-2 text-sm text-danger">{error}</p> : null}
  </div>;
}

export function WhyPanel({ workspaceId, taskId }: WhyPanelProps) {
  const why = trpc.why.forTask.useQuery({ workspaceId, taskId }, { retry: false, staleTime: 15_000 });
  const code = why.error?.data?.code;
  // Not built on this server yet, or the task is gone: the page says so.
  if (code === "SERVICE_UNAVAILABLE" || code === "NOT_FOUND" || code === "FORBIDDEN") return null;
  const chain = why.data;
  return <section aria-labelledby="task-why-heading" aria-busy={why.isPending || undefined} className="min-w-0">
    <h2 id="task-why-heading" className="mb-2 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Why is this here?</h2>
    {why.isPending ? <div aria-hidden="true" className="h-36 animate-pulse rounded-xl border border-border-subtle bg-surface-subtle" />
      : !chain ? <ErrorState title="Could not load why this task is here" description="Please try again in a moment." onRetry={() => void why.refetch()} retrying={why.isFetching} />
        : <div className="flex min-w-0 flex-col gap-4">
          {chain.decision ? <DecisionCard workspaceId={workspaceId} decision={chain.decision} source={chain.decisionSource} /> : <ChooseDecision workspaceId={workspaceId} taskId={taskId} />}
          {chain.taskSource ? <dl className="m-0 min-w-0 px-1"><TaskSourceLine workspaceId={workspaceId} source={chain.taskSource} /></dl> : null}
        </div>}
  </section>;
}
