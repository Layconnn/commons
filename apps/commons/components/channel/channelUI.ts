import { CHANNEL_NAME_PATTERN, normalizeChannelName } from "@repo/validators/conversation";

// Shared words and classes for the channel screens (real time FRD, F1 to F3,
// States and copy).

export const fieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-focus-ring focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-70";

export const noticeClasses = "rounded-[10px] border-l-2 px-3 py-2 text-sm";

// What typing a name becomes (F1): lower case, spaces as hyphens, no "#".
export function previewChannelName(raw: string): string {
  return normalizeChannelName(raw);
}

// The first problem with a name, or null (FR-2).
export function channelNameProblem(raw: string): string | null {
  const name = normalizeChannelName(raw);
  if (!name) return "Name the channel.";
  if (name.length > 80) return "Use up to 80 characters.";
  if (!CHANNEL_NAME_PATTERN.test(name)) return "Use letters, numbers, hyphens and underscores.";
  return null;
}

type TrpcLikeError = { message: string; data?: { code?: string } | null } | null | undefined;

// The server's own words for refusals people can act on (a taken name, an
// archived channel, a policy), a calm fallback for everything else.
export function channelError(error: TrpcLikeError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  // Input checks answer with a list of issues, not a sentence.
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  if (code === "CONFLICT" || code === "FORBIDDEN" || code === "BAD_REQUEST" || code === "NOT_FOUND") return sentence ?? fallback;
  if (code === "SERVICE_UNAVAILABLE") return "Channels aren't available here yet.";
  return fallback;
}

export const participantsLabel = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "member" : "members"}`;
