"use client";

import { ArrowRightLeft } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";

import type { BoardColumn as BoardColumnData, BoardGroup, TaskFilters, TaskListItem } from "@repo/validators/task";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { RowMenu } from "@/components/ui/RowMenu";
import { taskName, useTaskMenu } from "@/components/work/tasks/TaskActions";
import { TaskForm, type TaskFormDefaults } from "@/components/work/tasks/TaskForm";
import { applyMove, columnKey, moveInput, spotOf, type BoardSpot } from "@/lib/work/board";
import { trpc } from "@/lib/trpc/api-client";

import { BoardColumn } from "./BoardColumn";
import { MoveDialog } from "./MoveDialog";
import { TaskCard } from "./TaskCard";
import { useBoardKeyboard } from "./useBoardKeyboard";

// The board view (work FRD, F9, FR-35 to FR-37): columns by status, assignee
// or priority; drag, keyboard pick-up with polite announcements, and each
// card's menu of actions, with a dialog to move it; columns scroll inside the board; one column with a switcher on
// phones. A move is one task.move request and shows at once; if the server
// refuses it the card goes back and the board says why. Cards are always in
// manual order on the board, so a move also places the card between its new
// neighbours (FR-37). Live: task.changed refetches task.board
// (lib/live/rules.ts), so a teammate's move arrives without a reload.
export type BoardProps = {
  workspaceId: string;
  filters: TaskFilters;
  group: BoardGroup;
  showCanceled?: boolean;
  // What a column's + puts in the task form besides the column's value: a
  // project page passes the project and, when it serves one decision, that
  // decision (FR-34).
  newTaskDefaults?: TaskFormDefaults;
  // Names the board region: "Tasks board", "Search project board".
  label?: string;
};

const GROUP_NAMES: Record<BoardGroup, string> = { status: "status", assignee: "assignee", priority: "priority" };

export function Board({ workspaceId, filters, group, showCanceled = false, newTaskDefaults, label = "Tasks board" }: BoardProps) {
  const id = useId();
  const utils = trpc.useUtils();
  const input = { workspaceId, filters, group, showCanceled };
  const board = trpc.task.board.useQuery(input, { staleTime: 10_000 });
  const [override, setOverride] = useState<BoardColumnData[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [phoneColumn, setPhoneColumn] = useState<string | null>(null);
  const taskMenu = useTaskMenu();
  const [moving, setMoving] = useState<TaskListItem | null>(null);
  const [adding, setAdding] = useState<TaskFormDefaults | null>(null);
  const move = trpc.task.move.useMutation();

  const columns = useMemo(() => override ?? board.data?.columns ?? [], [override, board.data]);

  const commit = useCallback((taskId: string, spot: BoardSpot) => {
    const request = moveInput(workspaceId, columns, group, taskId, spot, true);
    if (!request) return;
    const target = columns.find((column) => columnKey(column.value) === spot.column);
    // The new assignee as cards show them: from another of their cards, or the column.
    const member: TaskListItem["assignee"] = group === "assignee" && target?.value
      ? columns.flatMap((column) => column.cards).find((card) => card.assignee?.id === target.value)?.assignee
        ?? { id: target.value, label: target.label, avatarKey: null, member: true }
      : null;
    setError(null);
    setOverride(applyMove(columns, group, taskId, spot, member));
    move.mutate(request, {
      onError: (failure) => {
        setOverride(null);
        setError(`That move didn't save: ${failure.message}`);
      },
      onSettled: async () => {
        await utils.task.board.invalidate({ workspaceId });
        setOverride(null);
      },
    });
  }, [columns, group, move, utils, workspaceId]);

  const keyboard = useBoardKeyboard({ columns, group, onDrop: commit });
  const shown = keyboard.shown;
  const hintId = `${id}-hint`;
  const visiblePhone = phoneColumn && shown.some((column) => columnKey(column.value) === phoneColumn) ? phoneColumn : shown[0] ? columnKey(shown[0].value) : null;

  if (board.isLoading) return <LoadingState label="Loading board…" />;
  if (board.error) return <ErrorState title="The board didn't load" description={board.error.message} onRetry={() => void board.refetch()} retrying={board.isFetching} />;

  const total = shown.reduce((sum, column) => sum + column.count, 0);
  const addIn = (column: BoardColumnData) => {
    const value: TaskFormDefaults = group === "status" ? { status: column.value as TaskFormDefaults["status"] }
      : group === "priority" ? { priority: column.value as TaskFormDefaults["priority"] }
        : { assigneeId: column.value };
    setAdding({ ...newTaskDefaults, ...value });
  };

  return <div className="flex min-w-0 flex-col gap-3">
    <p id={hintId} className="sr-only">Press Space to pick up a card, the arrow keys to move it, Space to drop it and Escape to cancel. The menu on each card can move it too.</p>
    <div aria-live="polite" aria-atomic="true" className="sr-only">{keyboard.announcement}</div>
    {error ? <p role="alert" className="m-0 rounded-lg border border-danger/30 bg-surface-subtle px-3.5 py-2.5 text-sm text-danger">{error}</p> : null}
    {board.data?.truncated ? <p className="m-0 border-y border-border py-3 text-text-secondary">This board shows the first 500 tasks. Narrow the filters to see the rest.</p> : null}

    <label className="flex items-center gap-2 text-sm text-text-secondary sm:hidden">
      <span className="shrink-0">Column</span>
      <select value={visiblePhone ?? ""} onChange={(event) => setPhoneColumn(event.target.value)} className="min-h-9 pointer-coarse:min-h-11 w-full min-w-0 rounded-sm border border-control-border bg-surface px-2.5 text-sm text-text-primary">
        {shown.map((column) => <option key={columnKey(column.value)} value={columnKey(column.value)}>{column.label} ({column.count})</option>)}
      </select>
    </label>

    {/* relative: hidden labels in columns past the edge stay inside the scrolling region (NFR-6). */}
    <div
      role="region"
      aria-label={`${label}, grouped by ${GROUP_NAMES[group]}, ${total} ${total === 1 ? "task" : "tasks"}`}
      tabIndex={0}
      className="relative flex min-w-0 items-start gap-5 overflow-x-auto pb-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      {shown.map((column) => {
        const key = columnKey(column.value);
        return <BoardColumn
          key={key}
          column={column}
          headingId={`${id}-col-${key}`}
          hiddenOnPhone={key !== visiblePhone}
          draggingId={draggingId}
          canAdd
          onAdd={addIn}
          onDropCard={(taskId, index) => { setDraggingId(null); commit(taskId, { column: key, index }); }}
          renderCard={(task) => {
            return <div onBlur={() => keyboard.onBlurCard(task.id)}>
              <TaskCard
                workspaceId={workspaceId}
                task={task}
                draggable
                pickedUp={keyboard.picked?.taskId === task.id || draggingId === task.id}
                onDragStart={(taskId) => { keyboard.cancel(); setDraggingId(taskId); }}
                onDragEnd={() => setDraggingId(null)}
                onKeyDown={keyboard.onCardKeyDown(task.id, task.key)}
                describedBy={hintId}
                menu={<RowMenu name={taskName(task)} actions={[
                  taskMenu.openTask(task),
                  { key: "move", label: "Move on the board", icon: ArrowRightLeft, onSelect: () => setMoving(task) },
                  ...taskMenu.actions(task),
                ]} />}
              />
            </div>;
          }}
        />;
      })}
    </div>
    {moving ? <MoveDialog title={`Move ${moving.key}`} name={moving.title} columns={shown} current={spotOf(shown, moving.id) ?? { column: shown[0] ? columnKey(shown[0].value) : "", index: 0 }} onClose={() => setMoving(null)} onMove={(next) => {
      commit(moving.id, next);
      const target = shown.find((candidate) => columnKey(candidate.value) === next.column);
      keyboard.setAnnouncement(`${moving.key} moved to ${target?.label ?? "the column"}.`);
    }} /> : null}
    {taskMenu.dialogs}
    {adding ? <TaskForm workspaceId={workspaceId} open onClose={() => setAdding(null)} defaults={adding} onCreated={() => void utils.task.board.invalidate({ workspaceId })} /> : null}
  </div>;
}
