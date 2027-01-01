// How the decision record is set (arch redesign FRD, FR-27). The record's two
// columns space their sections, so a section sets no margin of its own and one
// that shows nothing leaves no gap.

// A heading in the main column, and one in the column beside it.
export const recordHeading = "type-section-title m-0";
export const sideHeading = "type-card-title m-0 leading-[1.5] tracking-normal";

// Running text stops at about 72 characters (FR-29).
export const prose = "max-w-[64ch] wrap-anywhere text-[1.0625rem] leading-[1.5] text-text-primary";

// Rows, each under a hairline, as in a printed list.
export const rows = "divide-y divide-border border-t border-border";

const action = "inline-flex min-h-9 items-center justify-center gap-2 rounded-sm text-sm font-semibold transition-colors duration-150 ease-out disabled:opacity-55 pointer-coarse:min-h-11";
export const primaryAction = `${action} bg-brand-action px-3.5 text-on-brand-action hover:bg-brand-action-hover`;
export const secondaryAction = `${action} border border-control-border bg-surface px-3 text-text-primary hover:bg-surface-hover`;
export const ghostAction = `${action} px-2.5 text-text-secondary hover:bg-surface-hover hover:text-text-primary`;
export const linkAction = `${action} text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2`;

export const field = "w-full min-w-0 rounded-sm border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted disabled:opacity-60 pointer-coarse:min-h-11";
export const select = "min-h-10 w-full min-w-0 rounded-sm border border-control-border bg-surface pl-3 text-sm text-text-primary disabled:opacity-60 pointer-coarse:min-h-11";
