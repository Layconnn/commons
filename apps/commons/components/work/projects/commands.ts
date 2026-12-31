import type { CommandContext, CommandItem } from "@/components/command/commandItems";

// Projects in Cmd-K (work FRD, F8.1): "New project" (the Projects page opens
// its form for ?new=1) and the Projects page itself. Projects match by name
// through the live search results (the PROJECT branch of search).
export function projectItems(context: CommandContext): CommandItem[] {
  const ws = context.workspace;
  if (!ws) return [];
  const base = `/workspace/${ws.id}/projects`;
  return [
    { id: "new-project", group: "Actions", label: "New project", hint: ws.name, keywords: "create add work plan roadmap initiative", href: `${base}?new=1` },
    { id: "open-projects", group: "Actions", label: "Open projects", hint: ws.name, keywords: "work plans boards initiatives all browse", href: base },
  ];
}
