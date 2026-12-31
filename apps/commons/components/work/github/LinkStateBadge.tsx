import { CircleDashed, CircleDot, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Eye } from "lucide-react";
import type { ReactNode } from "react";

import type { GitHubLinkStateValue } from "@repo/validators/github";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { linkStateLabel } from "@/lib/work/labels";

// A link's state with an icon and its words (work FRD, States and copy;
// FR-52): Open, Draft, In review, Merged, Closed, Unknown. The words carry
// the meaning; colour and icon only repeat it.

type Kind = "PULL_REQUEST" | "ISSUE" | "COMMIT";

const TONE: Record<GitHubLinkStateValue | "REVIEW", StatusTone> = {
  OPEN: "decided",
  REVIEW: "attention",
  DRAFT: "neutral",
  MERGED: "replaced",
  CLOSED: "neutral",
  UNKNOWN: "neutral",
};

function icon(kind: Kind, state: GitHubLinkStateValue, review: boolean): ReactNode {
  const props = { size: 13, "aria-hidden": true } as const;
  if (state === "UNKNOWN") return <CircleDashed {...props} />;
  if (kind === "ISSUE") return <CircleDot {...props} />;
  if (state === "MERGED") return <GitMerge {...props} />;
  if (state === "CLOSED") return <GitPullRequestClosed {...props} />;
  if (state === "DRAFT") return <GitPullRequestDraft {...props} />;
  if (review) return <Eye {...props} />;
  return <GitPullRequest {...props} />;
}

export function LinkStateBadge({ kind = "PULL_REQUEST", state, reviewRequested = false, className = "" }: { kind?: Kind; state: GitHubLinkStateValue; reviewRequested?: boolean; className?: string }) {
  const review = state === "OPEN" && reviewRequested;
  return <StatusPill tone={TONE[review ? "REVIEW" : state]} className={`!py-px text-[11px] ${className}`}>
    {icon(kind, state, review)}
    {linkStateLabel(state, reviewRequested)}
  </StatusPill>;
}

// A task's most advanced pull request, for list rows and board cards (F2.2;
// rows 2 and 5 place it). Nothing when the task has none.
export function PullRequestBadge({ pullRequest }: { pullRequest: { state: GitHubLinkStateValue; reviewRequested: boolean } | null }) {
  if (!pullRequest) return null;
  return <span className="inline-flex items-center gap-1" title="Pull request">
    <span className="sr-only">Pull request:</span>
    <LinkStateBadge state={pullRequest.state} reviewRequested={pullRequest.reviewRequested} />
  </span>;
}
