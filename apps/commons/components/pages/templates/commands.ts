import type { CommandContext, CommandItem } from "@/components/command/commandItems";

// Cmd-K (knowledge FRD, F6; TDD, Slots: "New page from template"): opens the
// Templates page of the current workspace, where choosing one creates the page.
export function templateItems(context: CommandContext): CommandItem[] {
  const ws = context.workspace;
  if (!ws) return [];
  return [{
    id: "new-page-from-template",
    group: "Actions",
    label: "New page from template",
    hint: ws.name,
    keywords: "templates proposal meeting notes spec retrospective one-on-one weekly update create page doc",
    href: `/workspace/${ws.id}/pages/templates`,
  }];
}
