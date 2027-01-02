import path from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";
import { motionSettled } from "../helpers/motion";

// Imports, row 8 (H7 TDD, test plan; FRD F8, FR-49 to FR-55, FR-76, NFR-5,
// NFR-6): Ada previews and imports a zip of Markdown while Sam, an admin, has
// the list open on a phone; the import is cut off, resumed and finished, and
// then undone, and Sam sees each step without reloading. Every rule of the
// server is covered by imports.integration.test.mjs.
test.setTimeout(180_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function problemsIn(page: Page, where: string): Promise<string[]> {
  await page.addScriptTag({ path: axeSource });
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    // The theme follows the system in a listener: measure once it is applied and painted, never halfway.
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    await motionSettled(page);
    await page.evaluate(async () => {
      for (let frame = 0; frame < 2; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    problems.push(...await page.evaluate(async (label) => {
      type Violation = { id: string; help: string; nodes: { target: string[] }[] };
      const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } })
        .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return result.violations.map((violation) => `${label}: ${violation.id} ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
    }, `${where} ${colorScheme}`));
  }
  return problems;
}

test("imports: a preview, an interrupted import resumed, and its undo appear live in another admin's tab", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  await prisma.workspaceMember.updateMany({ where: { workspaceId: workspace.id, userId: sam.id }, data: { role: "ADMIN" } });
  const address = `/workspace/${workspace.id}/settings/imports`;

  await sam.page.setViewportSize({ width: 390, height: 844 });
  await sam.page.goto(address);
  await expect(sam.page.getByText("Nothing imported yet.", { exact: false })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(sam.page);

  // 61 pages: two batches. The first goes through; then the connection drops.
  const files = Object.fromEntries(Array.from({ length: 59 }, (_, index) => [`Notes/Note ${index + 1}.md`, strToU8(`Note ${index + 1}`)]));
  const zip = zipSync({ ...files, "Runbook.md": strToU8("# Runbook\n\nSee [note one](Notes/Note%201.md).\n\n![](map.png)\n\n| Step | Who |\n| --- | --- |\n| 1 | Ada |"), "map.png": new Uint8Array([1]) });
  let batches = 0;
  await ada.page.route(/importer\.addBatch/, async (route) => {
    batches += 1;
    if (batches === 1) await route.continue();
    else await route.abort();
  });
  await ada.page.goto(address);
  await ada.page.getByRole("button", { name: "New import", exact: true }).click({ timeout: 15_000 });
  const form = ada.page.getByRole("dialog", { name: "New import" });
  await form.locator("input[type=file]").setInputFiles({ name: "wiki.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  const preview = form.getByRole("region", { name: "Preview" });
  await expect(preview.getByText("61 pages", { exact: true })).toBeVisible();
  await expect(preview.getByText("1 image won’t be imported.", { exact: false })).toBeVisible();
  const problems = await problemsIn(ada.page, "preview");
  expect(await prisma.page.count({ where: { workspaceId: workspace.id } }), "nothing is written by a preview").toBe(0);
  await form.getByRole("button", { name: "Import", exact: true }).click();
  await expect(form).toHaveCount(0);

  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("rowheader", { name: "wiki.zip" })).toBeVisible({ timeout: LIVE_WITHIN * 2 });
  });
  await chooseRowAction(sam.page, "wiki.zip", "View details");
  const details = sam.page.getByRole("dialog", { name: "wiki.zip" });
  await expect(details.getByText("50 pages of 61 pages", { exact: true })).toBeVisible();
  await expect(details.getByText("Markdown", { exact: true })).toBeVisible();
  expect(await noSideScroll(sam.page)).toBe(true);

  // Ada leaves, comes back, and goes on from where it stopped.
  await ada.page.goto(`/workspace/${workspace.id}/pages`);
  await ada.page.unroute(/importer\.addBatch/);
  await ada.page.goto(address);
  await expect(ada.page.getByRole("progressbar", { name: "Importing wiki.zip" })).toHaveAttribute("aria-valuenow", "82", { timeout: 15_000 });
  problems.push(...await problemsIn(ada.page, "unfinished"));
  await ada.page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(ada.page.getByText("Imported 61 pages from Markdown.")).toBeVisible({ timeout: 20_000 });
  await expectLive(sam.page, async () => {
    await expect(details.getByText("61 pages", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(details.getByText("Imported", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await details.getByRole("button", { name: "Close", exact: true }).click();
  for (const width of [390, 820, 1440]) {
    await sam.page.setViewportSize({ width, height: 900 });
    expect(await noSideScroll(sam.page), `no sideways scroll at ${width}`).toBe(true);
    problems.push(...await problemsIn(sam.page, `imports at ${width}`));
  }

  // The page opens in the editor with its table and link, and says where it came from.
  const runbook = await prisma.page.findFirstOrThrow({ where: { workspaceId: workspace.id, title: "Runbook" } });
  await ada.page.goto(`/workspace/${workspace.id}/pages/${runbook.id}`);
  await expect(ada.page.getByText(/^Imported from Markdown by Ada on /)).toBeVisible({ timeout: 15_000 });
  await expect(ada.page.getByRole("cell", { name: "Ada", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(ada.page.getByText("Image not imported: map.png")).toBeVisible();

  // Undo: the pages go to the trash, and Sam's list says so.
  await ada.page.goto(address);
  await chooseRowAction(ada.page, "wiki.zip", "Undo import");
  await ada.page.getByRole("dialog", { name: "Undo this import?" }).getByRole("button", { name: "Undo import", exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("Undone", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(await prisma.page.count({ where: { workspaceId: workspace.id, archivedAt: null } })).toBe(0);
  expect(problems, problems.join("\n")).toEqual([]);
});
