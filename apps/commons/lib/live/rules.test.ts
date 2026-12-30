import { describe, expect, it } from "vitest";

import { affects, keyMatches } from "./rules";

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

  it("a teammate's new name refreshes everything on screen", () => {
    expect(affects(notice("profile.changed", { by: "u2" }))(key("comment.listByDiscussion", { discussionId: "d9" }))).toBe(true);
  });

  it("ignores keys that are not tRPC queries and narrows only on fields the query has", () => {
    expect(keyMatches(["custom"], { path: "home.pulse" }, notice("comment.created"))).toBe(false);
    expect(keyMatches(key("home.pulse", { days: 7 }), { path: "home.pulse", match: { workspaceId: "w" } }, notice("comment.created"))).toBe(true);
  });
});
