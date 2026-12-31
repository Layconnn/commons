import { describe, expect, it } from "vitest";

import type { TaskHistoryItem } from "@repo/validators/task";
import { dayLabel, historyLine, historySentence } from "./history";

// History lines (work FRD, F3.4, FR-16): every field applyTaskChanges
// writes, links, rule and GitHub actors, and fields this version does not
// know yet.

const line = (field: string, from: unknown, to: unknown, actor: Partial<TaskHistoryItem["actor"]> = {}): TaskHistoryItem => ({
  id: "e1", field, from, to, at: new Date("2027-01-02T10:00:00Z"),
  actor: { id: "ada", label: "Ada", ruleId: null, kind: "member", ...actor },
});

describe("historySentence", () => {
  it("describes every task field", () => {
    expect(historySentence(line("created", null, null))).toBe("created the task");
    expect(historySentence(line("title", "Old", "New"))).toBe("renamed the task from “Old” to “New”");
    expect(historySentence(line("description", null, null))).toBe("updated the description");
    expect(historySentence(line("status", "TODO", "IN_PROGRESS"))).toBe("changed status from Todo to In progress");
    expect(historySentence(line("priority", "NONE", "URGENT"))).toBe("changed priority from No priority to Urgent");
    expect(historySentence(line("estimate", null, 3))).toBe("set the estimate to 3 points");
    expect(historySentence(line("estimate", 1, 2))).toBe("changed the estimate from 1 point to 2 points");
    expect(historySentence(line("estimate", 2, null))).toBe("removed the estimate");
    expect(historySentence(line("assignee", null, { id: "s", label: "Sam" }))).toBe("assigned Sam");
    expect(historySentence(line("assignee", { id: "s", label: "Sam" }, { id: "a", label: "Ada" }))).toBe("reassigned from Sam to Ada");
    expect(historySentence(line("assignee", { id: "s", label: "Sam" }, null))).toBe("unassigned Sam");
    expect(historySentence(line("unassigned_left", { id: "s", label: "Sam" }, null))).toBe("unassigned Sam: left the workspace");
    expect(historySentence(line("due", null, "2027-01-04"))).toBe("set the due date to 4 Jan 2027");
    expect(historySentence(line("due", "2027-01-04", "2027-02-01"))).toBe("changed the due date from 4 Jan 2027 to 1 Feb 2027");
    expect(historySentence(line("due", "2027-01-04", null))).toBe("removed the due date");
    expect(historySentence(line("decision", null, { id: "d", number: 12, question: "Use Postgres?" }))).toBe("linked decision #12 “Use Postgres?”");
    expect(historySentence(line("decision", { id: "d", number: 12, question: "Use Postgres?" }, null))).toBe("unlinked decision #12 “Use Postgres?”");
    expect(historySentence(line("project", null, { id: "p", name: "Search" }))).toBe("moved the task to project “Search”");
    expect(historySentence(line("project", { id: "p", name: "Search" }, null))).toBe("removed the task from project “Search”");
    expect(historySentence(line("cycle", null, { id: "c", number: 3 }))).toBe("added the task to Cycle 3");
    expect(historySentence(line("cycle", { id: "c", number: 3 }, { id: "c4", number: 4 }))).toBe("moved the task from Cycle 3 to Cycle 4");
    expect(historySentence(line("cycle", { id: "c", number: 3 }, null))).toBe("removed the task from Cycle 3");
    expect(historySentence(line("carried_over", { id: "c", number: 3 }, { id: "c4", number: 4 }))).toBe("carried the task over from Cycle 3 to Cycle 4");
  });

  it("describes links, rule comments and unknown fields", () => {
    const pr = { kind: "PULL_REQUEST", repoFullName: "acme/web", number: 118, state: "MERGED" };
    expect(historySentence(line("link_added", null, pr))).toBe("linked pull request acme/web#118");
    expect(historySentence(line("link_removed", pr, null))).toBe("unlinked pull request acme/web#118");
    expect(historySentence(line("link_state", { ...pr, state: "OPEN" }, pr))).toBe("pull request acme/web#118 changed from Open to Merged");
    expect(historySentence(line("link", null, { kind: "COMMIT", repoFullName: "acme/web", sha: "abcdef1234" }))).toBe("linked commit acme/web@abcdef1");
    expect(historySentence(line("comment", null, { commentId: "c1" }))).toBe("commented");
    expect(historySentence(line("something_new", null, 1))).toBe("changed something new");
  });

  it("names deleted people and decisions without failing", () => {
    expect(historySentence(line("assignee", null, null))).toBe("unassigned a former member");
    expect(historySentence(line("decision", null, { id: "d", number: null, question: "" }))).toBe("linked decision a decision");
    expect(historySentence(line("status", "TODO", "BOGUS"))).toBe("changed status from Todo to none");
    expect(dayLabel("not a day")).toBe("a day");
  });
});

describe("historyLine", () => {
  it("leads with the actor: members, rules, GitHub and Commons", () => {
    expect(historyLine(line("status", "TODO", "IN_PROGRESS"))).toBe("Ada changed status from Todo to In progress");
    expect(historyLine(line("status", "TODO", "IN_PROGRESS", { id: null, label: "Commons automation · Move on PR", ruleId: "r1", kind: "rule" })))
      .toBe("Commons automation · Move on PR changed status from Todo to In progress");
    expect(historyLine(line("link_added", null, { kind: "PULL_REQUEST", repoFullName: "acme/web", number: 118 }, { id: null, label: "GitHub", kind: "github" })))
      .toBe("GitHub linked pull request acme/web#118");
    expect(historyLine(line("carried_over", { number: 3 }, { number: 4 }, { id: null, label: "Commons", kind: "system" })))
      .toBe("Commons carried the task over from Cycle 3 to Cycle 4");
  });
});
