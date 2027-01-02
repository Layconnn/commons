import { describe, expect, it } from "vitest";

import type { BoardColumn, TaskListItem } from "@repo/validators/task";
import { applyMove, cardValue, columnLabel, moveInput, neighbours, spotAnnouncement, spotOf, stepSpot } from "./board";

const W = "c000000000000000000000001";

function card(id: string, status: TaskListItem["status"], extra: Partial<TaskListItem> = {}): TaskListItem {
  return {
    id, workspaceId: W, key: `COM-${id.slice(-2)}`, number: Number(id.slice(-2)), title: `Task ${id}`, status, priority: "NONE", estimate: null,
    position: id, assignee: null, dueOn: null, decision: null, project: null, cycle: null, pullRequest: null,
    createdAt: new Date("2027-01-01"), updatedAt: new Date("2027-01-01"), ...extra,
  };
}

function board(): BoardColumn[] {
  const todo = [card("c00000000000000000000aa01", "TODO"), card("c00000000000000000000aa02", "TODO"), card("c00000000000000000000aa03", "TODO")];
  const doing = [card("c00000000000000000000aa04", "IN_PROGRESS")];
  return [
    { value: "TODO", label: "Todo", count: todo.length, cards: todo, more: false },
    { value: "IN_PROGRESS", label: "In progress", count: doing.length, cards: doing, more: false },
    { value: "DONE", label: "Done", count: 0, cards: [], more: false },
  ];
}

const [a, b, c] = ["c00000000000000000000aa01", "c00000000000000000000aa02", "c00000000000000000000aa03"];
const d = "c00000000000000000000aa04";

describe("board moves (FR-35, FR-37)", () => {
  it("sends the grouped field only when the column changes, with the new neighbours", () => {
    expect(moveInput(W, board(), "status", a, { column: "IN_PROGRESS", index: 1 }, true)).toEqual({ workspaceId: W, taskId: a, status: "IN_PROGRESS", beforeId: d, afterId: null });
    expect(moveInput(W, board(), "status", a, { column: "DONE", index: 0 }, true)).toEqual({ workspaceId: W, taskId: a, status: "DONE", beforeId: null, afterId: null });
    // Within a column: only the neighbours.
    expect(moveInput(W, board(), "status", a, { column: "TODO", index: 2 }, true)).toEqual({ workspaceId: W, taskId: a, beforeId: c, afterId: null });
    expect(moveInput(W, board(), "status", c, { column: "TODO", index: 0 }, true)).toEqual({ workspaceId: W, taskId: c, beforeId: null, afterId: a });
  });

  it("sends nothing for a drop where the card already is, or a reorder without manual order", () => {
    expect(moveInput(W, board(), "status", b, { column: "TODO", index: 1 }, true)).toBeNull();
    expect(moveInput(W, board(), "status", b, { column: "TODO", index: 0 }, false)).toBeNull();
    expect(moveInput(W, board(), "status", "c00000000000000000000zz99", { column: "TODO", index: 0 }, true)).toBeNull();
  });

  it("maps priority and assignee boards to their field", () => {
    const columns: BoardColumn[] = [
      { value: "c00000000000000000000bb01", label: "Ada", count: 1, cards: [card(a, "TODO", { assignee: { id: "c00000000000000000000bb01", label: "Ada", avatarKey: null, member: true } })], more: false },
      { value: null, label: "No one", count: 0, cards: [], more: false },
    ];
    expect(moveInput(W, columns, "assignee", a, { column: "none", index: 0 }, false)).toEqual({ workspaceId: W, taskId: a, assigneeId: null });
    const priorities: BoardColumn[] = [
      { value: "URGENT", label: "Urgent", count: 0, cards: [], more: false },
      { value: "NONE", label: "No priority", count: 1, cards: [card(a, "TODO")], more: false },
    ];
    expect(moveInput(W, priorities, "priority", a, { column: "URGENT", index: 0 }, true)).toEqual({ workspaceId: W, taskId: a, priority: "URGENT", beforeId: null, afterId: null });
  });

  it("applies a move at once: the card changes field, column and place, and counts follow", () => {
    const next = applyMove(board(), "status", a, { column: "IN_PROGRESS", index: 0 });
    expect(next[0]!.cards.map((task) => task.id)).toEqual([b, c]);
    expect(next[0]!.count).toBe(2);
    expect(next[1]!.cards.map((task) => task.id)).toEqual([a, d]);
    expect(next[1]!.cards[0]!.status).toBe("IN_PROGRESS");
    expect(next[1]!.count).toBe(2);
    const reordered = applyMove(board(), "status", a, { column: "TODO", index: 2 });
    expect(reordered[0]!.cards.map((task) => task.id)).toEqual([b, c, a]);
    expect(reordered[0]!.count).toBe(3);
  });

  it("finds neighbours at the edges", () => {
    const cards = [{ id: "x" }, { id: "y" }];
    expect(neighbours(cards, 0)).toEqual({ beforeId: null, afterId: "x" });
    expect(neighbours(cards, 1)).toEqual({ beforeId: "x", afterId: "y" });
    expect(neighbours(cards, 9)).toEqual({ beforeId: "y", afterId: null });
  });

  it("labels columns and reads a card's value", () => {
    expect(columnLabel("status", "IN_REVIEW")).toBe("In review");
    expect(columnLabel("priority", "NONE")).toBe("No priority");
    expect(columnLabel("assignee", null)).toBe("No one");
    expect(columnLabel("assignee", "u1", new Map([["u1", "Ada"]]))).toBe("Ada");
    expect(cardValue(card(a, "DONE", { priority: "HIGH" }), "priority")).toBe("HIGH");
    expect(cardValue(card(a, "DONE"), "assignee")).toBeNull();
  });
});

describe("keyboard steps and announcements (FR-36)", () => {
  it("moves within a column and across columns, and stops at the edges", () => {
    const columns = board();
    const start = spotOf(columns, a)!;
    expect(start).toEqual({ column: "TODO", index: 0 });
    expect(stepSpot(columns, a, start, "up")).toEqual(start);
    expect(stepSpot(columns, a, start, "down")).toEqual({ column: "TODO", index: 1 });
    expect(stepSpot(columns, a, { column: "TODO", index: 2 }, "down")).toEqual({ column: "TODO", index: 2 });
    expect(stepSpot(columns, a, { column: "TODO", index: 2 }, "right")).toEqual({ column: "IN_PROGRESS", index: 1 });
    expect(stepSpot(columns, a, start, "left")).toEqual(start);
    expect(stepSpot(columns, a, { column: "DONE", index: 0 }, "right")).toEqual({ column: "DONE", index: 0 });
  });

  it("announces the key, the column and the position", () => {
    const columns = board();
    expect(spotAnnouncement(columns, a, "COM-01", { column: "TODO", index: 1 })).toBe("COM-01, Todo, position 2 of 3");
    expect(spotAnnouncement(columns, a, "COM-01", { column: "IN_PROGRESS", index: 1 })).toBe("COM-01, In progress, position 2 of 2");
    expect(spotAnnouncement(columns, a, "COM-01", { column: "DONE", index: 0 })).toBe("COM-01, Done, position 1 of 1");
  });
});
