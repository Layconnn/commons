import { ASK_QUESTION_MIN } from "@repo/validators/intelligence";

import type { CommandContext, CommandItem } from "@/components/command/commandItems";

import { askHref } from "./askSession";

// Cmd-K "Ask Commons…" and "Ask Commons about '<text>'" (H6 FRD, F4.1,
// FR-25), for the current workspace. Tab on a typed question runs the second
// one (CommandPalette). Absent when the member hides AI features (FR-4).
export const ASK_ABOUT_COMMAND_ID = "ask-commons-about";
const SHOWN_CHARS = 60;

export function askCommandItems(context: CommandContext, query = ""): CommandItem[] {
  const ws = context.workspace;
  if (!ws || context.aiHidden) return [];
  const items: CommandItem[] = [];
  const text = query.replace(/\s+/g, " ").trim();
  if (text.length >= ASK_QUESTION_MIN) {
    const shown = text.length > SHOWN_CHARS ? `${text.slice(0, SHOWN_CHARS - 1).trimEnd()}…` : text;
    items.push({
      id: ASK_ABOUT_COMMAND_ID,
      group: "Actions",
      label: `Ask Commons about “${shown}”`,
      hint: ws.name,
      // The whole question matches, so the item stays while any of it is typed.
      keywords: `ask ai question ${text}`,
      href: askHref(ws.id, { question: text }),
    });
  }
  items.push({ id: "ask-commons", group: "Actions", label: "Ask Commons…", hint: ws.name, keywords: "ask ai question answer what did we decide why", href: askHref(ws.id) });
  return items;
}
