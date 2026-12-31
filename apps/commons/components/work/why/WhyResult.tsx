import { CircleDot, ExternalLink, GitCommitHorizontal, GitPullRequest, SearchX } from "lucide-react";

import type { GitHubLinkView } from "@repo/validators/github";
import type { WhyChain, WhyMatch, WhyResult as WhyResultData } from "@repo/validators/why";
import { githubRefLabel } from "@/lib/work/github-urls";
import { EMPTY_COPY, linkStateLabel } from "@/lib/work/labels";

import { DecisionCard, TaskSourceLine, WhyTaskLine } from "./WhyChainView";

// The answer of a "Why is this here?" lookup (work FRD, F14.2, F14.3; FR-57,
// FR-58): each matching pull request, issue or commit in the member's
// workspaces with the task(s) it is linked to and, for each, the decision
// chain. A commit found through its pull request says so. No match: the
// FRD's copy, plus why a commit could not be followed to GitHub.

const KIND_ICONS = { PULL_REQUEST: GitPullRequest, ISSUE: CircleDot, COMMIT: GitCommitHorizontal } as const;
const KIND_WORDS = { PULL_REQUEST: "Pull request", ISSUE: "Issue", COMMIT: "Commit" } as const;

export type WhyGroup = { key: string; workspace: WhyMatch["workspace"]; link: GitHubLinkView; chains: WhyChain[] };

// One group per GitHub item per workspace: a pull request linked to three
// tasks reads as one item with three chains.
export function groupMatches(matches: WhyMatch[]): WhyGroup[] {
  const groups = new Map<string, WhyGroup>();
  for (const match of matches) {
    const { link } = match;
    const key = `${match.workspace.id}:${link.kind === "COMMIT" ? "COMMIT" : "ITEM"}:${link.repoFullName}:${link.number ?? link.sha ?? link.id}`;
    const group = groups.get(key);
    if (group) group.chains.push(...match.chains);
    else groups.set(key, { key, workspace: match.workspace, link, chains: [...match.chains] });
  }
  return [...groups.values()];
}

function ChainView({ workspaceId, chain }: { workspaceId: string; chain: WhyChain }) {
  return <div className="flex min-w-0 flex-col gap-3">
    {chain.task ? <WhyTaskLine task={chain.task} /> : <p className="m-0 text-sm text-text-secondary">Linked to the decision directly.</p>}
    {chain.decision ? <DecisionCard workspaceId={workspaceId} decision={chain.decision} source={chain.decisionSource} headingLevel={4} />
      : chain.task ? <p className="m-0 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-text-secondary">This task doesn&apos;t say which decision it serves.</p>
        : <p className="m-0 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-text-secondary">This decision was deleted.</p>}
    {chain.task && chain.taskSource ? <dl className="m-0 min-w-0"><TaskSourceLine workspaceId={workspaceId} source={chain.taskSource} /></dl> : null}
  </div>;
}

function GroupCard({ group }: { group: WhyGroup }) {
  const { link } = group;
  const Icon = KIND_ICONS[link.kind];
  const ref = githubRefLabel(link);
  const headingId = `why-${group.key.replace(/[^a-zA-Z0-9-]/g, "-")}`;
  return <li className="min-w-0">
    <article aria-labelledby={headingId} className="min-w-0 overflow-hidden rounded-2xl border border-border-subtle bg-surface-subtle">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-border-subtle bg-surface px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-text-muted" />
          <div className="min-w-0">
            <h3 id={headingId} className="m-0 text-[0.9375rem] font-semibold leading-snug text-text-primary wrap-anywhere">
              <span className="sr-only">{KIND_WORDS[link.kind]}: </span>{link.title ?? ref}
            </h3>
            <p className="m-0 mt-0.5 font-mono text-xs text-text-muted wrap-anywhere">{ref} · {group.workspace.name}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-md border border-border-subtle px-1.5 py-px text-xs text-text-secondary"><span className="sr-only">State: </span>{linkStateLabel(link.state, link.reviewRequested)}</span>
          <a href={link.url} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-brand-link hover:text-brand-link-hover hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
            GitHub<ExternalLink size={12} aria-hidden="true" /><span className="sr-only"> (opens {ref} in a new tab)</span>
          </a>
        </div>
      </header>
      <ul aria-label={`Why ${ref} is here`} className="m-0 flex list-none flex-col gap-5 p-4 sm:p-5">
        {group.chains.map((chain, index) => <li key={chain.task?.id ?? chain.decision?.id ?? index} className="min-w-0 border-t border-border-subtle pt-5 first:border-t-0 first:pt-0">
          <ChainView workspaceId={group.workspace.id} chain={chain} />
        </li>)}
      </ul>
    </article>
  </li>;
}

export function WhyResult({ result }: { result: WhyResultData }) {
  const groups = groupMatches(result.matches);
  const commit = result.input.kind === "COMMIT" || result.input.kind === "SHA";
  if (!groups.length) {
    return <div className="rounded-2xl border border-dashed border-border px-6 py-9">
      <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-callout text-brand-link"><SearchX size={18} /></span>
      <h2 className="mt-4 font-serif text-[1.5rem] leading-tight text-text-primary">No record yet</h2>
      <p className="m-0 mt-1 max-w-[64ch] text-sm leading-6 text-text-secondary">{EMPTY_COPY.whyNoMatch}</p>
      {commit && !result.githubConfigured ? <p className="m-0 mt-2 max-w-[64ch] text-sm leading-6 text-text-muted">GitHub isn&apos;t set up on this server, so commits are matched only against links Commons already has.</p>
        : commit && !result.input.repoFullName ? <p className="m-0 mt-2 max-w-[64ch] text-sm leading-6 text-text-muted">Add the repository to ask GitHub which pull request contains this commit.</p> : null}
    </div>;
  }
  return <div className="flex min-w-0 flex-col gap-4">
    <h2 className="sr-only">{groups.length === 1 ? "1 match" : `${groups.length} matches`}</h2>
    {result.resolvedThrough ? <p className="m-0 rounded-xl border border-border-subtle bg-callout px-4 py-3 text-sm leading-6 text-text-primary">
      This commit is part of {result.resolvedThrough.numbers.length === 1 ? "pull request" : "pull requests"} {result.resolvedThrough.numbers.map((number) => `#${number}`).join(", ")} in {result.resolvedThrough.repoFullName}.
    </p> : null}
    <ul aria-label="Matches" className="m-0 flex list-none flex-col gap-5 p-0">
      {groups.map((group) => <GroupCard key={group.key} group={group} />)}
    </ul>
  </div>;
}
