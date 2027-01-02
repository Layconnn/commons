"use client";

import { Plus } from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";

import type { BoardColumn as BoardColumnData, TaskListItem } from "@repo/validators/task";
import { COLUMN_PAGE, columnKey } from "@/lib/work/board";

// One column of the board (work FRD, F9.1, F9.3): its label and count, a
// + that opens the task form with the column's value, the cards (the first
// 50, then "Show more"), and a drop zone that works out where a dragged
// card lands from the pointer's height among the cards.
export type BoardColumnProps = {
  column: BoardColumnData;
  headingId: string;
  // On phones only the chosen column shows (F9.4).
  hiddenOnPhone: boolean;
  draggingId: string | null;
  canAdd: boolean;
  onAdd: (column: BoardColumnData) => void;
  onDropCard: (taskId: string, index: number) => void;
  renderCard: (task: TaskListItem) => ReactNode;
};

// The index a card dropped at pointer height `y` takes among the column's
// cards (their vertical middles), leaving out the card being dragged.
export function dropIndex(middles: readonly number[], y: number): number {
  const index = middles.findIndex((middle) => y < middle);
  return index < 0 ? middles.length : index;
}

export function BoardColumn({ column, headingId, hiddenOnPhone, draggingId, canAdd, onAdd, onDropCard, renderCard }: BoardColumnProps) {
  const [over, setOver] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const cards = expanded ? column.cards : column.cards.slice(0, COLUMN_PAGE);
  const hidden = column.cards.length - cards.length;
  const others = column.count - column.cards.length;

  const indexAt = (event: DragEvent<HTMLElement>) => {
    const list = event.currentTarget.querySelector("ul");
    const items = Array.from(list?.querySelectorAll<HTMLElement>(":scope > li") ?? []).filter((item) => item.dataset.taskId !== draggingId);
    return dropIndex(items.map((item) => { const box = item.getBoundingClientRect(); return box.top + box.height / 2; }), event.clientY);
  };

  return <section
    aria-labelledby={headingId}
    data-column={columnKey(column.value)}
    onDragOver={(event) => {
      if (!draggingId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setOver(indexAt(event));
    }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); }}
    onDrop={(event) => {
      const taskId = event.dataTransfer.getData("text/x-commons-task") || draggingId;
      if (!taskId) return;
      event.preventDefault();
      const index = indexAt(event);
      setOver(null);
      onDropCard(taskId, index);
    }}
    className={`${hiddenOnPhone ? "hidden sm:flex" : "flex"} max-h-full w-full min-w-0 shrink-0 flex-col transition-colors duration-150 ease-out sm:w-[18.5rem] ${over !== null ? "bg-surface-active" : ""}`}
  >
    <header className="flex min-h-11 items-center gap-2 border-b border-border">
      <h3 id={headingId} className="m-0 min-w-0 flex-1 truncate type-card-title">{column.label}</h3>
      <span className="text-sm tabular-nums text-text-muted" aria-label={`${column.count} ${column.count === 1 ? "task" : "tasks"}`}>{column.count}</span>
      {canAdd ? <button
        type="button"
        onClick={() => onAdd(column)}
        aria-label={`New task in ${column.label}`}
        className="grid size-9 pointer-coarse:size-11 place-items-center rounded-md text-text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <Plus size={15} aria-hidden="true" />
      </button> : null}
    </header>
    <ul className="m-0 flex min-h-16 list-none flex-col gap-2 overflow-y-auto px-0.5 pb-1 pt-3 sm:max-h-[calc(100dvh-20rem)]">
      {cards.map((task, index) => <li key={task.id} data-task-id={task.id} className="relative">
        {over === index && draggingId !== task.id ? <span aria-hidden="true" className="absolute -top-1.5 left-1 right-1 h-0.5 bg-focus-ring" /> : null}
        {renderCard(task)}
      </li>)}
      {over !== null && over >= cards.length ? <li aria-hidden="true" className="h-0.5 bg-focus-ring" /> : null}
      {!cards.length ? <li className="py-2 text-sm text-text-muted">No tasks</li> : null}
    </ul>
    {hidden > 0 ? <button type="button" onClick={() => setExpanded(true)} className="mt-2 min-h-9 pointer-coarse:min-h-11 rounded-md px-2 text-left text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
      Show {hidden} more
    </button> : null}
    {others > 0 ? <p className="m-0 mt-2 px-2 text-xs text-text-muted">{others} more not shown. Narrow the filters to see them.</p> : null}
  </section>;
}
