// Shared by Home's sections (arch redesign, row B7). The mock-up's look: type
// and lines, no boxes.

// A row under "Needs you": the words, and its actions at the end of the line
// once the column is wide enough (the li is the container).
export const itemLayout = "grid min-w-0 gap-x-8 gap-y-4 border-b border-border py-7 @2xl:grid-cols-[minmax(0,1fr)_auto] @2xl:items-end";
export const itemLead = "m-0 wrap-anywhere text-text-secondary";
export const itemTitle = "type-section-title m-0 mt-1.5 text-balance wrap-anywhere";
export const itemActions = "flex min-w-0 flex-wrap items-center gap-2.5 @2xl:justify-end";

export const sectionTitle = "type-section-title m-0";
export const sideTitle = "type-card-title m-0";

// An action that is only underlined words, as in the top bar.
export const textAction = "inline-flex min-h-9 shrink-0 items-center font-medium text-text-primary underline decoration-1 underline-offset-4 hover:decoration-2 disabled:cursor-default disabled:opacity-55 pointer-coarse:min-h-11";

// A grey line standing in for words while they load.
export const waiting = "block animate-pulse rounded-sm bg-surface-active motion-reduce:animate-none";
