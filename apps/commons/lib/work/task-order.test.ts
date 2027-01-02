import { describe, expect, it } from "vitest";

import { parseFilters, serializeFilters, viewHref } from "../decision-filters";
import { dueMoment, zoneDayKey } from "./due";
import { describeTaskState, parseTaskQuery, serializeTaskQuery, DEFAULT_TASK_STATE } from "./task-filters";
import { cursorStart, dueBucket, encodeTaskCursor, groupCounts, orderTasks, type OrderableTask } from "./task-order";

// The Tasks page's order, groups, cursor and address (work FRD, F2, FR-5,
// FR-7, FR-8) and when a due task is announced (FR-11).

const at = (day: number) => new Date(Date.UTC(2027, 0, day));
let next = 0;
const task = (overrides: Partial<OrderableTask>): OrderableTask => {
  next += 1;
  return {
    id: `t${next}`, number: next, status: "TODO", priority: "NONE", position: String(50 + next), dueOn: null,
    createdAt: at(1), updatedAt: at(1), assigneeId: null, projectId: null, decisionId: null, ...overrides,
  };
};

describe("orderTasks and groupCounts", () => {
  it("groups by status in board order, and manual order follows positions within a status", () => {
    const done = task({ status: "DONE", position: "10" });
    const late = task({ status: "TODO", position: "60" });
    const early = task({ status: "TODO", position: "55" });
    const backlog = task({ status: "BACKLOG", position: "90" });
    expect(orderTasks([done, late, early, backlog], "status", "manual").map((row) => row.id)).toEqual([backlog.id, early.id, late.id, done.id]);
    expect(groupCounts([done, late, early, backlog], "status")).toEqual([{ value: "BACKLOG", count: 1 }, { value: "TODO", count: 2 }, { value: "DONE", count: 1 }]);
  });

  it("puts Urgent first and No priority last; sorts by due date with undated last", () => {
    const none = task({ priority: "NONE", dueOn: at(3) });
    const urgent = task({ priority: "URGENT" });
    const low = task({ priority: "LOW", dueOn: at(2) });
    expect(orderTasks([none, urgent, low], "priority", "manual").map((row) => row.id)).toEqual([urgent.id, low.id, none.id]);
    expect(orderTasks([none, urgent, low], "none", "due").map((row) => row.id)).toEqual([low.id, none.id, urgent.id]);
  });

  it("orders assignees and projects by name with nobody last, and decisions newest number first", () => {
    const zed = task({ assigneeId: "u-z" });
    const amy = task({ assigneeId: "u-a" });
    const nobody = task({ assigneeId: null });
    const labels = { assignees: new Map([["u-z", "Zed"], ["u-a", "Amy"]]) };
    expect(orderTasks([nobody, zed, amy], "assignee", "manual", labels).map((row) => row.id)).toEqual([amy.id, zed.id, nobody.id]);
    const old = task({ decisionId: "d1" });
    const recent = task({ decisionId: "d9" });
    expect(orderTasks([old, recent], "decision", "manual", { decisions: new Map([["d1", 1], ["d9", 9]]) }).map((row) => row.id)).toEqual([recent.id, old.id]);
  });

  it("sorts created and updated newest first, keeping creation order on ties", () => {
    const a = task({ createdAt: at(1), updatedAt: at(5) });
    const b = task({ createdAt: at(3), updatedAt: at(2) });
    const c = task({ createdAt: at(3), updatedAt: at(2) });
    expect(orderTasks([a, b, c], "none", "created").map((row) => row.id)).toEqual([b.id, c.id, a.id]);
    expect(orderTasks([a, b, c], "none", "updated").map((row) => row.id)).toEqual([a.id, b.id, c.id]);
  });
});

describe("the cursor", () => {
  const rows = ["a", "b", "c", "d"].map((id) => ({ id }));
  it("continues after the last row shown, even when rows moved", () => {
    expect(cursorStart(undefined, rows)).toBe(0);
    expect(cursorStart(encodeTaskCursor(2, "b"), rows)).toBe(2);
    expect(cursorStart(encodeTaskCursor(2, "b"), [{ id: "x" }, ...rows])).toBe(3);
    // The row is gone: the offset.
    expect(cursorStart(encodeTaskCursor(2, "gone"), rows)).toBe(2);
    expect(cursorStart("not-a-cursor", rows)).toBe(0);
  });
});

describe("due dates", () => {
  const today = at(10);
  it("buckets My tasks by the member's day", () => {
    expect(dueBucket(null, today)).toBe("none");
    expect(dueBucket(at(9), today)).toBe("overdue");
    expect(dueBucket(at(10), today)).toBe("today");
    expect(dueBucket(at(16), today)).toBe("week");
    expect(dueBucket(at(17), today)).toBe("later");
    expect(dueBucket("2027-01-10T00:00:00.000Z", today)).toBe("today");
  });

  it("announces a task on its due day from 08:00 in the assignee's zone, never late", () => {
    const due = new Date("2031-05-07T00:00:00.000Z");
    expect(zoneDayKey(new Date("2031-05-06T23:30:00Z"), "Asia/Tokyo")).toBe("2031-05-07");
    expect(dueMoment(due, new Date("2031-05-06T22:30:00Z"), "Asia/Tokyo")).toBe("wait");
    expect(dueMoment(due, new Date("2031-05-06T23:30:00Z"), "Asia/Tokyo")).toBe("notify");
    expect(dueMoment(due, new Date("2031-05-07T07:59:00Z"), "UTC")).toBe("wait");
    expect(dueMoment(due, new Date("2031-05-07T08:00:00Z"), null)).toBe("notify");
    expect(dueMoment(due, new Date("2031-05-08T09:00:00Z"), "UTC")).toBe("missed");
    // New York is still on the 6th at 23:30 UTC.
    expect(dueMoment(due, new Date("2031-05-06T23:30:00Z"), "America/New_York")).toBe("wait");
    // An unknown zone counts as UTC.
    expect(dueMoment(due, new Date("2031-05-07T09:00:00Z"), "Not/AZone")).toBe("notify");
  });
});

describe("the Tasks page address and saved views (FR-7)", () => {
  it("reads and writes every part, leaving defaults out, in a fixed order", () => {
    const { state, dropped } = parseTaskQuery("?sort=due&status=IN_PROGRESS,TODO&tab=active&assignee=me&q=search&layout=board&view=c123&new=1");
    expect(dropped).toEqual([]);
    expect(state).toEqual({ tab: "active", filters: { statuses: ["TODO", "IN_PROGRESS"], assignee: "me", query: "search" }, group: "status", sort: "due", layout: "board" });
    expect(serializeTaskQuery(state)).toBe("tab=active&status=TODO%2CIN_PROGRESS&assignee=me&q=search&sort=due&layout=board");
    expect(serializeTaskQuery(DEFAULT_TASK_STATE)).toBe("");
  });

  it("drops unknown keys and values and reports them", () => {
    const { state, dropped } = parseTaskQuery("status=DONE,NOPE&priority=URGENT&color=red&group=weird&decision=none");
    expect(state.filters).toEqual({ priorities: ["URGENT"], decision: "none" });
    expect(dropped).toEqual(["status", "color", "group"]);
  });

  it("describes a state for the saved-view dialog", () => {
    expect(describeTaskState(DEFAULT_TASK_STATE)).toBeNull();
    expect(describeTaskState(parseTaskQuery("tab=backlog&assignee=none&priority=URGENT&group=assignee").state)).toBe("Backlog, Assignee: No one, Priority: Urgent, grouped by assignee");
  });

  it("is what the shared filter codec stores for page TASKS", () => {
    const parsed = parseFilters("assignee=me&status=TODO&owner=none", "TASKS");
    expect(parsed.dropped).toEqual(["owner"]);
    expect(serializeFilters(parsed.filters, "TASKS")).toBe("status=TODO&assignee=me");
    expect(viewHref("w1", "TASKS", "tab=backlog&junk=1")).toBe("/workspace/w1/tasks?tab=backlog");
    // Decision pages are untouched.
    expect(serializeFilters(parseFilters("status=DECIDED&tab=active", "DECISIONS").filters, "DECISIONS")).toBe("status=DECIDED");
  });
});
