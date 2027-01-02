import type { AiFeature, AiState, CheckVerdict, SourceType } from "@repo/validators/intelligence";

import { USER_PER_DAY, WORKSPACE_PER_DAY } from "./limits";

// The words H6 shows (FRD, States and copy). One place, so the server's
// refusals, the UI states and the tests agree.

export const FEATURE_LABELS: Record<AiFeature, string> = {
  CATCH_UP: "Catch me up",
  ASK: "Ask",
  DRAFT: "Draft a decision",
  CHECK: "Decision checks",
  DIGEST: "Daily digest",
};

export const VERDICT_LABELS: Record<CheckVerdict, string> = {
  DUPLICATE: "Possible duplicate",
  CONTRADICTS: "Possible contradiction",
  RELATED: "Related",
  UNRELATED: "Unrelated",
};

// Source types with a text label next to every icon (never an icon alone).
// icon names are lucide-react components.
export const SOURCE_TYPE_LABELS: Record<SourceType, { label: string; icon: string }> = {
  decision: { label: "Decision", icon: "Scale" },
  discussion: { label: "Discussion", icon: "MessagesSquare" },
  comment: { label: "Reply", icon: "MessageSquare" },
  message: { label: "Message", icon: "Hash" },
  page: { label: "Page", icon: "FileText" },
};

export const AI_COPY = {
  notConfigured: "AI isn't set up on this server.",
  notConfiguredMore: "AI isn't set up on this server. Everything else works as usual.",
  paused: "AI is paused until a manager accepts the new terms.",
  invalid: "AI couldn't answer that. Try again.",
  tooSlow: "AI took too long. Try again.",
  error: "AI couldn't answer that. Try again.",
  briefInvalid: "AI couldn't summarize these changes.",
  notFound: "Commons doesn't have a record of that yet.",
  freeTermsPrivate: "AI can't read private channels, direct messages or private pages on this server.",
  answerLabel: "AI answer. Check the sources.",
  aiAssisted: "AI-assisted draft",
  notChecked: "Not checked",
  checkedBeforeEdit: "Checked before the last edit",
  turnedOff: "AI is off. Cached AI summaries were deleted.",
  tooLittle: "Not much happened: see the list below.",
  noUsage: "No AI requests yet.",
} as const;

export const offMessage = (workspaceName: string) => `AI is off in ${workspaceName}.`;
export const offMessageMore = (workspaceName: string) => `AI is off in ${workspaceName}. A manager can turn it on in settings.`;
export const busyMessage = (seconds: number) => `AI is busy. Try again in ${Math.max(1, Math.round(seconds))} seconds.`;
export const summaryLabel = (changes: number) => `AI summary of ${changes} ${changes === 1 ? "change" : "changes"}. Check the sources.`;
export const draftedLabel = (replies: number) => `Drafted with AI from ${replies} ${replies === 1 ? "reply" : "replies"}. Check every field before proposing.`;
export const checkedLabel = (candidates: number) => `Checked against ${candidates} ${candidates === 1 ? "decision" : "decisions"}`;
export const newSinceLabel = (count: number) => `${count} new ${count === 1 ? "thing" : "things"} since this brief`;

// "limit reached" names which limit (FR-1, FR-5).
export function limitMessage(state: Pick<AiState, "limit">, workspaceName: string): string {
  if (state.limit === "workspace") return `${workspaceName} has used today's ${WORKSPACE_PER_DAY} AI requests. They reset at 00:00 UTC.`;
  if (state.limit === "app") return "Commons has used today's AI requests. They reset at 00:00 UTC.";
  return `You've used today's ${USER_PER_DAY} AI requests. They reset at 00:00 in your time zone.`;
}

// The one sentence for a state that is not ready; null when ready or hidden
// (a hidden entry point is simply absent).
export function aiStateMessage(state: AiState, workspaceName: string, options: { long?: boolean } = {}): string | null {
  switch (state.state) {
    case "ready":
    case "hidden":
      return null;
    case "not_configured": return options.long ? AI_COPY.notConfiguredMore : AI_COPY.notConfigured;
    case "off": return options.long ? offMessageMore(workspaceName) : offMessage(workspaceName);
    case "paused": return AI_COPY.paused;
    case "limited": return limitMessage(state, workspaceName);
    case "busy": return busyMessage((state.retryAfterMs ?? 30_000) / 1000);
  }
}
