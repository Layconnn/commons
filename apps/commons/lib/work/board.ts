import type { BoardColumn, BoardGroup, MoveTaskInput, TaskListItem, TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";

import { PRIORITY_LABELS, STATUS_LABELS } from "./labels";

// Board moves as pure functions (work FRD, F9, FR-35 to FR-37), shared by
// the board (optimistic moves, keyboard pick-up) and its tests. A column is
// one value of the grouped field; cards in a column are in manual order
// (position, then id), the order task.board returns.

// How many cards a column shows before "Show more" (F9.1).
export const COLUMN_PAGE = 50;

// A column's value as a stable string key ("none" for No one).
export const NO_ONE = "none";
export function columnKey(value: string | null): string {
  return value ?? NO_ONE;
}

// The value of the grouped field a card has.
export function cardValue(task: Pick<TaskListItem, "status" | "priority" | "assignee">, group: BoardGroup): string | null {
  switch (group) {
    case "status": return task.status;
    case "priority": return task.priority;
    case "assignee": return task.assignee?.id ?? null;
  }
}

export function columnLabel(group: BoardGroup, value: string | null, members: ReadonlyMap<string, string> = new Map()): string {
  if (group === "status") return STATUS_LABELS[value as TaskStatusValue] ?? String(value);
  if (group === "priority") return PRIORITY_LABELS[value as TaskPriorityValue] ?? String(value);
  return value ? members.get(value) ?? "Former member" : "No one";
}

// Where a card lands: its column, and its index there after the move.
export type BoardSpot = { column: string; index: number };

// The neighbours a move sends (task.move beforeId and afterId): the card
// just above the moved card in its new column, and the card just below
// (null at the start or the end). `cards` is the target column without the
// moved card.
export function neighbours(cards: readonly Pick<TaskListItem, "id">[], index: number): { beforeId: string | null; afterId: string | null } {
  const at = Math.max(0, Math.min(index, cards.length));
  return { beforeId: cards[at - 1]?.id ?? null, afterId: cards[at]?.id ?? null };
}

// The task.move input for dropping `taskId` at `spot`. Only the grouped
// field is sent, and only when the column changes; positions only under
// manual order.
export function moveInput(
  workspaceId: string,
  columns: readonly BoardColumn[],
  group: BoardGroup,
  taskId: string,
  spot: BoardSpot,
  manual: boolean,
): MoveTaskInput | null {
  const from = columns.find((column) => column.cards.some((card) => card.id === taskId));
  const to = columns.find((column) => columnKey(column.value) === spot.column);
  if (!from || !to) return null;
  const sameColumn = from === to;
  const rest = to.cards.filter((card) => card.id !== taskId);
  const currentIndex = from.cards.findIndex((card) => card.id === taskId);
  if (sameColumn && (!manual || currentIndex === Math.min(spot.index, rest.length))) return null;
  const input: MoveTaskInput = { workspaceId, taskId };
  if (!sameColumn) {
    if (group === "status") input.status = to.value as TaskStatusValue;
    else if (group === "priority") input.priority = to.value as TaskPriorityValue;
    else input.assigneeId = to.value;
  }
  if (manual) Object.assign(input, neighbours(rest, spot.index));
  return input;
}

// The board after a move, applied at once (FR-35: the move shows
// immediately and reverts if refused). Counts follow the cards.
export function applyMove(columns: readonly BoardColumn[], group: BoardGroup, taskId: string, spot: BoardSpot, member?: TaskListItem["assignee"]): BoardColumn[] {
  const card = columns.flatMap((column) => column.cards).find((candidate) => candidate.id === taskId);
  const target = columns.find((column) => columnKey(column.value) === spot.column);
  if (!card || !target) return [...columns];
  const moved: TaskListItem = { ...card };
  if (group === "status") moved.status = target.value as TaskStatusValue;
  if (group === "priority") moved.priority = target.value as TaskPriorityValue;
  if (group === "assignee") moved.assignee = target.value ? member ?? card.assignee : null;
  return columns.map((column) => {
    const without = column.cards.filter((candidate) => candidate.id !== taskId);
    const had = without.length !== column.cards.length;
    if (column !== target) return had ? { ...column, cards: without, count: Math.max(0, column.count - 1) } : column;
    const at = Math.max(0, Math.min(spot.index, without.length));
    return { ...column, cards: [...without.slice(0, at), moved, ...without.slice(at)], count: had ? column.count : column.count + 1 };
  });
}

// Where a card is now.
export function spotOf(columns: readonly BoardColumn[], taskId: string): BoardSpot | null {
  for (const column of columns) {
    const index = column.cards.findIndex((card) => card.id === taskId);
    if (index >= 0) return { column: columnKey(column.value), index };
  }
  return null;
}

// A keyboard step while a card is picked up (FR-36): Up and Down move within
// the column, Left and Right to the neighbouring column (keeping the row
// where it can). Steps past an edge stay put.
export type BoardStep = "up" | "down" | "left" | "right";

export function stepSpot(columns: readonly BoardColumn[], taskId: string, spot: BoardSpot, step: BoardStep): BoardSpot {
  const keys = columns.map((column) => columnKey(column.value));
  const columnIndex = keys.indexOf(spot.column);
  if (columnIndex < 0) return spot;
  const sizeOf = (index: number) => columns[index]!.cards.filter((card) => card.id !== taskId).length;
  if (step === "up") return { ...spot, index: Math.max(0, spot.index - 1) };
  if (step === "down") return { ...spot, index: Math.min(sizeOf(columnIndex), spot.index + 1) };
  const next = columnIndex + (step === "left" ? -1 : 1);
  if (next < 0 || next >= columns.length) return spot;
  return { column: keys[next]!, index: Math.min(spot.index, sizeOf(next)) };
}

// The announcement for a card at a spot (F9.3): "COM-42, In progress,
// position 2 of 5".
export function spotAnnouncement(columns: readonly BoardColumn[], taskId: string, key: string, spot: BoardSpot): string {
  const column = columns.find((candidate) => columnKey(candidate.value) === spot.column);
  if (!column) return key;
  const size = column.cards.filter((card) => card.id !== taskId).length + 1;
  return `${key}, ${column.label}, position ${Math.min(spot.index, size - 1) + 1} of ${size}`;
}
