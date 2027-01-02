"use client";

import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import type { PremiseImportResult } from "@repo/validators/premise";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { PageIntro } from "@/components/ui/PageIntro";
import { premiseNumber } from "@/lib/premises/name";
import { CHECKS_LIVE } from "@/lib/premises/release";
import { premiseDayText } from "@/lib/premises/words";
import { trpc } from "@/lib/trpc/api-client";
import { Drafts } from "./Drafts";
import { Published } from "./Published";
import { problemText, useGate, useRefreshCurator } from "./shared";
import { TwoStepNeeded } from "./TwoStepNeeded";

// The curator's screen (Public Premises FR-17 to FR-28, FR-72): what a check
// found, the facts to read, and what is public. Live: every query here follows
// premise.curator (lib/live/rules.ts).

export function importWords({ added, updated, skipped }: PremiseImportResult): string {
  const facts = (count: number) => `${count} ${count === 1 ? "draft" : "drafts"}`;
  const said = [added ? `${facts(added)} added.` : null, updated ? `${facts(updated)} updated.` : null].filter(Boolean);
  const left = skipped.length ? ` ${skipped.map(premiseNumber).join(", ")} left out: a new statement needs a new number.` : "";
  return `${said.length ? `${said.join(" ")} Nothing was published.` : "There is nothing new in the files."}${left}`;
}

const sectionTitle = "type-section-title m-0 rounded-sm text-text-primary";

export function CuratorPage() {
  const [message, setMessage] = useState("");
  const refresh = useRefreshCurator();
  const queue = trpc.premiseCurator.queue.useQuery();
  const drafts = trpc.premiseCurator.drafts.useQuery();
  const published = trpc.premiseCurator.published.useQuery();
  const bring = trpc.premiseCurator.importDrafts.useMutation({ onSuccess: async (result) => { setMessage(importWords(result)); await refresh(); } });
  const gate = useGate(queue.error ?? drafts.error ?? published.error);
  if (gate) return <TwoStepNeeded />;

  const retry = (query: { refetch: () => unknown; isFetching: boolean }) => ({ onRetry: () => void query.refetch(), retrying: query.isFetching });
  return <div className="min-w-0">
    <PageIntro eyebrow="Public Premises" title="Facts to publish"
      meta={queue.data ? <span>{queue.data.drafts} {queue.data.drafts === 1 ? "draft" : "drafts"} · {queue.data.published} published</span> : null}
      actions={<Button disabled={bring.isPending} onClick={() => bring.mutate()}>{bring.isPending ? "Importing..." : "Import drafts"}</Button>} />
    {/* Always here, so a screen reader hears what it says. */}
    <p role="status" className={message ? "mt-5 border-l-4 border-success bg-callout px-4 py-3 text-sm text-text-primary" : "sr-only"}>{message}</p>
    {bring.error ? <p role="alert" className="mt-5 text-sm text-danger">{problemText(bring.error, "Could not import the drafts. Try again.")}</p> : null}

    <section aria-labelledby="findings-heading" className="min-w-0 pt-9">
      <h2 id="findings-heading" className={sectionTitle}>Changes to confirm{queue.data?.findings.length ? ` (${queue.data.findings.length})` : ""}</h2>
      {queue.isLoading ? <div className="mt-3"><LoadingState label="Loading what the checks found" /></div> : null}
      {queue.error ? <div className="mt-3"><ErrorState title="Could not load what the checks found" {...retry(queue)} /></div> : null}
      {queue.data && !queue.data.findings.length ? <p className="mt-2 text-base text-text-secondary">{CHECKS_LIVE ? "Nothing to confirm." : "Nothing to confirm. Daily checks have not started yet."}</p> : null}
      {queue.data?.findings.length ? <div className="mt-4"><DataTable
        label="Changes to confirm"
        rows={queue.data.findings}
        rowKey={(finding) => finding.id}
        rowName={(finding) => finding.statement}
        columns={[
          { key: "fact", header: "Fact", cell: (finding) => <RowTitle><RowLink href={`/premises/curate/${finding.id}`}>{finding.statement}</RowLink></RowTitle> },
          { key: "number", header: "Number", width: "w-24", from: "sm", cell: (finding) => premiseNumber(finding.number) },
          { key: "found", header: "Found on", width: "w-44", from: "md", cell: (finding) => premiseDayText(new Date(finding.createdAt)) },
        ]}
        button={(finding) => ({ key: "look", label: "Look at it", icon: ArrowUpRight, href: `/premises/curate/${finding.id}` })}
      /></div> : null}
    </section>

    <section aria-labelledby="drafts-heading" className="min-w-0 pt-10">
      <h2 id="drafts-heading" tabIndex={-1} className={sectionTitle}>Drafts to read</h2>
      <p className="mt-2 max-w-[72ch] text-base text-text-secondary">Open a fact, compare its quotes with the source, then publish it or send it back. Nobody else sees a draft.</p>
      {drafts.isLoading ? <div className="mt-3"><LoadingState label="Loading the drafts" /></div> : null}
      {drafts.error ? <div className="mt-3"><ErrorState title="Could not load the drafts" {...retry(drafts)} /></div> : null}
      {drafts.data && !drafts.data.length ? <p className="mt-4 text-base text-text-secondary">{published.data?.length ? "There is nothing left to read." : "There are no drafts yet. “Import drafts” brings them in and publishes nothing."}</p> : null}
      {drafts.data?.length ? <Drafts drafts={drafts.data} onMessage={setMessage} /> : null}
    </section>

    <section aria-labelledby="published-heading" className="min-w-0 pt-10">
      <h2 id="published-heading" className={sectionTitle}>Published</h2>
      {published.isLoading ? <div className="mt-3"><LoadingState label="Loading what is published" /></div> : null}
      {published.error ? <div className="mt-3"><ErrorState title="Could not load what is published" {...retry(published)} /></div> : null}
      {published.data && !published.data.length ? <p className="mt-2 text-base text-text-secondary">Nothing is published yet.</p> : null}
      {published.data?.length ? <Published premises={published.data} onMessage={setMessage} /> : null}
    </section>
  </div>;
}
