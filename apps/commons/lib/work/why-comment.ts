// The "Why is this here?" comment on a pull request (work FRD, F14.4, FR-59):
// what the GitHub App posts and keeps up to date. Pure and server-safe.
//
// It carries only what FR-59 allows: task keys and titles, decision numbers,
// questions and statuses, and Commons links. Never rationale, outcome text,
// quotes, names of people or private source names; a task without a decision
// shows its key and title only. Text from Commons is escaped so it cannot
// format, link or @mention anyone on GitHub.

export type WhyCommentDecision = {
  id: string;
  number: number | null;
  question: string;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
};

export type WhyCommentEntry =
  | { kind: "task"; key: string; title: string; decision: WhyCommentDecision | null }
  | { kind: "decision"; decision: WhyCommentDecision };

export type WhyCommentInput = {
  // The Commons origin, without a trailing slash.
  origin: string;
  workspaceId: string;
  entries: WhyCommentEntry[];
};

export const WHY_COMMENT_HEADING = "**Why is this here?**";
export const WHY_COMMENT_UNLINKED = `${WHY_COMMENT_HEADING} This pull request is no longer linked to Commons.`;
// GitHub allows 65,536 characters; a pull request names at most 20 targets
// per workspace, so this cap is only a guard.
const MAX_ENTRIES = 25;
const MAX_TEXT = 120;

const STATUS_WORDS: Record<WhyCommentDecision["status"], string> = { PROPOSED: "Proposal", DECIDED: "Decided", SUPERSEDED: "Replaced" };

// One line of Commons text as inert GitHub Markdown: on one line, cut at
// 120 characters, Markdown and HTML characters escaped, and "@" and "#"
// followed by a zero-width joiner so no one is mentioned and nothing links.
export function escapeGitHubText(text: string, max = MAX_TEXT): string {
  const line = text.replace(/\s+/g, " ").trim();
  const cut = line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
  return cut
    .replace(/[\\`*_{}[\]()<>!|~]/g, (char) => `\\${char}`)
    .replace(/[@#]/g, (char) => `${char}⁠`);
}

// Whether a pull request's links deserve a new comment (FR-59): at least one
// task with a decision, or a decision.
export function whyCommentQualifies(entries: WhyCommentEntry[]): boolean {
  return entries.some((entry) => entry.decision !== null);
}

function decisionText(decision: WhyCommentDecision): string {
  const label = decision.number !== null ? `decision ${decision.number}` : "a decision";
  return `${label} "${escapeGitHubText(decision.question)}" (${STATUS_WORDS[decision.status]})`;
}

// "COM-42 Add search index, for decision 7 "Use Postgres for search" (Decided)"
function entryText(entry: WhyCommentEntry): string {
  if (entry.kind === "decision") {
    const text = decisionText(entry.decision);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  const task = `${escapeGitHubText(entry.key, 20)} ${escapeGitHubText(entry.title)}`;
  return entry.decision ? `${task}, for ${decisionText(entry.decision)}` : task;
}

function entryHref(input: WhyCommentInput, entry: WhyCommentEntry): string {
  const base = `${input.origin}/workspace/${input.workspaceId}`;
  return entry.kind === "task" ? `${base}/tasks/${encodeURIComponent(entry.key)}` : `${base}/decisions/${entry.decision.id}`;
}

// The comment body (F14.4). One entry reads as a sentence:
//   **Why is this here?** This pull request delivers COM-42 Add search
//   index, for decision 7 "Use Postgres for search" (Decided). Open in
//   Commons → <link>
// Several are a list, one Commons link each. No entries: the unlinked text.
export function whyCommentBody(input: WhyCommentInput): string {
  const entries = input.entries.slice(0, MAX_ENTRIES);
  if (!entries.length) return WHY_COMMENT_UNLINKED;
  if (entries.length === 1) {
    const entry = entries[0]!;
    const verb = entry.kind === "task" ? "delivers" : "is part of";
    const text = entry.kind === "decision" ? decisionText(entry.decision) : entryText(entry);
    return `${WHY_COMMENT_HEADING} This pull request ${verb} ${text}. Open in Commons → ${entryHref(input, entry)}`;
  }
  const lines = entries.map((entry) => `- ${entryText(entry)} · [Open in Commons](${entryHref(input, entry)})`);
  const more = input.entries.length > entries.length ? [`- and ${input.entries.length - entries.length} more in Commons`] : [];
  return [`${WHY_COMMENT_HEADING} This pull request delivers:`, "", ...lines, ...more].join("\n");
}
