// The author's mark, the double arch: viewBox 0 0 32 22. Don't redraw it.
export const DOUBLE_ARCH = "M0 0H32V22H28V15a5 5 0 0 0-10 0V22H14V15a5 5 0 0 0-10 0V22H0Z";

// One arch, for under 20 px wide, where the double arch's piers blur:
// viewBox 0 0 16 16.
export const SINGLE_ARCH = "M3 4H13V13H11V9.5a3 3 0 0 0-6 0V13H3Z";

// Only for files drawn outside the page (icons, the social image, emails),
// which can't read the colour variables. Components use currentColor.
export const BRAND = {
  forest: "#192D20",
  cream: "#EEE5D2",
  paper: "#F7F7F2",
} as const;
