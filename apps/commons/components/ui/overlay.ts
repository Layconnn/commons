// Shared classes for everything that floats above a page (dashboard redesign
// PRD, FR-4 and NFR-2; arch redesign FRD, FR-4): solid fields with a control's
// edge, dialogs over a plain scrim, all opening with a short pop.

// Menus, popovers and the notifications panel, over page content.
export const floatPanelClasses = "canopy-panel glass-float canopy-pop rounded-sm border text-text-primary outline-none";

// Menus over the forest rail (account, workspace switcher).
export const solidPanelClasses = "canopy-panel canopy-pop rounded-sm border border-control-border bg-surface text-text-primary shadow-float outline-none";

// One row in a menu or popover.
export const menuItemClasses = "flex min-h-9 w-full items-center gap-2.5 rounded-sm px-2.5 text-left text-sm pointer-coarse:min-h-11 text-text-secondary transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-[3px] focus-visible:outline-focus-ring data-[highlighted]:bg-surface-hover data-[highlighted]:text-text-primary";

// The full-screen layer behind a dialog or the palette.
export const scrimClasses = "canopy-scrim canopy-fade fixed inset-0";

// The command palette, over the scrim.
export const palettePanelClasses = "canopy-panel glass-sheet canopy-pop rounded-sm border text-text-primary outline-none";

// A dialog panel: a bottom sheet on phones where the dialog allows it.
export const dialogPanelClasses = "canopy-panel glass-sheet canopy-pop rounded-sm border text-text-primary outline-none";

// Dialog headings use the serif title, like page titles.
export const dialogTitleClasses = "font-serif text-[1.5625rem] leading-tight text-text-primary";

// The label above a dialog title, like the one above a page title.
export const overlayLabelClasses = "type-canopy-label";
