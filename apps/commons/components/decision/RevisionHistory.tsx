"use client";

import { useState } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { useDecisionRevisions } from "@/hooks/useDecision";
import { DecisionDate, DecisionDay, DecisionStatus } from "./decisionUI";
import { linkAction, rows } from "./recordStyles";
import { revisionChanges, revisionEntries } from "./revisionContent";

// Every revision, newest first, each with the content recorded at that moment.
// They load oldest first, so they stay in that order until all are here.
// A long history opens on its latest changes (arch redesign TDD, "Decision
// record"): "See every change" shows the rest.
const LATEST = 3;

type Revision = NonNullable<ReturnType<typeof useDecisionRevisions>["data"]>["pages"][number]["items"][number];

function actionWords(revision: Pick<Revision, "action" | "status">) {
  switch (revision.action) {
    case "CREATE": return "Proposal created";
    case "EDIT": return "Proposal edited";
    case "FINALIZE": return "Decision finalized";
    case "SUPERSEDE": return revision.status === "SUPERSEDED" ? "Decision superseded" : "Linked as replacement";
    default: return "Decision deleted";
  }
}

export function RevisionHistory({ workspaceId, decisionId }: { workspaceId: string; decisionId: string }) {
  const revisions = useDecisionRevisions(workspaceId, decisionId);
  const [all, setAll] = useState(false);
  const denied = ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(revisions.error?.data?.code ?? "");
  if (denied) return <ErrorState title="Decision history unavailable" description="Access to this decision may have changed." />;
  const items = revisions.data?.pages.flatMap((page) => page.items) ?? [];
  // With more to load, the latest are not here yet, so what is here all shows.
  const long = items.length > LATEST && !revisions.hasNextPage;
  const from = long && !all ? items.length - LATEST : 0;
  const shown = items.map((revision, index) => ({ revision, previous: items[index - 1] })).slice(from);
  if (!revisions.hasNextPage) shown.reverse();
  return <section aria-labelledby="revision-heading" className="min-w-0">
    <h3 id="revision-heading" className="sr-only">Revision history</h3>
    {revisions.isLoading && !revisions.data ? <div className="py-4"><LoadingState label="Loading history..." /></div> : null}
    {revisions.error && !revisions.data ? <div className="py-4"><ErrorState title="Could not load history" onRetry={() => void revisions.refetch()} retrying={revisions.isFetching} /></div> : null}
    {revisions.error && revisions.data ? <div className="py-4"><ErrorState title={revisions.isFetchNextPageError ? "Could not load more history" : "Could not refresh history"} onRetry={() => void (revisions.isFetchNextPageError ? revisions.fetchNextPage() : revisions.refetch())} retrying={revisions.isFetching} /></div> : null}
    {!revisions.isLoading && !revisions.error && !items.length ? <div className="py-4"><EmptyState title="No revisions available" /></div> : null}
    {items.length ? <ol className={rows}>{shown.map(({ revision, previous }) => {
      const changes = revisionChanges(previous, revision);
      return <li key={revision.id} className="min-w-0 py-2.5 text-sm text-text-secondary">
        <p className="text-base font-semibold leading-[1.5] text-text-primary"><DecisionDay value={revision.createdAt} /></p>
        <h4 className="text-base font-normal leading-[1.5] text-text-primary">{actionWords(revision)}</h4>
        <p className="text-xs">Version {revision.version} · {revision.actorLabel} · <DecisionDate value={revision.createdAt} /></p>
        {changes.length ? <p className="mt-1 text-xs">Changed: {changes.join(", ")}</p> : null}
        {revision.reason ? <p className="mt-2 whitespace-pre-wrap wrap-anywhere">Reason: {revision.reason}</p> : null}
        {revision.overrideReason ? <p className="mt-2 whitespace-pre-wrap wrap-anywhere">Finalized before the review rule was met. Reason: {revision.overrideReason}</p> : null}
        <details><summary className={`${linkAction} cursor-pointer`}>Recorded content</summary>
          <dl className="mt-2 space-y-3 border-l-2 border-border pl-3"><div><dt className="font-semibold text-text-primary">Recorded status</dt><dd className="mt-1"><DecisionStatus status={revision.status} /></dd></div>{revisionEntries(revision).map((entry) => <div key={entry.label}><dt className="font-semibold text-text-primary">{entry.label}</dt><dd className="whitespace-pre-wrap wrap-anywhere">{entry.value}</dd></div>)}<div><dt className="font-semibold text-text-primary">Files</dt><dd className="wrap-anywhere">{revision.fileNames?.length ? revision.fileNames.join(", ") : "None"}</dd></div></dl>
        </details>
      </li>;
    })}</ol> : null}
    {long ? <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={`${linkAction} mt-1`}>{all ? "Show the latest changes" : `See every change (${items.length})`}</button> : null}
    {revisions.hasNextPage ? <Button variant="secondary" size="sm" className="mt-4" disabled={revisions.isFetchingNextPage} onClick={() => void revisions.fetchNextPage()}>{revisions.isFetchingNextPage ? "Loading..." : "Load more history"}</Button> : null}
  </section>;
}
