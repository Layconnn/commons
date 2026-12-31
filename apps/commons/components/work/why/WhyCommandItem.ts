import type { CommandContext, CommandItem } from "@/components/command/commandItems";

// "Why is this here?" in Cmd-K (work FRD, F14.1): the lookup page, and the
// same action when the query is a GitHub pull request, issue or commit URL.
//
// Cross-row stub (row 1): row 8 replaces the body. Until then it adds nothing.
export function whyCommandItems(context: CommandContext, query = ""): CommandItem[] {
  void context;
  void query;
  return [];
}
