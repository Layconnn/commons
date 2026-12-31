import type { PageAccessLevel } from "@repo/validators/page";

// Knowledge copy in one place (knowledge FRD, "States and copy"), so every row
// says the same thing the same way.

export const ACCESS_LABELS: Record<PageAccessLevel, string> = {
  WORKSPACE: "Workspace",
  LOCKED: "Locked",
  PRIVATE: "Private",
};

export function accessExplanation(access: PageAccessLevel, workspaceName: string): string {
  if (access === "WORKSPACE") return `Workspace: everyone in ${workspaceName} can read and edit.`;
  if (access === "LOCKED") return "Locked: everyone can read and comment; only the owner and page editors can edit.";
  return "Private: only you can see this page.";
}

export const UNTITLED = "Untitled";
export const pageTitleOrUntitled = (title: string | null | undefined) => title?.trim() || UNTITLED;

export type SaveState = "saved" | "saving" | "offline" | "refused";
export const SAVE_STATE_COPY: Record<SaveState, string> = {
  saved: "Saved",
  saving: "Saving…",
  offline: "Offline. Changes are kept in this tab.",
  refused: "Not saved. Retry",
};

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
// "3 Apr 2027", for dates stored at 00:00 UTC of the day.
export const formatDay = (value: Date | string) => dayFormat.format(new Date(value));

export const BADGE_COPY = {
  needsReview: "Needs review",
  needsOwner: "Needs an owner",
  template: "Template",
  inTrash: "In the trash",
} as const;

export function verifiedBadge(verifiedByLabel: string, verifiedUntil: Date | string): string {
  return `Verified by ${verifiedByLabel} · until ${formatDay(verifiedUntil)}`;
}

export function editedSinceVerified(count: number): string | null {
  if (count <= 0) return null;
  return `Edited since verified by ${count} ${count === 1 ? "person" : "people"}`;
}

// "Ada is here" · "Ada and Sam are here" · "Ada, Sam and 3 others are here".
export function presenceLine(names: readonly string[]): string {
  const people = names.filter(Boolean);
  if (!people.length) return "";
  if (people.length === 1) return `${people[0]} is here`;
  if (people.length === 2) return `${people[0]} and ${people[1]} are here`;
  const others = people.length - 2;
  return `${people[0]}, ${people[1]} and ${others} ${others === 1 ? "other" : "others"} are here`;
}

export const presenceMode = (mode: "edit" | "view") => (mode === "edit" ? "editing" : "viewing");

// Cursor and avatar colours (FR-54): mid-tone hues that keep 3:1 against both
// the light and the dark page; the label text sits on them in white.
export const PRESENCE_COLORS = ["#c2410c", "#0f766e", "#1d4ed8", "#7e22ce", "#be123c", "#4d7c0f", "#a16207", "#0369a1"] as const;

export function presenceColor(userId: string): string {
  let hash = 0;
  for (let index = 0; index < userId.length; index += 1) hash = (hash * 31 + userId.charCodeAt(index)) >>> 0;
  return PRESENCE_COLORS[hash % PRESENCE_COLORS.length]!;
}

export const EMPTY_COPY = {
  page: "Press / for blocks, or start from a template.",
  pages: "No pages yet. Create one for a proposal, a runbook or meeting notes.",
  backlinks: "No pages link here yet. Type [[ in another page to link it.",
  decisions: "No decisions yet. Select text and choose Propose decision.",
  comments: "No comments. Select text and choose Comment.",
  history: "No versions yet. Versions are kept as the page is edited.",
  rows: "No rows yet. Choose + New to add one.",
  actionItems: "Nothing assigned to you. Action items are to-dos with your @name in a page.",
  meeting: "No decision lines or action items found. Start a line with \"Decided:\" or add a to-do with an @owner.",
} as const;

export const ERROR_COPY = {
  tooLarge: "This page is too large. Split it into smaller pages.",
  readOnlyNow: "You can now only read this page.",
  lostAccess: "You no longer have access to this page.",
  limitedLive: "Live editing is limited. Changes from others appear within a few seconds.",
  moveInside: "A page can't be moved inside itself.",
  moveDepth: "Pages can be nested 10 levels deep.",
  templateLimit: "This workspace has 100 templates. Delete one to add another.",
  rowLimit: "This database has 1,000 rows, the most it can hold.",
  pageUnavailable: "Page unavailable",
  inTrash: "In the trash",
  decisionDeleted: "This decision was deleted",
  fileUnavailable: "File unavailable",
  notFound: "This page doesn't exist or you don't have access to it.",
} as const;

export function privateProposeWarning(workspaceName: string): string {
  return `This decision and the quote will be visible to everyone in ${workspaceName}.`;
}
