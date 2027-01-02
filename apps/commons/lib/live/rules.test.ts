import { describe, expect, it } from "vitest";

import { affects, catchUpCounts, keyMatches } from "./rules";

// Live rules (live updates FR-2, NFR-3): a notice refreshes only the queries
// whose data it changes.
const key = (path: string, input?: Record<string, unknown>) => [path.split("."), { input, type: "query" }] as const;
const notice = (k: string, extra: Record<string, string> = {}) => ({ k, at: 1, w: "w1", ...extra }) as never;

describe("live rules", () => {
  it("refreshes the thread of the discussion that changed, not another one", () => {
    const test = affects(notice("comment.created", { d: "d1", c: "c1" }));
    expect(test(key("comment.listByDiscussion", { discussionId: "d1" }))).toBe(true);
    expect(test(key("comment.listByDiscussion", { discussionId: "d2" }))).toBe(false);
    expect(test(key("discussion.listByWorkspace", { workspaceId: "w1" }))).toBe(true);
    expect(test(key("discussion.listByWorkspace", { workspaceId: "w2" }))).toBe(false);
  });

  it("a reaction touches reactions only", () => {
    const test = affects(notice("comment.reacted", { d: "d1", c: "c1" }));
    expect(test(key("reaction.forDiscussion", { workspaceId: "w1", discussionId: "d1" }))).toBe(true);
    expect(test(key("decision.listByWorkspace", { workspaceId: "w1" }))).toBe(false);
    expect(test(key("comment.listByDiscussion", { discussionId: "d1" }))).toBe(false);
  });

  it("decisions refresh their record and their workspace's lists", () => {
    const test = affects(notice("decision.review", { x: "x1" }));
    expect(test(key("decision.getById", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(test(key("decision.getById", { workspaceId: "w1", decisionId: "x2" }))).toBe(false);
    expect(test(key("decisionReview.list", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(test(key("home.needsYou"))).toBe(true);
    expect(test(key("home.reasons"))).toBe(true);
  });

  it("signature depth: details, links, questions and views refresh what shows them", () => {
    const edited = affects(notice("decision.edited", { x: "x1" }));
    expect(edited(key("dissent.list", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(edited(key("dissent.history", { workspaceId: "w1", decisionId: "x1", dissentId: "n1" }))).toBe(true);
    expect(edited(key("followThrough.history", { workspaceId: "w1", decisionId: "x2" }))).toBe(false);
    expect(edited(key("decisionInsights.health", { workspaceId: "w1" }))).toBe(true);
    // A link shows on both ends, so every link list in the workspace refreshes.
    const linked = affects(notice("decision.linked", { x: "x1" }));
    expect(linked(key("decisionLink.list", { workspaceId: "w1", decisionId: "x2" }))).toBe(true);
    expect(linked(key("decisionLink.list", { workspaceId: "w2", decisionId: "x2" }))).toBe(false);
    const question = affects(notice("question.changed", { d: "d1", c: "c1" }));
    expect(question(key("question.listByDiscussion", { workspaceId: "w1", discussionId: "d1" }))).toBe(true);
    expect(question(key("question.listByDiscussion", { workspaceId: "w1", discussionId: "d2" }))).toBe(false);
    expect(question(key("question.openCount", { workspaceId: "w1" }))).toBe(true);
    expect(question(key("decision.getById", { workspaceId: "w1", decisionId: "x1" }))).toBe(false);
    // A promoted reply shows its badge.
    expect(affects(notice("decision.proposed", { x: "x1", d: "d1" }))(key("comment.listByDiscussion", { discussionId: "d1" }))).toBe(true);
    expect(affects(notice("views.changed", { u: "u1" }))(key("savedView.list", { workspaceId: "w1" }))).toBe(true);
    // A deleted reply takes its question; a deleted proposal its reply's badge.
    const deleted = affects(notice("comment.deleted", { c: "c1", d: "d1" }));
    expect(deleted(key("question.listByDiscussion", { workspaceId: "w1", discussionId: "d1" }))).toBe(true);
    expect(deleted(key("question.openCount", { workspaceId: "w1" }))).toBe(true);
    expect(affects(notice("decision.deleted", { x: "x1" }))(key("question.listByDiscussion", { workspaceId: "w1", discussionId: "d1" }))).toBe(true);
  });

  it("a removed member's decisions lose their owner, so decision health refreshes", () => {
    const removed = affects(notice("membership.removed", { u: "u1" }));
    expect(removed(key("decisionInsights.health", { workspaceId: "w1" }))).toBe(true);
    expect(removed(key("decisionInsights.health", { workspaceId: "w2" }))).toBe(false);
    expect(removed(key("decisionInsights.healthForHome"))).toBe(true);
  });

  it("personal notices refresh personal data", () => {
    expect(affects(notice("notification.created", { u: "u1" }))(key("notification.listForUser", { take: 20 }))).toBe(true);
    expect(affects(notice("session.changed", { u: "u1" }))(key("security.sessions"))).toBe(true);
    // Connected accounts update in other tabs (Google and GitHub sign-in FRD, FR-24).
    expect(affects(notice("session.changed", { u: "u1" }))(key("security.connections"))).toBe(true);
    expect(affects(notice("session.changed", { u: "u1" }))(key("notification.listForUser"))).toBe(false);
  });

  it("real time: conversations, messages, reads, presence and polls refresh what shows them (H3)", () => {
    const changed = affects(notice("conversation.changed", { t: "t1" }));
    expect(changed(key("conversation.list", { workspaceId: "w1" }))).toBe(true);
    expect(changed(key("conversation.get", { workspaceId: "w1", conversationId: "t1" }))).toBe(true);
    expect(changed(key("conversation.get", { workspaceId: "w1", conversationId: "t2" }))).toBe(false);
    expect(changed(key("channel.members", { workspaceId: "w1", conversationId: "t1" }))).toBe(true);
    expect(changed(key("channel.browse", { workspaceId: "w2" }))).toBe(false);
    // A new message updates the sidebar and Home; the open view appends by itself.
    const created = affects(notice("message.created", { t: "t1", c: "m1" }));
    expect(created(key("conversation.list", { workspaceId: "w1" }))).toBe(true);
    expect(created(key("home.needsYou"))).toBe(true);
    expect(created(key("message.list", { workspaceId: "w1", conversationId: "t1" }))).toBe(false);
    const updated = affects(notice("message.updated", { t: "t1", c: "m1" }));
    expect(updated(key("message.history", { workspaceId: "w1", messageId: "m1" }))).toBe(true);
    expect(updated(key("message.history", { workspaceId: "w1", messageId: "m2" }))).toBe(false);
    expect(affects(notice("conversation.read", { u: "u1", t: "t1" }))(key("notification.listForUser"))).toBe(true);
    // Typing never refetches anything (FR-33).
    expect(affects(notice("typing", { t: "t1", u: "u1", s: "p" }))(key("conversation.list", { workspaceId: "w1" }))).toBe(false);
    expect(affects(notice("presence.changed", { u: "u1" }))(key("presence.statuses", { workspaceId: "w1" }))).toBe(true);
    const poll = affects(notice("poll.changed", { p: "p1" }));
    expect(poll(key("poll.get", { workspaceId: "w1", pollId: "p1" }))).toBe(true);
    expect(poll(key("poll.get", { workspaceId: "w1", pollId: "p2" }))).toBe(false);
    expect(affects(notice("reminder.changed", { u: "u1" }))(key("reminder.list"))).toBe(true);
    expect(affects(notice("schedule.changed", { u: "u1" }))(key("schedule.count"))).toBe(true);
    expect(affects(notice("push.changed", { u: "u1" }))(key("push.devices"))).toBe(true);
    // Members join #general and leave every conversation with the workspace.
    expect(affects(notice("membership.removed", { u: "u1" }))(key("conversation.list", { workspaceId: "w1" }))).toBe(true);
  });

  // Knowledge (H4 TDD, Live updates).
  it("refreshes the page that changed and what is around it, not another page", () => {
    const changed = affects(notice("page.changed", { g: "p1" }));
    expect(changed(key("page.get", { pageId: "p1" }))).toBe(true);
    expect(changed(key("page.get", { pageId: "p2" }))).toBe(false);
    expect(changed(key("page.tree", { workspaceId: "w1", expandedIds: [] }))).toBe(true);
    expect(changed(key("page.tree", { workspaceId: "w2", expandedIds: [] }))).toBe(false);
    expect(changed(key("pageLink.backlinks", { pageId: "p9" }))).toBe(true);
    expect(changed(key("search.query", { query: "x" }))).toBe(true);
    const content = affects(notice("page.content", { g: "p1" }));
    expect(content(key("pageLink.decisionsFrom", { pageId: "p1" }))).toBe(true);
    expect(content(key("pageLink.embeds", { pageId: "p2", decisionIds: [] }))).toBe(false);
    expect(content(key("meeting.items", { pageId: "p1" }))).toBe(true);
    expect(affects(notice("page.comments", { g: "p1" }))(key("pageComment.counts", { pageId: "p1" }))).toBe(true);
    expect(affects(notice("page.versions", { g: "p1" }))(key("pageHistory.list", { pageId: "p2" }))).toBe(false);
    expect(affects(notice("page.tasks", { u: "u1", s: "p", g: "p1" }))(key("pageTask.mine", {}))).toBe(true);
    const database = affects(notice("database.changed", { g: "db1" }));
    expect(database(key("database.rows", { databaseId: "db1" }))).toBe(true);
    expect(database(key("database.rows", { databaseId: "db2" }))).toBe(false);
    expect(affects(notice("templates.changed"))(key("pageTemplate.list", { workspaceId: "w1" }))).toBe(true);
  });

  it("refreshes embeds, decision cells and follow-ups when a decision changes", () => {
    for (const kind of ["catchup.changed", "catchup.brief", "intelligence.usage", "typing", "profile.changed"]) expect(catchUpCounts(notice(kind)), kind).toBe(false);
    const decided = affects(notice("decision.finalized", { x: "x1" }));
    expect(decided(key("pageLink.embeds", { pageId: "p1", decisionIds: ["x1"] }))).toBe(true);
    expect(decided(key("pageLink.forDecision", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(decided(key("pageLink.forDecision", { workspaceId: "w1", decisionId: "x2" }))).toBe(false);
    expect(decided(key("pageTask.forDecision", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(decided(key("database.rows", { databaseId: "db1" }))).toBe(true);
  });

  // Work (H5 TDD, Live updates; FR-78).
  it("refreshes the task that changed, its decision's Delivery and its project, not others", () => {
    const changed = affects(notice("task.changed", { i: "t1", x: "x1", j: "j1" }));
    expect(changed(key("task.get", { workspaceId: "w1", taskId: "t1" }))).toBe(true);
    expect(changed(key("task.get", { workspaceId: "w1", taskId: "t2" }))).toBe(false);
    // A page opened by key has no taskId to narrow on: it refreshes.
    expect(changed(key("task.get", { workspaceId: "w1", key: "COM-1" }))).toBe(true);
    expect(changed(key("task.list", { workspaceId: "w1" }))).toBe(true);
    expect(changed(key("task.board", { workspaceId: "w2" }))).toBe(false);
    expect(changed(key("delivery.forDecision", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(changed(key("delivery.forDecision", { workspaceId: "w1", decisionId: "x2" }))).toBe(false);
    expect(changed(key("project.get", { workspaceId: "w1", projectId: "j1" }))).toBe(true);
    expect(changed(key("project.get", { workspaceId: "w1", projectId: "j2" }))).toBe(false);
    expect(changed(key("why.forTask", { workspaceId: "w1", taskId: "t1" }))).toBe(true);
    expect(changed(key("cycle.report", { workspaceId: "w1", number: 3 }))).toBe(true);
    expect(changed(key("activity.listByWorkspace", { workspaceId: "w1" }))).toBe(true);
    expect(affects(notice("task.comments", { i: "t1" }))(key("taskComment.list", { workspaceId: "w1", taskId: "t2" }))).toBe(false);
    expect(affects(notice("tasks.mine", { u: "u1" }))(key("task.mine", {}))).toBe(true);
    expect(affects(notice("project.changed", { j: "j1" }))(key("project.list", { workspaceId: "w1" }))).toBe(true);
    expect(affects(notice("cycle.changed"))(key("cycle.trend", { workspaceId: "w1" }))).toBe(true);
    const github = affects(notice("github.changed", { i: "t1", x: "x1" }));
    expect(github(key("github.linksForTask", { workspaceId: "w1", taskId: "t1" }))).toBe(true);
    expect(github(key("github.linksForDecision", { workspaceId: "w1", decisionId: "x2" }))).toBe(false);
    // Link history lines follow GitHub (H5 row 7, FR-16).
    expect(github(key("task.history", { workspaceId: "w1", taskId: "t1" }))).toBe(true);
    expect(affects(notice("automation.changed"))(key("automation.runs", { workspaceId: "w1", automationId: "a1" }))).toBe(true);
  });

  it("publishing ADRs refreshes the publish status and targets in that workspace only (H5 FR-75)", () => {
    const published = affects(notice("github.changed"));
    expect(published(key("adr.publishStatus", { workspaceId: "w1" }))).toBe(true);
    expect(published(key("adr.publishTargets", { workspaceId: "w1" }))).toBe(true);
    expect(published(key("adr.publishStatus", { workspaceId: "w2" }))).toBe(false);
  });

  it("every decision change refreshes Delivery, chips, Why panels and tasks", () => {
    const edited = affects(notice("decision.edited", { x: "x1" }));
    expect(edited(key("delivery.forDecision", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(edited(key("delivery.chips", { workspaceId: "w1", decisionIds: ["x1"] }))).toBe(true);
    expect(edited(key("why.forTask", { workspaceId: "w1", taskId: "t1" }))).toBe(true);
    expect(edited(key("task.get", { workspaceId: "w1", taskId: "t1" }))).toBe(true);
  });

  // Intelligence (H6 TDD, Live updates): the switch, usage, visits and checks;
  // Catch me up follows every change it lists; no notice regenerates AI output.
  it("intelligence: the switch, usage, caught up and checks refresh what shows them (H6)", () => {
    const changed = affects(notice("intelligence.changed"));
    expect(changed(key("intelligence.state", { workspaceId: "w1" }))).toBe(true);
    expect(changed(key("intelligence.settings", { workspaceId: "w1" }))).toBe(true);
    expect(changed(key("intelligence.usage", { workspaceId: "w1", days: 14 }))).toBe(true);
    expect(changed(key("catchUp.cachedBrief", { workspaceId: "w1", window: "visit" }))).toBe(true);
    expect(changed(key("decisionCheck.list", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(changed(key("intelligence.state", { workspaceId: "w2" }))).toBe(false);
    const used = affects(notice("intelligence.usage"));
    expect(used(key("intelligence.state", { workspaceId: "w1" }))).toBe(true);
    expect(used(key("catchUp.cachedBrief", { workspaceId: "w1", window: "visit" }))).toBe(false);
    const caughtUp = affects(notice("catchup.changed", { u: "u1", s: "p" }));
    expect(caughtUp(key("catchUp.homeCards"))).toBe(true);
    expect(caughtUp(key("catchUp.changes", { workspaceId: "w1", window: "visit" }))).toBe(true);
    const briefed = affects(notice("catchup.brief", { u: "u1", s: "p" }));
    expect(briefed(key("catchUp.cachedBrief", { workspaceId: "w1", window: "visit" }))).toBe(true);
    expect(briefed(key("catchUp.cachedBrief", { workspaceId: "w2", window: "visit" }))).toBe(false);
    expect(briefed(key("catchUp.changes", { workspaceId: "w1", window: "visit" }))).toBe(false);
    expect(briefed(key("catchUp.homeCards"))).toBe(false);
    const checked = affects(notice("decision.checked", { x: "x1" }));
    expect(checked(key("decisionCheck.list", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(checked(key("decisionCheck.list", { workspaceId: "w1", decisionId: "x2" }))).toBe(false);
    expect(checked(key("decision.getById", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(affects(notice("preferences.changed", { u: "u1" }))(key("intelligence.state", { workspaceId: "w1" }))).toBe(true);
  });

  it("intelligence: What changed and the brief's new-things count follow every change they list (H6 FR-22)", () => {
    for (const kind of ["comment.created", "discussion.created", "decision.proposed", "decision.finalized", "message.created", "page.changed", "page.content"]) {
      const refresh = affects(notice(kind, { x: "x1", d: "d1", g: "g1" }));
      expect(refresh(key("catchUp.changes", { workspaceId: "w1", window: "visit" })), kind).toBe(true);
      expect(refresh(key("catchUp.cachedBrief", { workspaceId: "w1", window: "visit" })), kind).toBe(true);
      // Home's cards refetch from CatchUpCards' throttled listener instead.
      expect(refresh(key("catchUp.homeCards")), kind).toBe(false);
      expect(catchUpCounts(notice(kind)), kind).toBe(true);
      expect(refresh(key("catchUp.changes", { workspaceId: "w2", window: "visit" })), kind).toBe(false);
    }
    const decided = affects(notice("decision.finalized", { x: "x1" }));
    expect(decided(key("decisionCheck.list", { workspaceId: "w1", decisionId: "x1" }))).toBe(true);
    expect(decided(key("decisionCheck.similar", { workspaceId: "w1", question: "Search?" }))).toBe(true);
  });

  it("a teammate's new name refreshes everything on screen", () => {
    expect(affects(notice("profile.changed", { by: "u2" }))(key("comment.listByDiscussion", { discussionId: "d9" }))).toBe(true);
  });

  it("ignores keys that are not tRPC queries and narrows only on fields the query has", () => {
    expect(keyMatches(["custom"], { path: "home.pulse" }, notice("comment.created"))).toBe(false);
    expect(keyMatches(key("home.pulse", { days: 7 }), { path: "home.pulse", match: { workspaceId: "w" } }, notice("comment.created"))).toBe(true);
  });
});
