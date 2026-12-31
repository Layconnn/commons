import type { PageVersionKindValue, VersionItem } from "@repo/validators/page-history";

// How versions read in the history panel (knowledge FRD, F10; States and
// copy): the time, the authors ("Ada, Sam"), the name of a named version, and
// a label for "Before restore" and restored versions.

export const KIND_BADGES: Partial<Record<PageVersionKindValue, string>> = {
  BEFORE_RESTORE: "Before restore",
  RESTORE: "Restored",
};

const timeFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
export const versionTime = (value: Date | string) => timeFormat.format(new Date(value));

// "Ada", "Ada and Sam", "Ada, Sam and Tolu", "Ada, Sam and 2 others".
export function authorsLine(names: readonly string[]): string {
  const unique = [...new Set(names.filter(Boolean))];
  if (unique.length <= 1) return unique[0] ?? "";
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  if (unique.length === 3) return `${unique[0]}, ${unique[1]} and ${unique[2]}`;
  return `${unique[0]}, ${unique[1]} and ${unique.length - 2} others`;
}

// Who a version is by: its authors, or who kept it when nobody edited since
// the previous one (a named version of an unchanged page).
export function versionAuthors(version: Pick<VersionItem, "kind" | "editors" | "createdByLabel">): string {
  if (version.kind === "RESTORE") return `Restored by ${version.createdByLabel}`;
  if (version.kind === "BEFORE_RESTORE") return version.editors.length ? authorsLine(version.editors) : `Kept by ${version.createdByLabel}`;
  if (version.editors.length) return authorsLine(version.editors);
  return version.kind === "NAMED" ? `Saved by ${version.createdByLabel}` : "No new edits";
}

// The version's heading: its name, or what kind of version it is.
export function versionHeading(version: Pick<VersionItem, "kind" | "name">): string {
  if (version.kind === "NAMED" && version.name) return version.name;
  if (version.kind === "RESTORE") return version.name ? `Restored “${version.name}”` : "Restored an earlier version";
  if (version.kind === "BEFORE_RESTORE") return "Before restore";
  return "Automatic version";
}

// One line for a screen reader: heading, time and authors.
export function versionLabel(version: Pick<VersionItem, "kind" | "name" | "createdAt" | "editors" | "createdByLabel">): string {
  return `${versionHeading(version)}, ${versionTime(version.createdAt)}, ${versionAuthors(version)}`;
}
