import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// "Why is this here?", row 8 (H5 TDD, test plan; FRD F3.2, F14, FR-56 to
// FR-58, FR-78, NFR-6): Sam on a phone pastes a pull request link and sees
// the task it delivers and the decision behind it; when Ada decides that
// decision, Sam's answer says so without a reload. Ada reaches the lookup
// from the sidebar and from Cmd-K with a pasted link, sees the no-match copy
// for an unknown one, and the task page's Why panel. Each run seeds its own
// workspace, task, decision and link (the GitHub row writes links the same
// way).
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };
const FIELD = "Paste a pull request, issue or commit link, or a commit SHA";

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

// A tRPC call from the member's own tab (cookies and CSRF token), as the app makes it.
async function mutate(page: Page, path: string, input: unknown): Promise<number> {
  return page.evaluate(async ({ path, input }) => {
    const response = await fetch(`/api/trpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": sessionStorage.getItem("csrf_token") ?? "" },
      body: JSON.stringify({ json: input }),
    });
    return response.status;
  }, { path, input });
}

async function lookUp(page: Page, text: string) {
  await page.getByRole("textbox", { name: FIELD, exact: true }).fill(text);
  await page.getByRole("button", { name: "Look up", exact: true }).click();
}

test("why is this here: a pull request leads to its task and decision, the decision's change arrives live, Cmd-K and the task panel", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const repo = `acme-${randomUUID().slice(0, 8)}/app`;
  const pullUrl = `https://github.com/${repo}/pull/118`;
  await prisma.workspace.update({ where: { id: workspace.id }, data: { taskPrefix: "WHY", taskCounter: 1 } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, question: "Use Postgres for search", sourceDiscussionTitle: "Search options", createdById: ada.id, createdByLabel: "Ada",
      idempotencyKey: `why-e2e-${randomUUID()}`, outcome: "Postgres full-text search.", rationale: "One database is cheaper to run.", ownerId: ada.id,
    },
  });
  const task = await prisma.task.create({
    data: { workspaceId: workspace.id, number: 1, title: "Add search index", position: "a0", createdById: ada.id, createdByLabel: "Ada", assigneeId: sam.id, decisionId: decision.id },
  });
  await prisma.gitHubLink.create({
    data: { workspaceId: workspace.id, taskId: task.id, kind: "PULL_REQUEST", origin: "WEBHOOK", repoFullName: repo, number: 118, url: pullUrl, title: "Add the search index", state: "OPEN" },
  });

  // Sam, on a phone, pastes the pull request link.
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto("/why");
  await expect(sam.page.getByRole("heading", { level: 1, name: "Why is this here?" })).toBeVisible();
  await waitUntilLive(sam.page);
  await sam.page.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(sam.page.locator("p[role=alert]")).toHaveText("Paste a pull request, issue or commit link, or a commit SHA.");
  await lookUp(sam.page, pullUrl);
  await expect(sam.page).toHaveURL(/\/why\?q=/);
  const card = sam.page.getByRole("article", { name: /Add the search index/ });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card.getByRole("link", { name: /WHY-1/ })).toHaveAttribute("href", `/workspace/${workspace.id}/tasks/WHY-1`);
  await expect(card.getByRole("heading", { level: 4, name: /Use Postgres for search/ })).toBeVisible();
  await expect(card.getByText("Proposal", { exact: true })).toBeVisible();
  expect(await noSideScroll(sam.page)).toBe(true);

  // Ada decides it; Sam's answer follows without a reload (FR-78).
  expect(await mutate(ada.page, "decision.finalize", { workspaceId: workspace.id, decisionId: decision.id, expectedVersion: 1 })).toBe(200);
  await expectLive(sam.page, async () => {
    await expect(card.getByText("Decided", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(card.getByText("Postgres full-text search.")).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Ada: the sidebar opens the lookup; an unknown pull request has no record.
  await ada.page.goto(`/workspace/${workspace.id}`);
  await ada.page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Why is this here?", exact: true }).click();
  await expect(ada.page).toHaveURL(/\/why$/);
  await lookUp(ada.page, `https://github.com/${repo}/pull/999`);
  await expect(ada.page.getByText("Commons has no record of this yet. Put a task key like COM-42 in the pull request title or branch, or add the link to a task.")).toBeVisible({ timeout: 15_000 });

  // Cmd-K: a pasted GitHub link offers "Why is this here?" for it.
  const palette = ada.page.getByRole("dialog", { name: "Command palette" });
  await expect(async () => {
    if (!(await palette.isVisible())) await ada.page.keyboard.press("Control+k");
    await expect(palette).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await palette.getByRole("combobox", { name: "Type a command or search" }).fill(pullUrl);
  await palette.getByRole("option", { name: /^Why is this here\?/ }).first().click();
  await expect(ada.page).toHaveURL(/\/why\?q=.*pull%2F118/);
  await expect(ada.page.getByRole("article", { name: /Add the search index/ }).getByText("Decided", { exact: true })).toBeVisible({ timeout: 15_000 });

  // The task page's Why panel, once the tasks row ships task.get.
  await ada.page.goto(`/workspace/${workspace.id}/tasks/WHY-1`);
  const heading = ada.page.getByRole("heading", { level: 1 });
  const waiting = ada.page.getByText("Tasks are on their way");
  await expect(heading.or(waiting).first()).toBeVisible({ timeout: 15_000 });
  if (!(await waiting.isVisible())) {
    const panel = ada.page.getByRole("region", { name: "Why is this here?" });
    await expect(panel.getByRole("heading", { level: 3, name: /Use Postgres for search/ })).toBeVisible();
    await expect(panel.getByText("Decided", { exact: true })).toBeVisible();
  }
});
