import { TASK_KEY_PATTERN } from "@repo/validators/task";

import type { CommandContext, CommandItem } from "@/components/command/commandItems";

// Tasks in Cmd-K (work FRD, F1.1, FR-13): "New task" (the Tasks page opens
// the form on ?new=1), the Tasks page and My tasks, and, when the query is a
// key such as COM-42 (old prefixes too: the task page resolves aliases), the
// task itself. Matching tasks by words come from the live search results.
export function taskItems(context: CommandContext): CommandItem[] {
  const ws = context.workspace;
  const items: CommandItem[] = [];
  const query = context.query?.trim() ?? "";
  if (ws && TASK_KEY_PATTERN.test(query)) {
    const key = query.toUpperCase();
    items.push({ id: `task-key-${key}`, group: "Tasks", label: `Open ${key}`, hint: ws.name, keywords: `${key.toLowerCase()} task key`, href: `/workspace/${ws.id}/tasks/${key}` });
  }
  if (ws) {
    const base = `/workspace/${ws.id}/tasks`;
    items.push(
      { id: "new-task", group: "Actions", label: "New task", hint: ws.name, keywords: "create add todo issue work", href: `${base}?new=1` },
      { id: "open-tasks", group: "Actions", label: "Open tasks", hint: ws.name, keywords: "work todo issues list board", href: base },
    );
  }
  items.push({ id: "my-tasks", group: "Actions", label: "My tasks", keywords: "assigned to me todo work due", href: "/my-tasks" });
  return items;
}
