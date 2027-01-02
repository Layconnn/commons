import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const workspaceId = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  items: [] as unknown[],
  error: null as null | { data: { code: string } },
  hasNextPage: false,
  isLoading: false,
  fetchNextPage: vi.fn(),
  refetch: vi.fn(),
  calls: [] as Array<[string, string]>,
}));

vi.mock("@/hooks/useActivity", () => ({
  useWorkspaceActivity: (id: string, filter: string) => {
    mocks.calls.push([id, filter]);
    return {
      data: mocks.isLoading ? undefined : { pages: [{ items: mocks.items, nextCursor: null }] },
      error: mocks.error,
      isLoading: mocks.isLoading,
      isFetching: false,
      hasNextPage: mocks.hasNextPage,
      isFetchingNextPage: false,
      fetchNextPage: mocks.fetchNextPage,
      refetch: mocks.refetch,
    };
  },
}));

import { RecentActivity, describeActivity, timeAgo } from "./RecentActivity";

const event = (overrides: Record<string, unknown>) => ({
  id: `e${Math.random().toString(36).slice(2, 10)}`,
  kind: "DISCUSSION_CREATED",
  createdAt: new Date(Date.now() - 5 * 60_000),
  actor: { id: "u1", label: "Maya" },
  subjectType: "DISCUSSION",
  subjectId: "c000000000000000000000002",
  available: true,
  discussion: { id: "c000000000000000000000002", title: "Pick a queue" },
  summary: { title: "Pick a queue" },
  ...overrides,
});

describe("RecentActivity", () => {
  beforeEach(() => {
    mocks.items = []; mocks.error = null; mocks.hasNextPage = false; mocks.isLoading = false; mocks.calls = [];
    mocks.fetchNextPage.mockReset(); mocks.refetch.mockReset();
  });
  afterEach(() => cleanup());

  it("writes team and import events, and says how an action was made (H7)", () => {
    const team = { subjectType: "TEAM", subjectId: "c000000000000000000000009", discussion: null };
    mocks.items = [
      event({ kind: "TEAM_CREATED", ...team, summary: { name: "Architecture", handle: "architecture" } }),
      event({ kind: "TEAM_MEMBERS_CHANGED", ...team, summary: { name: "Architecture", handle: "architecture", added: 2, removed: 1 } }),
      event({ kind: "IMPORT_COMPLETED", subjectType: "IMPORT", subjectId: "c000000000000000000000008", discussion: null, summary: { name: "handbook.zip", pages: 12, databases: 1, tasks: 0 }, via: { kind: "IMPORT", label: null } }),
      event({ via: { kind: "API", label: "ci-bot" } }),
    ];
    render(<RecentActivity workspaceId={workspaceId} />);
    const rows = screen.getAllByRole("listitem").map((row) => row.textContent?.replace(/\s+/g, " "));
    expect(rows[0]).toContain("created the team Architecture");
    expect(rows[1]).toContain("added 2 people to and removed 1 person from Architecture");
    expect(rows[2]).toContain("imported handbook.zip (12 pages, 1 database)");
    expect(rows[3]).toContain("via API · ci-bot");
    expect(screen.getAllByRole("link", { name: "Architecture" })[0]?.getAttribute("href")).toBe(`/workspace/${workspaceId}/teams/architecture`);
  });

  it("writes each event as a sentence with a link to its subject", () => {
    mocks.items = [
      event({}),
      event({ kind: "DECISION_FINALIZED", subjectType: "DECISION", subjectId: "c000000000000000000000003", discussion: null, summary: { question: "Use Vercel Queues", status: "DECIDED" } }),
      event({ kind: "MEMBER_ROLE_CHANGED", subjectType: "MEMBER", subjectId: "u2", discussion: null, summary: { member: "Sam", previousRole: "MEMBER", role: "ADMIN" } }),
      event({ kind: "COMMENT_CREATED", subjectType: "COMMENT", subjectId: "c000000000000000000000004", summary: { discussionId: "c000000000000000000000002" } }),
      event({ kind: "MEMBER_REMOVED", subjectType: "MEMBER", subjectId: "u3", discussion: null, summary: { member: "Lee", previousRole: "MEMBER" } }),
      event({ kind: "MEMBER_REMOVED", subjectType: "MEMBER", subjectId: "u1", discussion: null, summary: { member: "Maya", previousRole: "ADMIN", left: true } }),
      event({ kind: "WORKSPACE_UPDATED", subjectType: "WORKSPACE", subjectId: "w", discussion: null, summary: { name: "Platform", slug: "platfrom", previousName: "Platfrom", previousSlug: "platfrom" } }),
      event({ kind: "WORKSPACE_UPDATED", subjectType: "WORKSPACE", subjectId: "w", discussion: null, summary: { name: "Platform", slug: "platform", previousName: "Platform", previousSlug: "platfrom" } }),
    ];
    render(<RecentActivity workspaceId={workspaceId} />);
    const rows = within(screen.getByRole("list", { name: "Recent activity" })).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("p")?.textContent)).toEqual([
      "Maya started Pick a queue",
      "Maya finalized Use Vercel Queues",
      "Maya changed the role of Sam from member to admin",
      "Maya replied in Pick a queue",
      "Maya removed Lee",
      "Maya left the workspace",
      "Maya renamed the workspace to Platform",
      "Maya changed the workspace address to /platform",
    ]);
    expect(within(rows[0]!).getByRole("link", { name: "Pick a queue" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/discussions/c000000000000000000000002`);
    expect(within(rows[1]!).getByRole("link", { name: "Use Vercel Queues" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/c000000000000000000000003`);
    expect(rows[0]!.querySelector("time")?.textContent).toBe("5 minutes ago");
  });

  it("keeps deleted subjects as plain text and says when a link is gone", () => {
    mocks.items = [
      event({ available: false, discussion: null }),
      event({ kind: "DECISION_DELETED", subjectType: "DECISION", available: false, discussion: null, summary: { question: "Drop Redis" } }),
      event({ kind: "COMMENT_DELETED", subjectType: "COMMENT", available: false, discussion: null, summary: { discussionId: "gone" } }),
    ];
    render(<RecentActivity workspaceId={workspaceId} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]!.textContent).toContain("Maya started Pick a queue (no longer available)");
    expect(rows[1]!.textContent).toContain("Maya deleted the decision Drop Redis");
    expect(rows[1]!.textContent).not.toContain("no longer available");
    expect(rows[2]!.textContent).toContain("deleted a reply in a deleted discussion");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("filters by kind and loads more", () => {
    mocks.items = [event({})];
    mocks.hasNextPage = true;
    render(<RecentActivity workspaceId={workspaceId} />);
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Decisions" }));
    expect(screen.getByRole("button", { name: "Decisions" }).getAttribute("aria-pressed")).toBe("true");
    expect(mocks.calls.at(-1)).toEqual([workspaceId, "decisions"]);
    fireEvent.click(screen.getByRole("button", { name: "Load more activity" }));
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce();
  });

  it("explains an empty feed", () => {
    render(<RecentActivity workspaceId={workspaceId} />);
    expect(screen.getByText("No activity yet")).toBeTruthy();
  });

  it("offers a retry on errors but hides the feed when access is lost", () => {
    mocks.error = { data: { code: "INTERNAL_SERVER_ERROR" } };
    const view = render(<RecentActivity workspaceId={workspaceId} />);
    fireEvent.click(screen.getByRole("button", { name: /try again|retry/i }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
    mocks.error = { data: { code: "NOT_FOUND" } };
    mocks.items = [event({})];
    view.rerender(<RecentActivity workspaceId={workspaceId} />);
    expect(screen.getByText("Activity unavailable")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Recent activity" })).toBeNull();
  });

  it("formats relative times", () => {
    const now = Date.parse("2026-11-23T12:00:00Z");
    expect(timeAgo(new Date(now - 30_000), now)).toBe("just now");
    expect(timeAgo(new Date(now - 3 * 3_600_000), now)).toBe("3 hours ago");
    expect(timeAgo(new Date(now - 86_400_000), now)).toBe("yesterday");
  });
});

describe("review activity", () => {
  const review = (kind: string, summary: Record<string, unknown>) => event({ kind, subjectType: "DECISION", subjectId: "c000000000000000000000003", discussion: null, summary: { question: "Offer a free plan", ...summary } }) as never;
  const sentence = (item: never) => { const d = describeActivity(item, "c000000000000000000000001"); return [d.lead, d.tail ?? ""]; };

  it("describes review events in plain language", () => {
    expect(sentence(review("DECISION_REVIEW_REQUESTED", { reviewer: "Lee" }))).toEqual(["asked Lee to review", ""]);
    expect(sentence(review("DECISION_REVIEW_RESPONDED", { response: "APPROVED" }))).toEqual(["approved", ""]);
    expect(sentence(review("DECISION_REVIEW_RESPONDED", { response: "OBJECTED", note: "Too low." }))).toEqual(["objected to", ": “Too low.”"]);
    expect(sentence(review("DECISION_REVIEW_RESPONDED", { response: "DISAGREE_COMMIT", note: "Price is too low." }))).toEqual(["disagreed and committed to", ": “Price is too low.”"]);
    expect(sentence(review("DECISION_REVIEW_WITHDRAWN", { reviewer: "Maya", reason: "left the workspace" }))[0]).toBe("withdrew Maya's review after they left, on");
    expect(sentence(review("DECISION_REVIEWS_RESET", { reviewers: 2 }))[0]).toBe("changed the proposal and asked reviewers again on");
    expect(sentence(review("DECISION_FINALIZED", { overrideReason: "Board date." }))).toEqual(["finalized", "before the review rule was met"]);
  });

  // Signature depth (H2 FRD, FR-39): every new event reads as a sentence.
  it("describes signature depth events", () => {
    expect(sentence(review("DECISION_PROMOTED_FROM_COMMENT", {}))[0]).toBe("promoted a reply to the proposal");
    expect(sentence(review("DECISION_DETAILS_CHANGED", { change: "owner" }))[0]).toBe("changed the details of");
    expect(sentence(review("DECISION_DISSENT_RECORDED", {}))[0]).toBe("recorded dissent on");
    expect(sentence(review("DECISION_LINKED", { otherQuestion: "Pick a database" }))).toEqual(["linked", "to “Pick a database”"]);
    expect(sentence(review("DECISION_OUTCOME_REVIEWED", {}))[0]).toBe("reviewed the outcome of");
    const asked = describeActivity(event({ kind: "QUESTION_ASKED", subjectType: "QUESTION", subjectId: "c000000000000000000000005", discussion: { id: "c000000000000000000000006", title: "Pricing" }, summary: { discussionId: "c000000000000000000000006" } }) as never, "c000000000000000000000001");
    expect(asked.lead).toBe("asked a question in");
  });

  // Real time (H3 FRD, FR-64): public channels and polls, never message text.
  it("describes channel and poll events", () => {
    const channel = (kind: string, summary: Record<string, unknown>) => event({ kind, subjectType: "CHANNEL", subjectId: "c000000000000000000000007", discussion: null, summary }) as never;
    expect(sentence(channel("CHANNEL_CREATED", { name: "design" }))[0]).toBe("created the channel");
    expect(sentence(channel("CHANNEL_UPDATED", { name: "design-team", previousName: "design", change: "renamed" }))).toEqual(["renamed", "to #design-team"]);
    expect(sentence(channel("CHANNEL_UPDATED", { name: "design", change: "topic" }))[0]).toBe("changed the topic of");
    expect(sentence(channel("CHANNEL_ARCHIVED", { name: "design" }))[0]).toBe("archived");
    const poll = (kind: string, summary: Record<string, unknown>) => event({ kind, subjectType: "POLL", subjectId: "c000000000000000000000008", discussion: null, summary }) as never;
    expect(sentence(poll("POLL_CREATED", { conversationId: "c000000000000000000000007", channel: "design" }))[0]).toBe("started a poll in");
    expect(sentence(poll("POLL_CONVERTED", { decisionId: "c000000000000000000000003", question: "Ship Friday?" }))[0]).toBe("converted a poll into");
    expect(sentence(review("DECISION_PROMOTED_FROM_MESSAGE", {}))[0]).toBe("promoted a message to the proposal");
  });

  // Knowledge (H4 FRD, FR-70): titles only, and nothing of a page made private since.
  it("describes page events", () => {
    const page = (kind: string, summary: Record<string, unknown>, available = true) => event({ kind, subjectType: "PAGE", subjectId: "c000000000000000000000009", discussion: null, summary, available }) as never;
    expect(sentence(page("PAGE_CREATED", { title: "Runbook" }))[0]).toBe("created the page");
    expect(sentence(page("DATABASE_CREATED", { title: "Vendors" }))[0]).toBe("created the database");
    expect(sentence(page("PAGE_ARCHIVED", { title: "Runbook" }))[0]).toBe("moved to the trash");
    expect(sentence(page("PAGE_VERIFIED", { title: "Runbook", until: "3 Apr 2027" }))).toEqual(["verified", "until 3 Apr 2027"]);
    expect(sentence(page("PAGE_VERSION_NAMED", { title: "Runbook", name: "Before launch" }))[0]).toBe("saved the version “Before launch” of");
    expect(sentence(review("DECISION_PROPOSED_FROM_PAGE", { pageTitle: "Runbook" }))).toEqual(["proposed", "from the page “Runbook”"]);
    expect(sentence(review("DECISION_PROPOSED_FROM_PAGE", {}))).toEqual(["proposed", ""]);
    render(<>{describeActivity(page("PAGE_CREATED", { private: true }, false), "c000000000000000000000001").subject}</>);
    expect(screen.getByText("a private page")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  // Work (H5 FRD, FR-76): keys, titles and numbers, never descriptions; rules
  // and the sweep are named as the actor.
  it("describes work events", () => {
    const work = (kind: string, subjectType: string, summary: Record<string, unknown>, available = true) => event({ kind, subjectType, subjectId: "c000000000000000000000010", discussion: null, summary, available }) as never;
    expect(sentence(work("TASK_CREATED", "TASK", { key: "COM-42", title: "Add search index" }))[0]).toBe("created the task");
    expect(sentence(work("TASK_COMPLETED", "TASK", { key: "COM-42", title: "Add search index" }))[0]).toBe("completed");
    expect(sentence(work("TASK_DELETED", "TASK", { key: "COM-42", title: "Add search index" }, false))[0]).toBe("deleted the task");
    expect(sentence(work("PROJECT_CREATED", "PROJECT", { name: "Search" }))[0]).toBe("created the project");
    expect(sentence(work("PROJECT_UPDATED", "PROJECT", { name: "Search", from: "PLANNED", to: "ACTIVE" }))).toEqual(["changed the status of", "from Planned to Active"]);
    expect(sentence(work("CYCLE_COMPLETED", "CYCLE", { number: 6 }))[0]).toBe("completed");
    expect(sentence(work("DECISION_DELIVERED", "DECISION", { question: "Use Postgres for search" }))).toEqual(["finished the work on", "· Delivered"]);
    expect(sentence(work("GITHUB_CONNECTED", "INTEGRATION", { account: "acme" }))[0]).toBe("connected GitHub");
    expect(sentence(work("AUTOMATION_DISABLED", "AUTOMATION", { name: "Move on PR" }))).toEqual(["turned off the rule", "after 5 failed runs"]);
    render(<>{describeActivity(work("TASK_CREATED", "TASK", { key: "COM-42", title: "Add search index" }), "c000000000000000000000001").subject}</>);
    expect(screen.getByRole("link", { name: "COM-42 Add search index" }).getAttribute("href")).toBe("/workspace/c000000000000000000000001/tasks/COM-42");
    cleanup();
    render(<>{describeActivity(work("CYCLE_STARTED", "CYCLE", { number: 7 }), "c000000000000000000000001").subject}</>);
    expect(screen.getByRole("link", { name: "Cycle 7" }).getAttribute("href")).toBe("/workspace/c000000000000000000000001/cycles/7");
  });

  // Intelligence (H6 FRD, FR-49): "Ada turned on AI"; nothing about AI use.
  it("describes the AI switch", () => {
    const ai = (kind: string, summary: Record<string, unknown> = {}) => event({ kind, subjectType: "WORKSPACE", subjectId: "c000000000000000000000001", discussion: null, summary }) as never;
    expect(sentence(ai("AI_ENABLED", { termsVersion: "free-2026-12" }))[0]).toBe("turned on AI");
    expect(sentence(ai("AI_ENABLED", { termsVersion: "paid-2026-12", renewedTerms: true }))[0]).toBe("accepted the new AI terms");
    expect(sentence(ai("AI_DISABLED"))[0]).toBe("turned off AI");
  });
});


describe("membership activity", () => {
  const added = (summary: Record<string, unknown>) => event({ kind: "MEMBER_ADDED", subjectType: "MEMBER", subjectId: "c000000000000000000000004", discussion: null, summary }) as never;

  it("says when someone joined with an invite link rather than being added", () => {
    const joined = describeActivity(added({ member: "Lee", role: "MEMBER", via: "invite" }), "c000000000000000000000001");
    expect([joined.lead, joined.tail]).toEqual(["joined with an invite link", "as member"]);
    expect(describeActivity(added({ member: "Lee", role: "ADMIN" }), "c000000000000000000000001").lead).toBe("added");
  });
});
