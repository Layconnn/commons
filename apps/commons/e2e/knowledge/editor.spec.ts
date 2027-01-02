import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";

// Knowledge, row 3 (H4 FRD, F5; FR-13 to FR-22, FR-72): Maya writes in a
// page with Markdown shortcuts, the "/" block menu and an "@" mention while
// Sam, on the same page in another browser, sees each change arrive without
// a reload; the header says Saved and a reload keeps everything; a block
// link scrolls to its block; a Locked page is read-only for Sam with live
// changes; Maya's private page never opens for Sam; the editor fits a phone.
test.setTimeout(240_000);
test.afterEach(clearNotificationBacklog);

// Remote edits arrive by polling until row 9's live relay (4 s) plus the
// sender's batching (2 s alone).
const LIVE_WITHIN = 15_000;
const PHONE = { width: 390, height: 844 };

const editorOf = (page: Page) => page.getByRole("textbox", { name: "Page content", exact: true });

// Pages are created in the database: page.create is row 2's. Until row 2's
// page.get is on dev the page view can't open any page, and this test waits.
async function openPage(member: Member, href: string) {
  await member.page.goto(href);
  const ready = editorOf(member.page).or(member.page.getByText("Pages are on their way"));
  await expect(ready.first()).toBeVisible({ timeout: 30_000 });
  return !(await member.page.getByText("Pages are on their way").isVisible());
}

test("editor: blocks, mentions and saving, live in a second browser; read-only readers; private pages stay private", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const created = (title: string, extra: Record<string, unknown> = {}) => prisma.page.create({
    data: { workspaceId: workspace.id, position: `a${Math.random().toString(36).slice(2, 8)}`, title, createdById: maya.id, createdByLabel: maya.name, ownerId: maya.id, ...extra },
  });
  const plan = await created("Launch plan");
  const base = `/workspace/${workspace.id}/pages`;

  test.skip(!(await openPage(maya, `${base}/${plan.id}`)), "page.get arrives with row 2 (Pages); the editor opens inside the page view");
  await waitUntilLive(maya.page);
  await openPage(sam, `${base}/${plan.id}`);
  await waitUntilLive(sam.page);

  // Maya writes; Sam's copy follows without reloading.
  const mayaEditor = editorOf(maya.page);
  const samEditor = editorOf(sam.page);
  await expect(mayaEditor).toHaveAttribute("aria-multiline", "true");
  await mayaEditor.click();
  await maya.page.keyboard.type("We ship on Friday.");
  await expect(maya.page.getByText("Saved", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  await expectLive(sam.page, async () => {
    await expect(samEditor).toContainText("We ship on Friday.", { timeout: LIVE_WITHIN });
  });

  // The "/" block menu is a listbox the keyboard drives.
  await maya.page.keyboard.press("Enter");
  await maya.page.keyboard.type("/head");
  const blocks = maya.page.getByRole("listbox", { name: "Blocks" });
  await expect(blocks).toBeVisible();
  await expect(blocks.getByRole("option")).toHaveCount(3);
  await expect(mayaEditor).toHaveAttribute("aria-activedescendant", /.+/);
  await maya.page.keyboard.press("ArrowDown");
  await maya.page.keyboard.press("Enter");
  await expect(blocks).toHaveCount(0);
  await maya.page.keyboard.type("Agenda");
  await expect(mayaEditor.locator("h2", { hasText: "Agenda" })).toBeVisible();

  // Markdown shortcuts: a to-do and a bulleted list.
  await maya.page.keyboard.press("Enter");
  await maya.page.keyboard.type("[ ] Book the venue ");
  // "@" mentions a member.
  await maya.page.keyboard.type("@sa");
  const members = maya.page.getByRole("listbox", { name: "Members" });
  await expect(members.getByRole("option", { name: /Sam/ })).toBeVisible({ timeout: 10_000 });
  await maya.page.keyboard.press("Enter");
  await expect(mayaEditor.locator(".mention", { hasText: "@Sam" })).toBeVisible();
  await expect(mayaEditor.locator('ul[data-type="taskList"]')).toHaveCount(1);

  await expectLive(sam.page, async () => {
    await expect(samEditor.locator("h2", { hasText: "Agenda" })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(samEditor.locator(".mention", { hasText: "@Sam" })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Alt+Shift+Up moves the to-do above the heading, and says so.
  await maya.page.keyboard.press("Alt+Shift+ArrowUp");
  await expect(maya.page.getByRole("status").filter({ hasText: "Moved up" })).toHaveCount(1);
  await expect(mayaEditor.locator(":scope > *").nth(1)).toHaveAttribute("data-type", "taskList");

  // Saved means saved: a reload keeps every block.
  await expect(maya.page.getByText("Saved", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  await maya.page.reload();
  await expect(editorOf(maya.page)).toContainText("We ship on Friday.");
  await expect(editorOf(maya.page).locator("h2", { hasText: "Agenda" })).toBeVisible();
  await expect(editorOf(maya.page).locator(".mention", { hasText: "@Sam" })).toBeVisible();

  // A block link scrolls to its block and highlights it.
  const blockId = await editorOf(maya.page).locator("h2").getAttribute("data-block-id");
  expect(blockId).toMatch(/^b[a-z0-9]+$/);
  await sam.page.goto(`${base}/${plan.id}#b-${blockId}`);
  await expect(editorOf(sam.page).locator(`[data-block-id="${blockId}"]`)).toHaveClass(/page-block-flash/, { timeout: 10_000 });

  // A Locked page: Sam reads it (live), but can't edit it.
  const locked = await created("Pricing", { access: "LOCKED" });
  await openPage(maya, `${base}/${locked.id}`);
  await openPage(sam, `${base}/${locked.id}`);
  await waitUntilLive(sam.page);
  await expect(editorOf(sam.page)).toHaveAttribute("contenteditable", "false");
  await expect(editorOf(sam.page)).toHaveAttribute("aria-readonly", "true");
  await expect(sam.page.getByText("You can read this page.", { exact: false })).toBeVisible();
  await editorOf(maya.page).click();
  await maya.page.keyboard.type("Plans start at ten dollars.");
  await expectLive(sam.page, async () => {
    await expect(editorOf(sam.page)).toContainText("Plans start at ten dollars.", { timeout: LIVE_WITHIN });
  });

  // Maya's private page: Sam can't open it, and never gets its content.
  const secret = await created("Salary notes", { access: "PRIVATE" });
  const sessions: string[] = [];
  sam.page.on("response", (response) => { if (response.url().includes("pageDoc.session") && response.ok()) sessions.push(response.url()); });
  await sam.page.goto(`${base}/${secret.id}`);
  await expect(sam.page.getByText("Page not found")).toBeVisible({ timeout: 20_000 });
  await expect(editorOf(sam.page)).toHaveCount(0);
  await expect(sam.page.getByText("Salary notes")).toHaveCount(0);
  expect(sessions).toEqual([]);

  // Phone width: the editor fits without sideways scrolling.
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(`${base}/${plan.id}`);
  await expect(editorOf(sam.page)).toContainText("We ship on Friday.");
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
