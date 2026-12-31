import type { CommandContext, CommandItem } from "@/components/command/commandItems";

// Cmd-K "Ask Commons…" and "Ask Commons about '<text>'" (H6 FRD, F4.1,
// FR-25), for the current workspace.
// Row 1 stub with the final signature: no items. Row 3 fills it.
export function askCommandItems(context: CommandContext, query = ""): CommandItem[] {
  void context;
  void query;
  return [];
}
