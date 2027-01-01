import type { DatabaseFilter, DatabaseSort, DatabaseViewDef } from "@repo/validators/database";

// Shared words and classes for the database screens (knowledge FRD, F11,
// FR-44 to FR-51; States and copy).

export const fieldClasses = "w-full min-w-0 rounded-sm border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-focus-ring focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-70";

// A compact field inside a toolbar row or a cell.
export const compactFieldClasses = "min-h-8 pointer-coarse:min-h-11 min-w-0 rounded-lg border border-control-border bg-surface px-2 py-1 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-focus-ring focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-70";

// A small square icon button (at least 24 by 24 px, NFR-4).
export const iconButtonClasses = "grid size-9 pointer-coarse:size-11 shrink-0 place-items-center rounded-lg text-text-muted transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50";

// A quiet toolbar button with an optional count ("Filter 2").
export const toolbarButtonClasses = "inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-sm text-text-secondary transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring aria-expanded:bg-surface-active aria-expanded:text-text-primary disabled:opacity-50";

type TrpcLikeError = { message: string; data?: { code?: string } | null } | null | undefined;

// The server's own words for refusals people can act on, a calm fallback for the rest.
export function databaseError(error: TrpcLikeError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  if (code === "CONFLICT" || code === "FORBIDDEN" || code === "BAD_REQUEST" || code === "NOT_FOUND") return sentence ?? fallback;
  return fallback;
}

export const rowHref = (workspaceId: string, rowId: string) => `/workspace/${workspaceId}/pages/${rowId}`;

// The last view each person opened, remembered on this device (FR-50).
const viewKey = (databaseId: string) => `commons:database-view:${databaseId}`;

export function rememberedView(databaseId: string): string | null {
  try {
    return window.localStorage.getItem(viewKey(databaseId));
  } catch {
    return null;
  }
}

export function rememberView(databaseId: string, viewId: string): void {
  try {
    window.localStorage.setItem(viewKey(databaseId), viewId);
  } catch {
    // Storage can be unavailable; the first view opens instead.
  }
}

// The view to open: the remembered one if it still exists, else the first.
export function pickView(views: readonly DatabaseViewDef[], remembered: string | null): DatabaseViewDef | null {
  return views.find((view) => view.id === remembered) ?? views[0] ?? null;
}

export type ViewQuery = { filters: DatabaseFilter[]; sorts: DatabaseSort[] };

// A name for a new view that no other view has ("Board 2").
export function nextViewName(views: readonly DatabaseViewDef[], type: "TABLE" | "BOARD"): string {
  const base = type === "BOARD" ? "Board" : "Table";
  const names = new Set(views.map((view) => view.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let index = 2; ; index += 1) if (!names.has(`${base} ${index}`.toLowerCase())) return `${base} ${index}`;
}
