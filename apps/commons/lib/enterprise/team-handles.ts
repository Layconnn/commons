import { TEAM_HANDLE_MAX } from "./limits";

// Team handles in text and forms (H7 FRD, FR-7, FR-10), shared by the server's
// planners, the page derive step and the composers.

// @channel and @here already mean something in a message (H3 FR-23).
export const RESERVED_HANDLES: readonly string[] = ["channel", "here"];

const HANDLE = /(?:^|[\s([{,;:!?])@([a-zA-Z0-9_-]{2,30})(?![a-zA-Z0-9_@-])/g;

// What may be a team's @handle in text, lower-case, in order. A dash typed
// after a handle ("@platform- see below") is punctuation, so the handle
// without it counts too.
export function extractTeamHandles(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(HANDLE)) {
    const handle = match[1]!.toLowerCase();
    found.add(handle);
    const trimmed = handle.replace(/-+$/, "");
    if (trimmed.length >= 2) found.add(trimmed);
  }
  return [...found];
}

// "Platform & Infra" → "platform-infra" (F2.1).
export function suggestTeamHandle(name: string): string {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-").replace(/^-+/, "").slice(0, TEAM_HANDLE_MAX).replace(/-+$/, "");
}

export const peopleCount = (count: number) => (count === 1 ? "1 person" : `${count} people`);

export const TEAM_TOO_LARGE = "Teams over 100 people can't be mentioned.";
