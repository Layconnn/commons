import { expect, test, type Page } from "@playwright/test";

import { db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Knowledge, row 2 (H4 FRD, F1 to F4; FR-1 to FR-12, FR-72, NFR-2, NFR-5):
// a member creates a page from the sidebar and names it; a teammate's
// sidebar tree shows it live, follows a rename, a move to the trash and a
// restore without a reload; a private page never reaches the teammate (tree,
// direct link or search); the pages browser lists and searches pages; search
// and Cmd-K find pages; and the browser works at phone width.
test.setTimeout(150_000);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const tree = (page: Page) => page.getByRole("tree", { name: "Pages", exact: true });

async function newPage(page: Page, button: "New page" | "New private page", title: string) {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("menuitem", { name: "Blank page" }).click();
  await expect(page).toHaveURL(/\/pages\/[a-z0-9]+(\?focus=title)?$/, { timeout: 15_000 });
  const field = page.getByRole("textbox", { name: "Page title" });
  await expect(field).toBeFocused();
  await field.fill(title);
  await field.press("Enter");
  return page.url().split("/pages/")[1]!.split("?")[0]!;
}

test("pages: create, rename, trash and restore follow live in a teammate's tree; private pages stay private; browser, search and Cmd-K", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const base = `/workspace/${workspace.id}`;
  const prisma = await db();

  // Sam watches the sidebar while Maya creates a page from it (F1, F2).
  await sam.page.goto(base);
  await waitUntilLive(sam.page);
  await expect(sam.page.getByText("No pages yet. Create one for a proposal, a runbook or meeting notes.")).toBeVisible();

  await maya.page.goto(base);
  await waitUntilLive(maya.page);
  const pageId = await newPage(maya.page, "New page", "Launch plan");
  await expect.poll(async () => (await prisma.page.findUnique({ where: { id: pageId }, select: { title: true } }))?.title).toBe("Launch plan");
  await expect(tree(maya.page).getByRole("treeitem", { name: "Launch plan" })).toHaveAttribute("aria-selected", "true");

  await expectLive(sam.page, async () => {
    await expect(tree(sam.page).getByRole("treeitem", { name: "Launch plan" })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // A rename shows in Sam's tree without a reload (FR-4).
  const field = maya.page.getByRole("textbox", { name: "Page title" });
  await field.fill("Launch plan 2027");
  await field.press("Enter");
  await expectLive(sam.page, async () => {
    await expect(tree(sam.page).getByRole("treeitem", { name: "Launch plan 2027" })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // A private page reaches nobody else: not the tree, not a direct link, not search (NFR-2).
  await maya.page.goto(base);
  const privateId = await newPage(maya.page, "New private page", "Salary notes");
  await expect(maya.page.getByRole("tree", { name: "Private pages" }).getByRole("treeitem", { name: "Salary notes" })).toBeVisible();
  await expect.poll(async () => (await prisma.page.findUnique({ where: { id: privateId }, select: { access: true, title: true } }))).toEqual({ access: "PRIVATE", title: "Salary notes" });
  await sam.page.waitForTimeout(1_500);
  await expect(sam.page.getByText("Salary notes")).toHaveCount(0);

  // Maya trashes the page from its menu; Sam's tree drops it live, and Restore brings it back (F4).
  await maya.page.goto(`${base}/pages/${pageId}`);
  await expect(maya.page.getByRole("heading", { level: 1, name: "Launch plan 2027" })).toBeVisible();
  await maya.page.getByRole("button", { name: "Page menu" }).click();
  await maya.page.getByRole("menuitem", { name: "Move to trash" }).click();
  await expect(maya.page.getByRole("status").filter({ hasText: "Moved to the trash." })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(tree(sam.page).getByRole("treeitem", { name: "Launch plan 2027" })).toHaveCount(0, { timeout: LIVE_WITHIN });
  });
  await maya.page.goto(`${base}/pages?filter=trash`);
  const trash = maya.page.getByRole("table", { name: "Trash" });
  await expect(trash.getByRole("row", { name: /Launch plan 2027/ })).toContainText("Maya");
  await chooseRowAction(maya.page, "Launch plan 2027", "Restore");
  await maya.page.getByRole("dialog", { name: "Restore this page?" }).getByRole("button", { name: "Restore", exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(tree(sam.page).getByRole("treeitem", { name: "Launch plan 2027" })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Sam opens the private page's address: nothing there for him.
  await sam.page.goto(`${base}/pages/${privateId}`);
  await expect(sam.page.getByText("This page doesn't exist or you don't have access to it.")).toBeVisible();

  // The pages browser lists and filters pages (FR-10).
  await sam.page.goto(`${base}/pages`);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Pages" })).toBeVisible();
  const table = sam.page.getByRole("table");
  await expect(table.getByRole("link", { name: "Launch plan 2027", exact: true })).toBeVisible();
  await expect(table.getByText("Salary notes")).toHaveCount(0);
  await sam.page.getByRole("searchbox", { name: "Filter by title" }).fill("zzz");
  await expect(sam.page.getByRole("heading", { name: "No pages match “zzz”" })).toBeVisible();

  // Search finds the shared page and never the private one (FR-12).
  await sam.page.goto(`/search?q=${encodeURIComponent("launch")}&type=page`);
  const results = sam.page.getByRole("region", { name: "Search results" });
  await expect(results.getByRole("link", { name: "Launch plan 2027" })).toBeVisible();
  await sam.page.goto(`/search?q=${encodeURIComponent("salary")}&type=page`);
  await expect(sam.page.getByText("No results for “salary”")).toBeVisible();

  // Cmd-K offers New page in a workspace and finds pages by title.
  await sam.page.goto(`${base}/pages`);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Pages" })).toBeVisible();
  const palette = sam.page.getByRole("dialog", { name: "Command palette" });
  await expect(async () => {
    if (!(await palette.isVisible())) await sam.page.keyboard.press("Control+k");
    await expect(palette).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const combobox = palette.getByRole("combobox", { name: "Type a command or search" });
  await combobox.fill("new page");
  // "New page", named with the workspace it applies to (not "New page from template").
  await expect(palette.getByRole("option", { name: `New page ${workspace.name}`, exact: true })).toBeVisible();
  await combobox.fill("launch plan");
  await palette.getByRole("option", { name: /Launch plan 2027/ }).click();
  await expect(sam.page).toHaveURL(`${base}/pages/${pageId}`);

  // Phone width: the browser fits without sideways scrolling (NFR-5).
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(`${base}/pages`);
  await expect(sam.page.getByRole("link", { name: "Launch plan 2027", exact: true })).toBeVisible();
  const overflow = await sam.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await maya.context.close();
  await sam.context.close();
});
