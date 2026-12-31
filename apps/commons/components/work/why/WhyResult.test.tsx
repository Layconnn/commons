import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { GitHubLinkView } from "@repo/validators/github";
import type { WhyChain, WhyMatch, WhyResult as WhyResultData } from "@repo/validators/why";

import { buildCommands } from "@/components/command/commandItems";
import { whyCommandItems, whyHref, whyLinkCommandItem } from "./WhyCommandItem";
import { groupMatches, WhyResult } from "./WhyResult";

// The lookup's answer and its Cmd-K entries (work FRD, F14.1 to F14.3;
// FR-57, FR-58): one card per GitHub item per workspace with every task and
// decision chain, a commit found through its pull request, the no-match
// copy, and "Why is this here?" offered for a pasted GitHub link.

afterEach(cleanup);

const delivery = { total: 1, done: 0, canceled: 0, byStatus: { BACKLOG: 0, TODO: 1, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 0, CANCELED: 0 }, delivered: false, deliveredAt: null };

function link(overrides: Partial<GitHubLinkView> = {}): GitHubLinkView {
  return {
    id: "clink1", kind: "PULL_REQUEST", origin: "WEBHOOK", repoFullName: "acme/app", number: 118, sha: null, url: "https://github.com/acme/app/pull/118",
    title: "Add the search index", state: "OPEN", reviewRequested: true, closing: true, branch: "com-42-add-search-index",
    author: { login: "ada", member: null }, mergedAt: null, closedAt: null, updatedAt: new Date(), viewer: { canRemove: false, canRefresh: false },
    ...overrides,
  };
}

function taskChain(key: string, title: string, withDecision = true): WhyChain {
  return {
    task: { id: `t-${key}`, workspaceId: "cws1", key, title, status: "TODO", assignee: { id: "u1", label: "Sam Okoro", avatarKey: null, member: true } },
    decision: withDecision ? { id: "cdec7", number: 7, question: "Use Postgres for search", status: "DECIDED", outcome: "Postgres", owner: null, decidedAt: new Date(), excerpt: null, delivery } : null,
    decisionSource: null,
    taskSource: null,
  };
}

const workspace = { id: "cws1", name: "Acme" };
const match = (chain: WhyChain, overrides: Partial<WhyMatch> = {}): WhyMatch => ({ workspace, link: link({ id: `l-${chain.task?.key}` }), chains: [chain], ...overrides });

function result(matches: WhyMatch[], overrides: Partial<WhyResultData> = {}): WhyResultData {
  return { input: { kind: "PULL_REQUEST", repoFullName: "acme/app", number: 118, sha: null }, matches, resolvedThrough: null, githubConfigured: true, ...overrides };
}

describe("WhyResult", () => {
  it("groups one pull request's links into one card with a chain per task", () => {
    const matches = [match(taskChain("COM-42", "Add search index")), match(taskChain("COM-43", "Reindex nightly", false))];
    expect(groupMatches(matches)).toHaveLength(1);
    render(<WhyResult result={result(matches)} />);
    const card = screen.getByRole("article", { name: /Add the search index/ });
    expect(within(card).getByText("acme/app#118 · Acme")).toBeTruthy();
    expect(within(card).getByText("In review")).toBeTruthy();
    expect(within(card).getByRole("link", { name: /GitHub/ }).getAttribute("href")).toBe("https://github.com/acme/app/pull/118");
    expect(within(card).getByRole("link", { name: /COM-42/ }).getAttribute("href")).toBe("/workspace/cws1/tasks/COM-42");
    expect(within(card).getAllByText("Sam Okoro")).toHaveLength(2);
    expect(within(card).getByRole("heading", { level: 4, name: /Use Postgres for search/ })).toBeTruthy();
    expect(within(card).getByText("This task doesn't say which decision it serves.")).toBeTruthy();
  });

  it("keeps the same item in two workspaces apart", () => {
    const other = { id: "cws2", name: "Beta" };
    const matches = [match(taskChain("COM-42", "Add search index")), match(taskChain("BET-1", "Mirror"), { workspace: other, link: link({ id: "l-b" }) })];
    expect(groupMatches(matches)).toHaveLength(2);
  });

  it("says when a commit was found through its pull request", () => {
    render(<WhyResult result={result([match(taskChain("COM-42", "Add search index"))], { input: { kind: "COMMIT", repoFullName: "acme/app", number: null, sha: "abc1234" }, resolvedThrough: { repoFullName: "acme/app", numbers: [118] } })} />);
    expect(screen.getByText("This commit is part of pull request #118 in acme/app.")).toBeTruthy();
  });

  it("shows the no-match copy, and why a commit could not be followed", () => {
    const { rerender } = render(<WhyResult result={result([])} />);
    expect(screen.getByText("Commons has no record of this yet. Put a task key like COM-42 in the pull request title or branch, or add the link to a task.")).toBeTruthy();
    rerender(<WhyResult result={result([], { input: { kind: "SHA", repoFullName: null, number: null, sha: "abc1234" }, githubConfigured: false })} />);
    expect(screen.getByText(/GitHub isn't set up on this server/)).toBeTruthy();
    rerender(<WhyResult result={result([], { input: { kind: "SHA", repoFullName: null, number: null, sha: "abc1234" } })} />);
    expect(screen.getByText("Add the repository to ask GitHub which pull request contains this commit.")).toBeTruthy();
  });

  it("shows a decision linked without a task", () => {
    const chain: WhyChain = { ...taskChain("X-1", "x"), task: null };
    render(<WhyResult result={result([{ workspace, link: link(), chains: [chain] }])} />);
    expect(screen.getByText("Linked to the decision directly.")).toBeTruthy();
  });
});

describe("Why in Cmd-K", () => {
  it("lists the lookup among the actions in every context", () => {
    expect(buildCommands({ workspaces: [] }).find((item) => item.id === "why-lookup")?.href).toBe("/why");
    expect(whyCommandItems({ workspaces: [] })).toEqual([expect.objectContaining({ label: "Why is this here?", href: "/why" })]);
  });

  it("offers the lookup for a pasted GitHub link, and nothing for other text", () => {
    const url = "https://github.com/Acme/App/pull/118/files";
    expect(whyLinkCommandItem(url)).toEqual(expect.objectContaining({ label: "Why is this here?", hint: "acme/app#118", href: whyHref(url) }));
    expect(whyHref(url)).toBe(`/why?q=${encodeURIComponent(url)}`);
    expect(whyLinkCommandItem("search index")).toBeNull();
    expect(whyCommandItems({ workspaces: [] }, url)[0]?.id).toBe("why-link");
  });
});
