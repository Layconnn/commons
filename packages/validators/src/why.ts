import { z } from "zod";

import type { DeliverySummary, MemberRef, TaskSource, TaskStatusValue } from "./task";
import type { GitHubLinkView } from "./github";

const id = z.string().cuid();

// "Why is this here?" (work FRD, FR-56 to FR-59): from a task, or from a
// GitHub pull request, issue or commit, back to the decision it serves.

export const WHY_EXCERPT_MAX = 280;

// A GitHub URL or a 7 to 40 character SHA; lib/work/github-urls.ts parses it.
export const whyLookupInputSchema = z.object({
  text: z.string().trim().min(7, "Paste a pull request, issue or commit link, or a commit SHA.").max(500),
  // owner/name, for a bare SHA (FR-58).
  repo: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}$/, "Use owner/name.").optional(),
});

export const whyForTaskInputSchema = z.object({ workspaceId: id, taskId: id });

export type WhyLookupInput = z.infer<typeof whyLookupInputSchema>;
export type WhyForTaskInput = z.infer<typeof whyForTaskInputSchema>;

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

// The decision's own source, described with the H2 to H4 rules: private
// conversations and pages show a generic title to people who cannot read them.
export type WhySource = {
  kind: "discussion" | "comment" | "message" | "poll" | "page";
  title: string;
  href: string | null;
  readable: boolean;
};

// F3.2: the task, the decision it serves, where that came from, and the
// task's own source. A decision linked straight to a pull request (no task)
// has a chain without a task.
export type WhyChain = {
  task: { id: string; workspaceId: string; key: string; title: string; status: TaskStatusValue; assignee: MemberRef | null } | null;
  decision: {
    id: string;
    number: number | null;
    question: string;
    status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
    outcome: string | null;
    owner: MemberRef | null;
    decidedAt: Date | null;
    excerpt: string | null;
    delivery: DeliverySummary;
  } | null;
  decisionSource: WhySource | null;
  taskSource: TaskSource | null;
};

export type WhyMatch = {
  workspace: { id: string; name: string };
  link: GitHubLinkView;
  // Task links: one chain per task; decision links: the decision chain only.
  chains: WhyChain[];
};

export type WhyResult = {
  input: { kind: "PULL_REQUEST" | "ISSUE" | "COMMIT" | "SHA"; repoFullName: string | null; number: number | null; sha: string | null };
  matches: WhyMatch[];
  // A commit resolved through the pull requests that contain it (FR-58).
  resolvedThrough: { repoFullName: string; numbers: number[] } | null;
  // Whether this server has the GitHub App (FR-47); without it a commit is
  // matched only against stored links.
  githubConfigured: boolean;
};
