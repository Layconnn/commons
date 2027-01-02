import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signInAgain, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Public API, row 6 (H7 TDD, test plan; FRD F6, FR-32 to FR-40): Ada creates
// a personal token in Settings, which appears in her second browser and on
// the owner's API page without a reload; a script proposes a decision with it
// and the proposal appears live for Olu, "via API"; Olu revokes the token
// here and the next request is refused. Then a workspace token that only
// reads, and the public developers page.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 10_000;
const PHONE = { width: 390, height: 844 };
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("a personal token: made in Settings, used by a script, seen live via API, and stopped by an admin", async ({ browser, request }) => {
  const olu = await signUp(browser, "Olu");
  const ada = await signUp(browser, "Ada");
  const workspace = await sharedWorkspace(olu, ada);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: olu.id, title: "Release day", body: "When do we ship?" } });
  const base = `/workspace/${workspace.id}`;

  const ada2 = await signInAgain(browser, ada);
  await ada2.page.goto("/settings/api-tokens");
  await expect(ada2.page.getByText("No tokens yet.", { exact: true })).toBeVisible();
  await waitUntilLive(ada2.page);
  await olu.page.goto(`${base}/settings/api`);
  await expect(olu.page.getByRole("heading", { level: 1, name: "API", exact: true })).toBeVisible();
  await expect(olu.page.getByText("No personal tokens reach this workspace.", { exact: true })).toBeVisible();
  await waitUntilLive(olu.page);

  // Settings lists API tokens; she makes one.
  await ada.page.goto("/settings");
  await ada.page.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link", { name: /^API tokens/ }).click();
  await expect(ada.page).toHaveURL("/settings/api-tokens");
  await ada.page.getByRole("button", { name: "New token", exact: true }).click();
  const dialog = ada.page.getByRole("dialog", { name: "New token", exact: true });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Release bot");
  // Her list of workspaces was cached before this one was seeded; "all" doesn't depend on it.
  await dialog.getByRole("checkbox", { name: /^All your workspaces/ }).check();
  await dialog.getByRole("checkbox", { name: /decisions:write/ }).check();
  await dialog.getByRole("button", { name: "Create token", exact: true }).click();
  const reveal = ada.page.getByRole("dialog", { name: "Your new token", exact: true });
  await expect(reveal.getByText("You won’t see this again.", { exact: true })).toBeVisible();
  const secret = await reveal.getByRole("textbox", { name: "Token", exact: true }).inputValue();
  expect(secret).toMatch(/^cmns_pat_/);
  await reveal.getByRole("button", { name: "Done", exact: true }).click();

  // Her other browser and the owner's page show it without a reload, never the token itself.
  await expectLive(ada2.page, async () => { await expect(ada2.page.getByRole("table", { name: "Your API tokens", exact: true }).getByText("Release bot", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN }); });
  await expectLive(olu.page, async () => { await expect(olu.page.getByRole("table", { name: "Members' personal tokens", exact: true }).getByText("Release bot", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN }); });
  expect(await ada2.page.content()).not.toContain(secret);

  // A script proposes a decision; Olu, reading the decisions, sees it arrive.
  await olu.page.goto(`${base}/decisions`);
  await waitUntilLive(olu.page);
  const authorization = { authorization: `Bearer ${secret}` };
  const proposed = await request.post(`/api/v1/workspaces/${workspace.id}/decisions`, { headers: { ...authorization, "idempotency-key": `release-${workspace.id}` }, data: { discussionId: discussion.id, question: "Do we ship on Friday?", outcome: "Yes, after the last check." } });
  expect(proposed.status()).toBe(201);
  const decision = (await proposed.json()) as { id: string; createdBy: { id: string; via: string } };
  expect(decision.createdBy).toMatchObject({ id: ada.id, via: "API" });
  const arrived = olu.page.getByRole("link", { name: /Do we ship on Friday\?/ }).first();
  await expectLive(olu.page, async () => { await expect(arrived).toBeVisible({ timeout: LIVE_WITHIN }); });
  await arrived.click();
  await expect(olu.page.getByRole("heading", { level: 1, name: "Do we ship on Friday?", exact: true })).toBeVisible();
  await expect(olu.page.getByText("via API", { exact: true }).first()).toBeVisible();

  // Olu stops it in this workspace, in place; the next request is refused, and Ada is told.
  await olu.page.goto(`${base}/settings/api`);
  const members = olu.page.getByRole("table", { name: "Members' personal tokens", exact: true });
  await chooseRowAction(olu.page, "Release bot", "Revoke token");
  await olu.page.getByRole("dialog", { name: "Revoke Release bot?" }).getByRole("button", { name: "Revoke token", exact: true }).click();
  await expect(members.getByText("Revoked here", { exact: true })).toBeVisible();
  expect((await request.get(`/api/v1/workspaces/${workspace.id}/decisions`, { headers: authorization })).status()).toBe(403);
  await chooseRowAction(ada2.page, "Release bot", "View details");
  await expectLive(ada2.page, async () => { await expect(ada2.page.getByRole("dialog").getByText(`Revoked by an admin in ${workspace.name}.`, { exact: true })).toBeVisible({ timeout: LIVE_WITHIN }); });

  // Phones: nothing scrolls sideways.
  for (const page of [olu.page, ada2.page]) {
    await page.setViewportSize(PHONE);
    expect(await noSideScroll(page)).toBe(true);
  }
  for (const member of [olu, ada, ada2]) await member.context.close();
});

test("a workspace token only reads, and the developers page is public", async ({ browser, page, request }) => {
  const olu = await signUp(browser, "Olu");
  const workspace = await sharedWorkspace(olu);
  await olu.page.goto(`/workspace/${workspace.id}/settings/api`);
  await olu.page.getByRole("button", { name: "New workspace token", exact: true }).click();
  const dialog = olu.page.getByRole("dialog", { name: "New workspace token", exact: true });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Dashboard");
  await dialog.getByRole("button", { name: "Create token", exact: true }).click();
  const secret = await olu.page.getByRole("dialog", { name: "Your new token", exact: true }).getByRole("textbox", { name: "Token", exact: true }).inputValue();
  const headers = { authorization: `Bearer ${secret}` };
  const members = await request.get(`/api/v1/workspaces/${workspace.id}/members`, { headers });
  expect(members.status()).toBe(200);
  expect(await members.text()).not.toContain("@example.test");
  const refused = await request.post(`/api/v1/workspaces/${workspace.id}/discussions`, { headers, data: { title: "From a script", body: "Hello" } });
  expect(refused.status()).toBe(403);
  expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("insufficient_scope");
  await olu.context.close();

  await page.goto("/developers");
  await expect(page.getByRole("heading", { level: 1, name: "Your decisions, in your tools." })).toBeVisible();
  await expect(page.getByRole("region", { name: "Endpoints", exact: true }).getByText("POST /workspaces/{id}/decisions", { exact: true })).toBeVisible();
  const document = await request.get("/api/v1/openapi.json");
  expect(((await document.json()) as { openapi: string }).openapi).toBe("3.1.0");
  for (const size of [PHONE, { width: 820, height: 1180 }]) {
    await page.setViewportSize(size);
    expect(await noSideScroll(page)).toBe(true);
  }
});
