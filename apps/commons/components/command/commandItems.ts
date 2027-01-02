import { templateItems } from "@/components/pages/templates/commands";
import { decisionNumberItems } from "@/components/work/adr/commands";
import { projectItems } from "@/components/work/projects/commands";
import { taskItems } from "@/components/work/tasks/commands";
import { whyCommandItems } from "@/components/work/why/WhyCommandItem";
import { askCommandItems } from "@/components/intelligence/ask/askCommandItems";
import { catchUpCommandItems } from "@/components/intelligence/catch-up/catchUpCommandItems";

// Pure helpers for the command palette: building, matching and remembering items.

// Channels, People and Messages: real time (H3 FR-28, FR-29).
// Tasks and Projects (H5 rows 2 and 5).
export type CommandGroup = "Recent" | "Actions" | "Workspaces" | "Channels" | "People" | "Pages" | "Decisions" | "Tasks" | "Projects" | "Discussions" | "Replies" | "Messages" | "Search";

export type CommandItem = {
  id: string;
  group: CommandGroup;
  label: string;
  // Shown after the label, such as the workspace an action applies to.
  hint?: string;
  // Extra words that match the item but are not shown.
  keywords?: string;
  // Navigation target; items without one run `action` instead.
  href?: string;
  action?: "theme-light" | "theme-dark" | "theme-system" | "shortcuts" | "sign-out" | "new-workspace" | "message-person";
  // People (FR-29): who "message-person" opens a conversation with, and whose presence shows.
  userId?: string;
};

// A channel the viewer can see (FR-3, FR-29): public ones and private ones they are in.
export type CommandChannel = { id: string; name: string; private: boolean; joined: boolean; archived: boolean };
// A member to message (FR-29).
export type CommandPerson = { id: string; label: string; username: string | null };

export type CommandContext = {
  workspace?: { id: string; name: string; role?: "OWNER" | "ADMIN" | "MEMBER" };
  workspaces: Array<{ id: string; name: string }>;
  channels?: CommandChannel[];
  people?: CommandPerson[];
  // What is typed (H5): a task key opens its task (row 2).
  query?: string;
  // Intelligence (H6 FR-4): the member hides AI features in this workspace.
  aiHidden?: boolean;
};

// Channels you can see and people to message in the current workspace
// (real time FRD, FR-29). Channels open their conversation; people open (or
// start) the direct message with them. Joined channels come first.
export function channelAndPeopleItems(context: CommandContext): CommandItem[] {
  const ws = context.workspace;
  if (!ws) return [];
  const channels = [...(context.channels ?? [])]
    .sort((a, b) => Number(b.joined) - Number(a.joined) || Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name));
  return [
    ...channels.map((channel) => ({
      id: `channel-${channel.id}`,
      group: "Channels" as const,
      label: `#${channel.name}`,
      hint: [channel.private ? "Private" : null, channel.archived ? "Archived" : channel.joined ? null : "Not joined", ws.name].filter(Boolean).join(" · "),
      keywords: `channel ${channel.name.replace(/[-_]/g, " ")}`,
      href: `/workspace/${ws.id}/c/${channel.id}`,
    })),
    ...(context.people ?? []).map((person) => ({
      id: `person-${person.id}`,
      group: "People" as const,
      label: person.label,
      hint: person.username ? `@${person.username}` : ws.name,
      keywords: `message dm direct ${person.username ?? ""}`,
      action: "message-person" as const,
      userId: person.id,
    })),
  ];
}

// Pages (knowledge FRD, F1, FR-12): "New page" (created and opened by the
// pages browser) and the browser itself. Pages match by title through the
// live search results, and recently opened pages through Recent.
export function pageItems(context: CommandContext): CommandItem[] {
  const ws = context.workspace;
  if (!ws) return [];
  const base = `/workspace/${ws.id}/pages`;
  return [
    { id: "new-page", group: "Actions", label: "New page", hint: ws.name, keywords: "create write doc document note wiki", href: `${base}?new=1` },
    { id: "open-pages", group: "Actions", label: "Open pages", hint: ws.name, keywords: "docs documents wiki knowledge all browse", href: base },
  ];
}

// Actions follow the permission matrix: every member can read and start
// discussions; only owners and admins can list members (LIST_MEMBERS).
export function buildCommands(context: CommandContext): CommandItem[] {
  const items: CommandItem[] = [];
  const ws = context.workspace;
  if (ws) {
    const base = `/workspace/${ws.id}`;
    items.push(
      { id: "new-discussion", group: "Actions", label: "New discussion", hint: ws.name, keywords: "start create thread post", href: `${base}/discussions#new-discussion` },
      { id: "open-overview", group: "Actions", label: "Open overview", hint: ws.name, keywords: "home workspace activity", href: base },
      { id: "open-discussions", group: "Actions", label: "Open discussions", hint: ws.name, keywords: "threads conversations", href: `${base}/discussions` },
      { id: "open-decisions", group: "Actions", label: "Open decisions", hint: ws.name, keywords: "records proposals adr", href: `${base}/decisions` },
    );
    if (ws.role === "OWNER" || ws.role === "ADMIN") {
      items.push({ id: "open-members", group: "Actions", label: "Open members", hint: ws.name, keywords: "people roles team invite", href: `${base}/members` });
    }
  }
  items.push(
    { id: "search", group: "Actions", label: "Search everything", keywords: "find look up", href: "/search" },
    { id: "settings", group: "Actions", label: "Settings", keywords: "preferences account password theme appearance notifications", href: "/settings" },
    { id: "email-settings", group: "Actions", label: "Daily digest settings", keywords: "email digest notifications preferences unsubscribe", href: "/settings/notifications/digest" },
    { id: "saved", group: "Actions", label: "Saved items", keywords: "bookmarks later starred favourites favorites", href: "/saved" },
    { id: "new-workspace", group: "Actions", label: "New workspace", keywords: "create add", action: "new-workspace" },
    { id: "all-workspaces", group: "Actions", label: "All workspaces", keywords: "list switch", href: "/workspace" },
    { id: "theme-light", group: "Actions", label: "Switch to light theme", keywords: "appearance mode colour color", action: "theme-light" },
    { id: "theme-dark", group: "Actions", label: "Switch to dark theme", keywords: "appearance mode colour color night", action: "theme-dark" },
    { id: "theme-system", group: "Actions", label: "Use system theme", keywords: "appearance mode colour color auto", action: "theme-system" },
    { id: "shortcuts", group: "Actions", label: "Keyboard shortcuts", keywords: "keys help hotkeys", action: "shortcuts" },
    { id: "sign-out", group: "Actions", label: "Sign out", keywords: "log out logout leave", action: "sign-out" },
  );
  // H3 slots (command items): real-time rows replace their own placeholder with one line.
  items.push(...channelAndPeopleItems(context));
  // /H3 slots
  // H4 slots (command items): knowledge rows replace their own placeholder with one line.
  items.push(...pageItems(context));
  items.push(...templateItems(context));
  // /H4 slots
  // H5 slots (command items): work rows replace their own placeholder with one line.
  items.push(...taskItems(context));
  items.push(...projectItems(context));
  items.push(...whyCommandItems(context));
  items.push(...decisionNumberItems(context));
  // /H5 slots
  // H6 slots (command items): intelligence rows fill their own builder's body.
  items.push(...askCommandItems(context, context.query ?? ""));
  items.push(...catchUpCommandItems(context));
  // /H6 slots
  for (const workspace of context.workspaces) {
    if (workspace.id === ws?.id) continue;
    items.push({ id: `workspace-${workspace.id}`, group: "Workspaces", label: workspace.name, hint: "Workspace", keywords: "go to switch", href: `/workspace/${workspace.id}` });
  }
  return items;
}

const normalize = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

// Every typed word must appear in the label, hint or keywords. Labels that
// start with the query come first, then the original order.
export function matchCommands(items: CommandItem[], query: string): CommandItem[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const scored = items
    .map((item, index) => {
      const label = normalize(item.label);
      const haystack = `${label} ${normalize(item.hint ?? "")} ${normalize(item.keywords ?? "")}`;
      if (!words.every((word) => haystack.includes(word))) return null;
      const rank = label.startsWith(words.join(" ")) ? 0 : words.every((word) => label.includes(word)) ? 1 : 2;
      return { item, rank, index };
    })
    .filter((entry): entry is { item: CommandItem; rank: number; index: number } => entry !== null);
  return scored.sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.item);
}

// Recently opened places, kept only in this browser (FR-17).
export const RECENT_KEY = "commons.palette.recent";
const RECENT_LIMIT = 6;
export type RecentEntry = { label: string; href: string; hint?: string };

export function readRecent(storage: Pick<Storage, "getItem"> | undefined): RecentEntry[] {
  try {
    const parsed = JSON.parse(storage?.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((entry) => typeof entry?.label === "string" && typeof entry?.href === "string" && entry.href.startsWith("/")).slice(0, RECENT_LIMIT)
      : [];
  } catch {
    return [];
  }
}

export function rememberRecent(storage: Pick<Storage, "getItem" | "setItem"> | undefined, entry: RecentEntry): void {
  try {
    const next = [entry, ...readRecent(storage).filter((existing) => existing.href !== entry.href)].slice(0, RECENT_LIMIT);
    storage?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable (private windows); recents are a convenience.
  }
}

export function recentItems(entries: RecentEntry[]): CommandItem[] {
  return entries.map((entry) => ({ id: `recent-${entry.href}`, group: "Recent" as const, label: entry.label, hint: entry.hint, href: entry.href }));
}

export function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

// Live search results as palette items, grouped by type (FR-18).
export type SearchHit = {
  // TASK and PROJECT (H5 rows 2 and 5) are listed by their own command items.
  type: "DECISION" | "DISCUSSION" | "COMMENT" | "MESSAGE" | "PAGE" | "TASK" | "PROJECT";
  id: string;
  title: string;
  workspace: { id: string; name: string };
  discussionId: string | null;
  conversationId?: string | null;
};

const RESULT_GROUP = { DECISION: "Decisions", TASK: "Tasks", PROJECT: "Projects", PAGE: "Pages", DISCUSSION: "Discussions", COMMENT: "Replies", MESSAGE: "Messages" } as const;
const GROUP_ORDER = ["DECISION", "TASK", "PROJECT", "PAGE", "DISCUSSION", "COMMENT", "MESSAGE"] as const;

export function searchResultItems(hits: SearchHit[], hrefOf: (hit: SearchHit) => string): CommandItem[] {
  return GROUP_ORDER.flatMap((type) =>
    hits.filter((hit) => hit.type === type).map((hit) => ({
      id: `result-${hit.type}-${hit.id}`,
      group: RESULT_GROUP[hit.type],
      label: hit.type === "COMMENT" ? `Reply in ${hit.title}` : hit.type === "MESSAGE" ? `Message in ${hit.title}` : hit.title,
      hint: hit.workspace.name,
      href: hrefOf(hit),
    })),
  );
}

// The last item while typing: the same query on the full search page (FR-21).
export function seeAllResultsItem(query: string): CommandItem {
  const trimmed = query.trim();
  return { id: "see-all-results", group: "Search", label: `See all results for “${trimmed}”`, href: `/search?q=${encodeURIComponent(trimmed)}` };
}

