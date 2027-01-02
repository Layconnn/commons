import type { PageAccessLevel } from "@repo/validators/page";

// Shared words and classes for the page screens (knowledge FRD, F1 to F4,
// States and copy).

export const fieldClasses = "w-full min-w-0 rounded-sm border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-focus-ring focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-70";

// A small square icon button (at least 24 by 24 px, NFR-4).
export const iconButtonClasses = "grid size-9 pointer-coarse:size-11 shrink-0 place-items-center rounded-lg text-text-muted transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50";

type TrpcLikeError = { message: string; data?: { code?: string } | null } | null | undefined;

// The server's own words for refusals people can act on (a move inside
// itself, too deep, not allowed), a calm fallback for everything else.
export function pageError(error: TrpcLikeError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  // Input checks answer with a list of issues, not a sentence.
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  if (code === "CONFLICT" || code === "FORBIDDEN" || code === "BAD_REQUEST" || code === "NOT_FOUND") return sentence ?? fallback;
  return fallback;
}

export const pageHref = (workspaceId: string, pageId: string) => `/workspace/${workspaceId}/pages/${pageId}`;

// The access options in the order Share and access shows them (F3).
export const ACCESS_ORDER: PageAccessLevel[] = ["WORKSPACE", "LOCKED", "PRIVATE"];
