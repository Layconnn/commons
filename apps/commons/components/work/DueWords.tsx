import { dueState } from "@/lib/pages/meeting";
import { dueText } from "@/components/work/tasks/DueDateMenu";

// A due date in a row: "Tomorrow", "12 Jan", with overdue in words for
// assistive technology. Closed items are never overdue.
export function DueWords({ due, open = true, today }: { due: Date | string | null; open?: boolean; today: Date }) {
  const words = dueText(due, today);
  if (!due) return <span className="text-text-muted">{words}</span>;
  const overdue = open && dueState(due, today) === "overdue";
  return <time dateTime={new Date(due).toISOString().slice(0, 10)} className={overdue ? "font-semibold text-danger" : ""}>{words}{overdue ? <span className="sr-only">, overdue</span> : null}</time>;
}
