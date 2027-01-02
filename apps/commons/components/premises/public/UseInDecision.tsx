"use client";

import type { PremiseAnswer, PremiseUseTarget } from "@repo/validators/premise";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { PageIntro } from "@/components/ui/PageIntro";
import { premiseNumber, premisePath } from "@/lib/premises/name";
import { trpc } from "@/lib/trpc/api-client";

// "Use in a decision" (Public Premises FR-7): the person's own open decisions in
// workspaces where they can edit. Choosing one adds the fact to it as a reason.
// Nothing reopens in the first release, so a decided one is linked only (FR-31).

type Fact = { number: number; statement: string; answer: PremiseAnswer; standing: string };

export function UseInDecision({ fact }: { fact: Fact }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [query, setQuery] = useState("");
  const wanted = useDeferredValue(query.trim());
  const targets = trpc.premise.useTargets.useInfiniteQuery({ query: wanted || undefined }, { getNextPageParam: (page) => page.nextCursor ?? undefined, retry: false, placeholderData: (previous) => previous });
  const link = trpc.decision.linkPremise.useMutation();
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const code = premiseNumber(fact.number);
  const items = targets.data?.pages.flatMap((page) => page.items) ?? [];

  // The button's name starts with the words on it, so it can be asked for by voice.
  const words = (item: PremiseUseTarget) => (chosen === item.decisionId ? "Adding..." : "Add as a reason");

  const add = async ({ workspaceId, decisionId, status }: PremiseUseTarget) => {
    setChosen(decisionId);
    setProblem(null);
    try {
      // The version as it is now: the list may be older than the decision.
      const { version } = await utils.decision.getById.fetch({ workspaceId, decisionId }, { staleTime: 0 });
      await link.mutateAsync({ workspaceId, decisionId, expectedVersion: version, number: fact.number, text: fact.statement, ...(status === "DECIDED" && fact.answer === "NO_LONGER" ? { reopen: false } : {}) });
      router.push(`/workspace/${workspaceId}/decisions/${decisionId}`);
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : "That didn't save. Please try again.");
      setChosen(null);
    }
  };

  return <div className="w-full max-w-none">
    <PageIntro title={`Use ${code} in a decision`} meta={<Link href={premisePath(fact.number)} className="underline underline-offset-4">Read {code}</Link>}>
      <p className="mt-4 max-w-[62ch] text-base text-text-secondary">&ldquo;{fact.statement}&rdquo;. {fact.standing} It is added to the decision as a reason, with its number and source.</p>
    </PageIntro>
    <label className="mt-8 block max-w-xl">
      <span className="mb-2 block text-sm font-semibold">Find one of your decisions</span>
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={100} className="min-h-11 w-full rounded-sm border border-control-border bg-surface px-3 text-base" />
    </label>
    {problem ? <div className="mt-6"><ErrorState title={`${code} was not added`} description={problem} /></div> : null}
    <div className="mt-6">
      {targets.isPending ? <LoadingState label="Loading your decisions..." />
        : targets.isError ? <ErrorState title="We couldn't load your decisions." onRetry={() => void targets.refetch()} retrying={targets.isRefetching} />
          : items.length ? <ul aria-label="Your open decisions" className="m-0 list-none border-b border-border p-0">
            {items.map((item) => <li key={item.decisionId} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border py-4">
              <div className="min-w-0 flex-[1_1_18rem]">
                <p className="text-base font-semibold wrap-anywhere">{item.question}</p>
                <p className="mt-0.5 text-sm text-text-muted">{item.status === "PROPOSED" ? "Proposal" : "Decided"} in {item.workspaceName}</p>
              </div>
              <Button onClick={() => void add(item)} disabled={chosen !== null} aria-label={`${words(item)}: ${item.question}`}>{words(item)}</Button>
            </li>)}
          </ul>
            : <EmptyState title={wanted ? "No decision of yours matches" : "You have no open decisions"} description={wanted ? "Try fewer words." : "Decisions that you propose or own appear here until they are replaced."} />}
      {targets.hasNextPage ? <Button className="mt-5" onClick={() => void targets.fetchNextPage()} disabled={targets.isFetchingNextPage}>{targets.isFetchingNextPage ? "Loading..." : "Show more"}</Button> : null}
    </div>
  </div>;
}
