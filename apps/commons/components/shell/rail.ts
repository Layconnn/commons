// The side menu's look (arch redesign FRD, FR-22), shared by every section of
// it. Everything here sits on forest in both themes, so no colour comes from
// the page's own text. The rows end at the menu's right edge: the current
// page's row takes the page's colour and runs into the page.

/** A link or button in the menu. */
export function railRow({ active = false, collapsed = false, strong = false }: { active?: boolean; collapsed?: boolean; strong?: boolean } = {}) {
  return [
    "rail-row flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-l-sm pr-3.5 text-left text-[0.96875rem] leading-normal transition-colors duration-150 ease-out pointer-coarse:min-h-11",
    collapsed ? "justify-center" : "pl-3.5",
    active ? "rail-current bg-sidebar-active font-semibold text-sidebar-active-text" : "text-sidebar-text-strong hover:bg-sidebar-hover",
    strong && !active ? "font-semibold" : "",
  ].filter(Boolean).join(" ");
}

/** The icon before a row's name. */
export const railIcon = "size-[1.0625rem] shrink-0 opacity-80";

/** What a row has beside its name: an icon button on forest, or on the current row. */
export function railRowButton(active = false) {
  return `grid size-7 shrink-0 place-items-center rounded-sm pointer-coarse:size-11 ${active ? "text-text-muted hover:bg-surface-active hover:text-text-primary" : "text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-text-strong"}`;
}

/** A section's name. With a button beside it, the two share railHeading. */
export const railLabel = "m-0 truncate px-3.5 pb-1.5 pt-5 text-[0.875rem] leading-normal text-sidebar-muted";
export const railHeading = "relative";
export const railHeadingButton = `${railRowButton()} absolute bottom-0.5 right-2 pointer-coarse:-bottom-1.5 pointer-coarse:right-0`;

/** A line of help or an error inside a section. */
export const railNote = "m-0 px-3.5 pb-1 text-[0.875rem] leading-normal text-sidebar-text";

/** A count at the end of a row. */
export const railCount = "ml-auto shrink-0 pl-2";

/** A row that is still loading. */
export const railWaiting = "mx-3.5 my-1.5 block h-6 animate-pulse rounded-sm bg-sidebar-hover motion-reduce:animate-none";
