import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Ask the workspace, row 3 (H6 TDD, test plan; FRD F4, FR-25 to FR-31,
// FR-15, FR-46, NFR-6), with the fake model (AI_FAKE_MODEL=1, never
// Google): Sam opens Ask from the sidebar and asks about a proposed
// decision; the answer cites it and shows its card; when Ada finalizes the
// decision in her own browser, Sam's card says Decided without a reload. The
// thread survives a reload of the tab and Clear empties it. Ada asks from
// Cmd-K with Tab, from a decision's "Ask about this decision", and gets the
// not-found state with Ask the team. Each run seeds its own workspace (AI
// turned on, as a manager would) and decision.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const ANSWER_WITHIN = 20_000;
const PHONE = { width: 390, height: 844 };

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const field = (page: Page, workspaceName: string) =>
  page.getByRole("textbox", { name: `Ask about decisions, discussions, channels and pages in ${workspaceName}`, exact: true });
const thread = (page: Page) => page.getByRole("list", { name: "Questions and answers", exact: true });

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

async function ask(page: Page, workspaceName: string, question: string) {
  await field(page, workspaceName).fill(question);
  await field(page, workspaceName).press("Enter");
}

test("ask the workspace: a cited answer with its decision card, the card updates live, the session thread, Cmd-K, scopes and not found", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  // A manager turned AI on and accepted the server's current (free) terms.
  await prisma.workspace.update({ where: { id: workspace.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: ada.id, aiChangedAt: new Date() } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, question: "Use Postgres for search", sourceDiscussionTitle: "Search options", createdById: ada.id, createdByLabel: "Ada",
      idempotencyKey: `ask-e2e-${randomUUID()}`, outcome: "Postgres full-text search.", rationale: "One database is cheaper to run.", ownerId: ada.id,
    },
  });
  const base = `/workspace/${workspace.id}`;

  // Sam opens Ask from the sidebar and asks (F4.1, F4.2).
  await sam.page.goto(base);
  await sam.page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Ask", exact: true }).click();
  await expect(sam.page).toHaveURL(`${base}/ask`);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Ask" })).toBeVisible();
  await waitUntilLive(sam.page);
  await ask(sam.page, workspace.name, "What did we decide about Postgres search?");
  const samThread = thread(sam.page);
  await expect(samThread.getByRole("heading", { level: 2, name: "What did we decide about Postgres search?" })).toBeVisible({ timeout: ANSWER_WITHIN });
  const card = samThread.locator(`li[data-decision-id="${decision.id}"]`);
  await expect(card).toHaveAttribute("data-status", "PROPOSED", { timeout: ANSWER_WITHIN });
  await expect(samThread.getByRole("button", { name: "Who decided this?", exact: true })).toBeVisible();
  // The polite announcement (NFR-5); the shell has other status regions.
  await expect(sam.page.locator("p[role=status].sr-only", { hasText: /^Answer ready, \d+ sources?$/ })).toHaveCount(1);

  // Ada finalizes it in her own browser; Sam's card follows without a reload (FR-15, FR-46).
  expect(await mutate(ada.page, "decision.finalize", { workspaceId: workspace.id, decisionId: decision.id, expectedVersion: 1 })).toBe(200);
  await expectLive(sam.page, async () => {
    await expect(card).toHaveAttribute("data-status", "DECIDED", { timeout: LIVE_WITHIN });
  });

  // The thread stays in this tab across a reload; Clear empties it (FR-31).
  await sam.page.reload();
  await expect(thread(sam.page).getByRole("heading", { level: 2, name: "What did we decide about Postgres search?" })).toBeVisible();
  await sam.page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(thread(sam.page)).toHaveCount(0);
  await expect(sam.page.getByText("What would you like to know?")).toBeVisible();
  // Phone width: no sideways scrolling (NFR-6).
  await sam.page.setViewportSize(PHONE);
  expect(await noSideScroll(sam.page)).toBe(true);

  // Ada asks from Cmd-K: typing a question and pressing Tab opens Ask and asks it (FR-25).
  await ada.page.goto(`${base}/decisions`);
  await expect(ada.page.getByRole("heading", { level: 1 })).toBeVisible();
  const palette = ada.page.getByRole("dialog", { name: "Command palette" });
  await expect(async () => {
    if (!(await palette.isVisible())) await ada.page.keyboard.press("Control+k");
    await expect(palette).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const combobox = palette.getByRole("combobox", { name: "Type a command or search" });
  await combobox.fill("Who owns Postgres search?");
  await expect(palette.getByRole("option", { name: /^Ask Commons about “Who owns Postgres search\?”/ })).toBeVisible();
  await combobox.press("Tab");
  await expect(ada.page).toHaveURL(`${base}/ask`);
  const adaThread = thread(ada.page);
  await expect(adaThread.getByRole("heading", { level: 2, name: "Who owns Postgres search?" })).toBeVisible({ timeout: ANSWER_WITHIN });
  await expect(adaThread.locator(`li[data-decision-id="${decision.id}"]`)).toHaveAttribute("data-status", "DECIDED", { timeout: ANSWER_WITHIN });

  // From the decision: "Ask about this decision" fills the scope (FR-26).
  await ada.page.goto(`${base}/decisions/${decision.id}`);
  await ada.page.getByRole("button", { name: "More actions" }).click();
  await ada.page.getByRole("menuitem", { name: "Ask about this decision", exact: true }).click();
  await expect(ada.page).toHaveURL(new RegExp(`/ask\\?scope=decision%3A${decision.id}`));
  await expect(ada.page.getByRole("button", { name: "Remove the scope Use Postgres for search", exact: true })).toBeVisible();
  await ask(ada.page, workspace.name, "Why was this chosen?");
  await expect(thread(ada.page).getByText("About Use Postgres for search", { exact: true }).last()).toBeVisible({ timeout: ANSWER_WITHIN });
  await expect(thread(ada.page).locator(`li[data-decision-id="${decision.id}"]`).last()).toBeVisible({ timeout: ANSWER_WITHIN });

  // Nothing in the record: not found, with Search instead and Ask the team (FR-29).
  await ada.page.getByRole("button", { name: "Remove the scope Use Postgres for search", exact: true }).click();
  await ask(ada.page, workspace.name, "Who approved the zyzzyva xylograph?");
  await expect(thread(ada.page).getByText("Commons doesn't have a record of that yet.", { exact: true })).toBeVisible({ timeout: ANSWER_WITHIN });
  await expect(thread(ada.page).getByRole("link", { name: "Ask the team", exact: true })).toHaveAttribute("href", `${base}/discussions?title=Who%20approved%20the%20zyzzyva%20xylograph%3F#new-discussion`);
  await thread(ada.page).getByRole("link", { name: "Ask the team", exact: true }).click();
  await expect(ada.page.locator("#discussion-title")).toHaveValue("Who approved the zyzzyva xylograph?");

  await ada.context.close();
  await sam.context.close();
});
