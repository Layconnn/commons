import type { CommandContext, CommandItem } from "@/components/command/commandItems";

// Cmd-K "Catch me up" for the current workspace (H6 FRD, F3.1, FR-24). What
// changed needs no AI, so the item shows whatever the AI state.
export function catchUpCommandItems(context: CommandContext): CommandItem[] {
  const ws = context.workspace;
  if (!ws) return [];
  return [{
    id: "catch-me-up",
    group: "Actions",
    label: "Catch me up",
    hint: ws.name,
    keywords: "what changed since last visit away news updates summary brief recap",
    href: `/workspace/${ws.id}/catch-up`,
  }];
}
