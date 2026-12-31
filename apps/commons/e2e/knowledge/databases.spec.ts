import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Databases, row 8 (H4 TDD, test plan; FRD F11, FR-44 to FR-50, FR-72,
// NFR-4, NFR-5): Ada adds a row and fills its cells with the keyboard in the
// table (an ARIA grid) and adds a property; Sam has the same database open
// at phone width and sees each change arrive without a reload, then
// switches to the board and finds the card in its column. Sam cannot open
// Ada's private database. The databases are seeded the way database.create
// stores them, so the flow doesn't depend on the New page menu (row 2).
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const grid = (page: Page) => page.getByRole("grid", { name: "Vendors table" });
const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

// Until the pages row ships page.get, the page view says pages are on their way.
async function pageViewReady(page: Page) {
  const heading = page.getByRole("heading", { level: 1 });
  const waiting = page.getByText("Pages are on their way");
  await expect(heading.or(waiting).first()).toBeVisible({ timeout: 15_000 });
  return !(await waiting.isVisible());
}

test("databases: rows, cells and properties live for the other member, a board, and private databases stay private", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();

  const schema = {
    properties: [
      { id: "title", name: "Title", type: "title" },
      { id: "p_status", name: "Status", type: "select", options: [{ id: "o_new", label: "New", color: "blue" }, { id: "o_won", label: "Won", color: "green" }] },
      { id: "p_signed", name: "Signed", type: "checkbox" },
    ],
  };
  const vendors = await prisma.page.create({
    data: { workspaceId: workspace.id, kind: "DATABASE", position: "a0", title: "Vendors", createdById: ada.id, createdByLabel: "Ada", ownerId: ada.id, dbSchema: schema },
  });
  await prisma.databaseView.createMany({
    data: [
      { workspaceId: workspace.id, databaseId: vendors.id, name: "Table", type: "TABLE", position: "5", createdById: ada.id },
      { workspaceId: workspace.id, databaseId: vendors.id, name: "Pipeline", type: "BOARD", groupBy: "p_status", position: "6", createdById: ada.id },
    ],
  });
  await prisma.page.create({
    data: { workspaceId: workspace.id, databaseId: vendors.id, position: "5", title: "Globex", createdById: ada.id, createdByLabel: "Ada", properties: { p_status: { type: "select", value: "o_new" } } },
  });
  const salaries = await prisma.page.create({
    data: {
      workspaceId: workspace.id, kind: "DATABASE", position: "a1", title: "Salaries", access: "PRIVATE", createdById: ada.id, createdByLabel: "Ada", ownerId: ada.id,
      dbSchema: { properties: [{ id: "title", name: "Title", type: "title" }] },
    },
  });
  const path = `/workspace/${workspace.id}/pages/${vendors.id}`;

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  test.skip(!(await pageViewReady(sam.page)), "The page view arrives with the pages row (page.get).");
  await waitUntilLive(sam.page);
  await ada.page.goto(path);
  await waitUntilLive(ada.page);
  await expect(grid(ada.page).getByRole("gridcell", { name: "Globex", exact: true })).toBeVisible();
  await expect(grid(sam.page).getByRole("gridcell", { name: "Globex", exact: true })).toBeVisible();
  // The table scrolls inside its own region on a phone (NFR-5).
  expect(await noPageScroll(sam.page)).toBe(true);

  // Ada adds a row (FR-46): its title opens for editing at once.
  await ada.page.getByRole("button", { name: "New", exact: true }).click();
  const title = grid(ada.page).getByRole("textbox", { name: "Title", exact: true });
  await expect(title).toBeFocused();
  await title.fill("Acme");
  await title.press("Enter");
  await expect(grid(ada.page).getByRole("gridcell", { name: "Acme", exact: true })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(grid(sam.page).getByRole("gridcell", { name: "Acme", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // With the keyboard (ARIA grid, FR-48): right to Status, Enter, choose Won.
  const acmeRow = grid(ada.page).getByRole("row").filter({ has: ada.page.getByRole("gridcell", { name: "Acme", exact: true }) });
  await acmeRow.getByRole("gridcell", { name: "Acme", exact: true }).focus();
  await ada.page.keyboard.press("ArrowRight");
  await ada.page.keyboard.press("Enter");
  await acmeRow.getByRole("combobox", { name: "Status", exact: true }).selectOption({ label: "Won" });
  await expect(acmeRow.getByRole("gridcell", { name: "Won", exact: true })).toBeVisible();
  // Space ticks a checkbox.
  await ada.page.keyboard.press("ArrowRight");
  await ada.page.keyboard.press(" ");
  await expect(acmeRow.getByRole("gridcell", { name: "Yes", exact: true })).toBeVisible();
  const samAcme = grid(sam.page).getByRole("row").filter({ has: sam.page.getByRole("gridcell", { name: "Acme", exact: true }) });
  await expectLive(sam.page, async () => {
    await expect(samAcme.getByRole("gridcell", { name: "Won", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(samAcme.getByRole("gridcell", { name: "Yes", exact: true })).toBeVisible();
  });

  // Ada adds a property (FR-45); Sam's table gains the column.
  await grid(ada.page).getByRole("button", { name: "Add a property" }).click();
  const dialog = ada.page.getByRole("dialog", { name: "Add a property" });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Score");
  await dialog.getByRole("combobox", { name: "Type", exact: true }).selectOption("number");
  await dialog.getByRole("button", { name: "Add property" }).click();
  await expect(dialog).toBeHidden();
  await expectLive(sam.page, async () => {
    await expect(grid(sam.page).getByRole("columnheader", { name: /Score/ })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Sam switches to the board (FR-49): Acme sits under Won; the view is remembered.
  await sam.page.getByRole("tab", { name: "Pipeline" }).click();
  const won = sam.page.getByRole("region", { name: /board, grouped by Status/ }).getByRole("region", { name: /^Won/ });
  await expect(won.getByRole("article", { name: "Acme", exact: true })).toBeVisible();
  expect(await noPageScroll(sam.page)).toBe(true);
  await sam.page.reload();
  await expect(sam.page.getByRole("tab", { name: "Pipeline" })).toHaveAttribute("aria-selected", "true");

  // Ada moves Globex to Won from its row; Sam's board follows.
  const globexRow = grid(ada.page).getByRole("row").filter({ has: ada.page.getByRole("gridcell", { name: "Globex", exact: true }) });
  await globexRow.getByRole("gridcell", { name: "New", exact: true }).click();
  await globexRow.getByRole("combobox", { name: "Status", exact: true }).selectOption({ label: "Won" });
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("region", { name: /^Won/ }).getByRole("article", { name: "Globex", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Ada's private database: Sam cannot open it.
  await sam.page.goto(`/workspace/${workspace.id}/pages/${salaries.id}`);
  await expect(sam.page.getByText("Page not found")).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByRole("grid")).toHaveCount(0);
});
