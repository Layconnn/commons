import { gzipSync } from "node:zlib";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// History, row 7 (H4 TDD, test plan; FRD F10, FR-39 to FR-42, FR-72,
// NFR-5): Ada saves a named version, opens an earlier one, compares it with
// the page and restores it; Sam has the history open at phone width and sees
// each new version arrive without a reload. Sam cannot open Ada's private
// page. Content is seeded through the page schema, the way row 3's editor
// stores it; the restored text reaching open editors is covered by
// page-history.integration.test.mjs (the relay on the page channel).
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

type SchemaModule = typeof import("../../lib/pages/schema");
let schema: SchemaModule | undefined;
async function pageSchema(): Promise<SchemaModule> {
  if (!schema) {
    const { createJiti } = await import("jiti");
    schema = await createJiti(__filename).import<SchemaModule>("../../lib/pages/schema/index.ts");
  }
  return schema;
}

const doc = (...lines: [string, string][]) => ({
  type: "doc",
  content: lines.map(([blockId, text]) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text }] })),
});

const versionsList = (page: Page) => page.getByRole("list", { name: "Versions" });

// Until the pages row ships page.get, the page view says pages are on their way.
async function pageViewReady(page: Page) {
  const heading = page.getByRole("heading", { level: 1 });
  const waiting = page.getByText("Pages are on their way");
  await expect(heading.or(waiting).first()).toBeVisible({ timeout: 15_000 });
  return !(await waiting.isVisible());
}

test("history: a named version and a restore, each live for the other member, and private pages stay private", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const { stateFromJson } = await pageSchema();

  const earlier = doc(["p1", "Ship on Friday"], ["p2", "Venue to be confirmed"]);
  const current = doc(["p1", "Ship on Monday"], ["p3", "Venue booked"]);
  const launch = await prisma.page.create({
    data: {
      workspaceId: workspace.id, position: "a0", title: "Launch plan", createdById: ada.id, createdByLabel: "Ada", ownerId: ada.id,
      docState: new Uint8Array(stateFromJson(current)), lastEditedAt: new Date(), lastEditedById: ada.id, lastEditedLabel: "Ada",
    },
  });
  await prisma.pageVersion.create({
    data: {
      workspaceId: workspace.id, pageId: launch.id, kind: "NAMED", name: "First draft", seq: 0, title: "Launch plan",
      state: new Uint8Array(gzipSync(stateFromJson(earlier))), editorIds: [ada.id], editorLabels: ["Ada"], createdById: ada.id, createdByLabel: "Ada",
      createdAt: new Date(Date.now() - 60 * 60 * 1000),
    },
  });
  const secret = await prisma.page.create({
    data: { workspaceId: workspace.id, position: "a1", title: "Salary notes", access: "PRIVATE", createdById: ada.id, createdByLabel: "Ada", ownerId: ada.id },
  });
  const path = `/workspace/${workspace.id}/pages/${launch.id}`;

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  test.skip(!(await pageViewReady(sam.page)), "The page view arrives with the pages row (page.get).");
  await waitUntilLive(sam.page);
  await ada.page.goto(path);
  await waitUntilLive(ada.page);

  // Sam, on a phone, opens the history: a bottom sheet listing the named version.
  await sam.page.getByRole("button", { name: "History", exact: true }).click();
  const samPanel = sam.page.getByRole("complementary", { name: "History" });
  await expect(samPanel).toBeVisible();
  await expect(versionsList(sam.page).getByRole("button", { name: /First draft/ })).toBeVisible();
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  // Ada saves a named version (FR-40); Sam's list follows.
  await ada.page.getByRole("button", { name: "History", exact: true }).click();
  const adaPanel = ada.page.getByRole("complementary", { name: "History" });
  await adaPanel.getByRole("button", { name: "Save version" }).click();
  await adaPanel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(adaPanel.locator("p[role=alert]")).toHaveText("Name the version.");
  await adaPanel.getByRole("textbox", { name: "Version name", exact: true }).fill("Sent for review");
  await adaPanel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(adaPanel.getByText("Saved the version “Sent for review”.")).toBeVisible();
  await expect(versionsList(ada.page).getByRole("button", { name: /Sent for review/ })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(versionsList(sam.page).getByRole("button", { name: /Sent for review/ })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Ada opens the first draft read-only and compares it with the page (FR-41).
  await versionsList(ada.page).getByRole("button", { name: /First draft/ }).click();
  const dialog = ada.page.getByRole("dialog", { name: "First draft" });
  await expect(dialog.getByText("Ship on Friday")).toBeVisible();
  await dialog.getByRole("button", { name: "Compare with current", exact: true }).click();
  const changes = dialog.getByRole("list", { name: "Changed blocks" });
  await expect(changes.getByText("Added", { exact: true })).toBeVisible();
  await expect(changes.getByText("Removed", { exact: true })).toBeVisible();
  await expect(changes.getByText("Changed", { exact: true })).toBeVisible();
  await expect(changes.locator("del", { hasText: "Friday" })).toBeVisible();
  await expect(changes.locator("ins", { hasText: "Monday" })).toBeVisible();

  // And restores it (FR-42): "Before restore" first, then the restore, live for Sam.
  await dialog.getByRole("button", { name: "Restore this version" }).click();
  await dialog.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(adaPanel.getByText("Restored. The page as it was is kept as “Before restore”.")).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(versionsList(sam.page).getByRole("button", { name: /Restored by Ada/ })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(versionsList(sam.page).getByRole("button", { name: /Before restore/ })).toBeVisible();
  });
  const restored = await prisma.pageVersion.findFirstOrThrow({ where: { pageId: launch.id, kind: "RESTORE" } });
  expect(restored.createdByLabel).toBe("Ada");

  // Sam opens what the page was before the restore, read-only, on the phone.
  await versionsList(sam.page).getByRole("button", { name: /Before restore/ }).click();
  const samDialog = sam.page.getByRole("dialog", { name: "Before restore" });
  await expect(samDialog.getByText("Venue booked")).toBeVisible();
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await sam.page.keyboard.press("Escape");
  await expect(samDialog).toBeHidden();
  await expect(samPanel).toBeVisible();

  // Ada's private page: Sam cannot open it or its history.
  await sam.page.goto(`/workspace/${workspace.id}/pages/${secret.id}`);
  await expect(sam.page.getByText("Page not found")).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByRole("button", { name: "History", exact: true })).toHaveCount(0);
});
