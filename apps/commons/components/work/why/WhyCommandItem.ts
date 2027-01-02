import type { CommandContext, CommandItem } from "@/components/command/commandItems";
import { githubRefLabel, parseGitHubUrl } from "@/lib/work/github-urls";

// "Why is this here?" in Cmd-K (work FRD, F14.1): the lookup page, and the
// same action with the link filled in when the query is a GitHub pull
// request, issue or commit URL. The lookup is across every workspace of the
// member, so it does not depend on the current one.

export const WHY_PATH = "/why";

export function whyHref(text: string, repo?: string | null): string {
  const params = new URLSearchParams({ q: text.trim() });
  if (repo) params.set("repo", repo);
  return `${WHY_PATH}?${params.toString()}`;
}

// The pasted-link action, or null when the query is not a GitHub URL.
export function whyLinkCommandItem(query: string): CommandItem | null {
  const ref = parseGitHubUrl(query);
  if (!ref) return null;
  return {
    id: "why-link",
    group: "Actions",
    label: "Why is this here?",
    hint: githubRefLabel(ref),
    keywords: query.trim(),
    href: whyHref(query),
  };
}

export function whyCommandItems(context: CommandContext, query = ""): CommandItem[] {
  void context;
  const pasted = whyLinkCommandItem(query);
  if (pasted) return [pasted];
  return [{
    id: "why-lookup",
    group: "Actions",
    label: "Why is this here?",
    keywords: "github pull request pr issue commit sha blame lookup reason decision code",
    href: WHY_PATH,
  }];
}
