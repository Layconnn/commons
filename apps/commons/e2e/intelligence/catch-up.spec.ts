import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Catch me up, row 4 (H6 TDD, test plan; FRD F3, FR-18 to FR-24, FR-46,
// NFR-6), with the fake model (AI_FAKE_MODEL=1 in the Playwright app): Ada
// comes back to a workspace where Sam started three discussions. Her Home
// shows a Catch me up card; the page lists What changed and makes the brief
// once, on open. Sam then posts in a channel: What changed and "1 new thing
// since this brief" arrive live in Ada's tab without a model call. Ada marks
// the workspace as caught up in one tab: her other Catch me up tab says
// "You're caught up." and her Home card disappears, both without a reload.
// The sidebar and Cmd-K reach the page; it fits a phone. Each run seeds its
// own workspace, channel and changes.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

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

test("catch me up: Home card, What changed and the brief, new changes live without a model call, caught up in every tab", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  // AI is on (the server's current free terms); Ada's last visit ended an hour ago.
  await prisma.workspace.update({ where: { id: workspace.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: ada.id, aiChangedAt: new Date() } });
  const lastVisit = new Date(Date.now() - 60 * 60_000);
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: ada.id } }, data: { catchUpFrom: lastVisit, lastActiveAt: lastVisit } });
  const channel = await prisma.conversation.create({
    data: { workspaceId: workspace.id, kind: "PUBLIC_CHANNEL", name: `launch-${randomUUID().slice(0, 6)}`, createdById: ada.id, createdByLabel: "Ada", memberCount: 2 },
  });
  await prisma.conversationMember.createMany({ data: [ada, sam].map((member) => ({ conversationId: channel.id, workspaceId: workspace.id, userId: member.id })) });
  // While she was away, Sam started three discussions.
  for (const title of ["Pricing for teams", "Search options", "Hiring plan"]) {
    await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: sam.id, title, body: `${title}: what do we think?` } });
  }
  const usage = () => prisma.aiUsage.count({ where: { workspaceId: workspace.id, userId: ada.id } });

  // Home: a Catch me up card for the workspace (no AI). Ada's first tab holds
  // her session's CSRF token, so the mutations (brief, mark as caught up) run
  // here; her other tabs only read.
  const home = ada.page;
  await home.goto("/workspace");
  const cards = home.getByRole("list", { name: "Catch me up" });
  const card = cards.getByRole("link", { name: new RegExp(`${workspace.name}.*3 changes since`) });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toHaveAttribute("href", `/workspace/${workspace.id}/catch-up`);
  await waitUntilLive(home);

  // The page: the window, What changed, and the brief made once on open.
  await card.click();
  await expect(home).toHaveURL(new RegExp(`/workspace/${workspace.id}/catch-up$`));
  await expect(home.getByRole("heading", { level: 1, name: "Catch me up" })).toBeVisible();
  await expect(home.getByText(/^Since your last visit · /)).toBeVisible();
  const changes = home.getByRole("region", { name: /^What changed/ });
  await expect(changes.getByRole("link", { name: "Pricing for teams", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(changes.getByRole("heading", { name: /^What changed · 3$/ })).toBeVisible();
  await expect.poll(usage, { timeout: 20_000 }).toBe(1);
  expect(await prisma.aiCache.count({ where: { workspaceId: workspace.id, userId: ada.id, feature: "CATCH_UP" } })).toBe(1);
  await waitUntilLive(home);

  // A second tab of Ada's on the same page, and her Home in a third.
  const other = await ada.context.newPage();
  await other.goto(`/workspace/${workspace.id}/catch-up`);
  await expect(other.getByRole("link", { name: "Hiring plan", exact: true })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(other);
  const homeAgain = await ada.context.newPage();
  await homeAgain.goto("/workspace");
  await expect(homeAgain.getByRole("list", { name: "Catch me up" }).getByRole("link", { name: new RegExp(workspace.name) })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(homeAgain);

  // Sam posts: What changed and "1 new thing since this brief" arrive without a model call.
  expect(await mutate(sam.page, "message.send", { workspaceId: workspace.id, conversationId: channel.id, body: "Launch moves to Friday", clientNonce: randomUUID() })).toBe(200);
  await expectLive(home, async () => {
    await expect(changes.getByRole("link", { name: `#${channel.name}`, exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(home.getByText("1 new thing since this brief", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(home.getByRole("button", { name: "Update brief", exact: true })).toBeVisible();
  });
  expect(await usage()).toBe(1);

  // Phone width: the page fits without sideways scrolling.
  await home.setViewportSize(PHONE);
  await expect(home.getByRole("button", { name: "Mark as caught up", exact: true })).toBeVisible();
  expect(await noSideScroll(home)).toBe(true);

  // Mark as caught up in one tab: the other tab and Home follow, live.
  await home.getByRole("button", { name: "Mark as caught up", exact: true }).click();
  await expect(home.getByText(/^You're caught up\. Nothing changed since /)).toBeVisible({ timeout: LIVE_WITHIN });
  await expectLive(other, async () => {
    await expect(other.getByText(/^You're caught up\. Nothing changed since /)).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(other.getByRole("link", { name: "Hiring plan", exact: true })).toHaveCount(0);
  });
  await expectLive(homeAgain, async () => {
    await expect(homeAgain.getByRole("list", { name: "Catch me up" })).toHaveCount(0, { timeout: LIVE_WITHIN });
  });
  const member = await prisma.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: ada.id } } });
  expect(member.catchUpFrom!.getTime()).toBeGreaterThan(lastVisit.getTime());

  // The sidebar reaches the page; so does Cmd-K.
  await homeAgain.goto(`/workspace/${workspace.id}`);
  await homeAgain.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Catch me up", exact: true }).click();
  await expect(homeAgain).toHaveURL(new RegExp(`/workspace/${workspace.id}/catch-up$`));
  await homeAgain.goto(`/workspace/${workspace.id}`);
  const palette = homeAgain.getByRole("dialog", { name: "Command palette" });
  await expect(async () => {
    if (!(await palette.isVisible())) await homeAgain.keyboard.press("Control+k");
    await expect(palette).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await palette.getByRole("combobox", { name: "Type a command or search" }).fill("Catch me up");
  await palette.getByRole("option", { name: /^Catch me up/ }).first().click();
  await expect(homeAgain).toHaveURL(new RegExp(`/workspace/${workspace.id}/catch-up$`));
});
