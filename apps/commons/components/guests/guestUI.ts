import type { GuestAccess, GuestGrantInput, GuestGrantKind } from "@repo/validators/enterprise";

// Shared words and dates for the guest screens (H7 FRD, F4).

export const fieldClasses = "min-h-10 w-full min-w-0 rounded-sm border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted !outline-none disabled:opacity-70 pointer-coarse:min-h-11";

export const KIND_LABEL: Record<GuestGrantKind, string> = { CHANNEL: "Channel", PAGE: "Page", DECISION: "Decision" };
export const KIND_HEADING: Record<GuestGrantKind, string> = { CHANNEL: "Channels", PAGE: "Pages", DECISION: "Decisions" };

// What a guest may do with each thing (F4.1).
export function accessLabel(kind: GuestGrantKind, access: GuestAccess): string {
  if (kind === "CHANNEL") return "Read and post";
  if (kind === "DECISION") return "Read and dissent";
  return access === "COMMENT" ? "Read and comment" : "Read";
}

export function grantInput(kind: GuestGrantKind, targetId: string, access?: GuestAccess): GuestGrantInput {
  if (kind === "PAGE") return { kind, targetId, access: access === "COMMENT" ? "COMMENT" : "READ" };
  return { kind, targetId, access: "PARTICIPATE" };
}

type TrpcLikeError = { message: string; data?: { code?: string } | null } | null | undefined;

// The server's own words for refusals people can act on, a calm line otherwise.
export function guestError(error: TrpcLikeError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  // Input checks answer with a list of issues, not a sentence.
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  return code === "BAD_REQUEST" || code === "CONFLICT" || code === "FORBIDDEN" || code === "NOT_FOUND" ? sentence ?? fallback : fallback;
}

const pad = (value: number) => String(value).padStart(2, "0");
// A day as the date field holds it, in the viewer's time zone.
export const dayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export function daysAhead(days: number, from = new Date()): string {
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  return dayOf(date);
}
// Access lasts through the chosen day.
export const endOfDay = (day: string) => new Date(`${day}T23:59:59`);
export const dayLabel = (value: Date | string) => new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));
