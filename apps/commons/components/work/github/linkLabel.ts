import type { GitHubLinkView } from "@repo/validators/github";
import { githubRefLabel } from "@/lib/work/github-urls";

/** A linked item's title, or "owner/repo#12" without one. */
export function linkLabel(link: Pick<GitHubLinkView, "title" | "repoFullName" | "number" | "sha">): string {
  return link.title || githubRefLabel(link);
}
