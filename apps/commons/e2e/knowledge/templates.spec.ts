import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Knowledge, row 4 (H4 TDD, test plan; FRD F6, FR-23 to FR-25): Maya and Sam
// open the workspace's Templates. Maya previews the built-ins, renames and
// then deletes a workspace template, and each change shows on Sam's open
// page (at phone width) without a reload; Sam then starts a page from the
// Proposal template. The chips on an empty page (FR-26) and Save as template
// in the page menu show inside the page view, whose page header and menu
// arrive with row 2; page-template.integration.test.mjs covers both paths,
// including private pages, until then.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const templateRow = (page: Page, name: string) => page.getByRole("main").getByRole("rowheader", { name: new RegExp(`${name}$`) });
// Opens a template's preview from the menu at the end of its row.
async function preview(page: Page, name: string) {
  await chooseRowAction(page, name, "Use template");
  return page.getByRole("region", { name: `Preview of ${name}` });
}
const closePreview = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

test("templates: built-ins previewed, a workspace template renamed and deleted live for another member, a page started from Proposal", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  // A workspace template Maya saved earlier (pages and their menu arrive with row 2).
  await prisma.page.create({
    data: { workspaceId: workspace.id, position: "5", title: "Incident review", templateDescription: "After an outage", isTemplate: true, createdById: maya.id, createdByLabel: maya.name, ownerId: maya.id },
  });
  const path = `/workspace/${workspace.id}/pages/templates`;

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  await waitUntilLive(sam.page);
  await maya.page.goto(path);
  await waitUntilLive(maya.page);

  // FR-23: six built-ins first, each previewed; Proposal ends with the decisions it asks for.
  await expect(maya.page.getByRole("heading", { name: "Templates", level: 1 })).toBeVisible();
  for (const name of ["Proposal", "Meeting notes", "Project spec", "Retrospective", "One-on-one", "Weekly update", "Incident review"]) {
    await expect(templateRow(maya.page, name)).toBeVisible();
  }
  const proposal = await preview(maya.page, "Proposal");
  await expect(proposal.getByRole("heading", { name: "Decisions this proposal asks for" })).toBeVisible();
  await expect(proposal.getByText("Decision to record")).toBeVisible();
  await closePreview(maya.page);
  const notes = await preview(maya.page, "Meeting notes");
  await expect(notes.getByRole("heading", { name: "Action items" })).toBeVisible();
  await expect(notes.getByText("@Maya").first()).toBeVisible();
  await closePreview(maya.page);

  // FR-25: Maya renames her template; Sam's open list follows.
  await expect(templateRow(sam.page, "Incident review")).toBeVisible();
  await chooseRowAction(maya.page, "Incident review", "Rename");
  const form = maya.page.getByRole("dialog", { name: "Rename template" });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Postmortem");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(templateRow(maya.page, "Postmortem")).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(templateRow(sam.page, "Postmortem")).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(templateRow(sam.page, "Incident review")).toHaveCount(0);
  });
  // Sam neither created it nor manages the workspace: no Rename or Delete for him.
  await sam.page.getByRole("button", { name: "Actions for Postmortem" }).click();
  await expect(sam.page.getByRole("menuitem", { name: "Use template" })).toBeVisible();
  await expect(sam.page.getByRole("menuitem", { name: /^(Rename|Delete)/ })).toHaveCount(0);
  await sam.page.keyboard.press("Escape");

  // Maya deletes it; it leaves Sam's list.
  await chooseRowAction(maya.page, "Postmortem", "Delete");
  await maya.page.getByRole("button", { name: "Delete template", exact: true }).click();
  await expect(templateRow(maya.page, "Postmortem")).toHaveCount(0);
  await expectLive(sam.page, async () => {
    await expect(templateRow(sam.page, "Postmortem")).toHaveCount(0, { timeout: LIVE_WITHIN });
  });
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  // FR-24: Sam starts a page from Proposal; it opens, filled for him.
  await preview(sam.page, "Proposal");
  await sam.page.getByRole("dialog").getByRole("button", { name: "Use template", exact: true }).click();
  await expect(sam.page).toHaveURL(new RegExp(`/workspace/${workspace.id}/pages/c[a-z0-9]+$`), { timeout: 15_000 });
  const pageId = sam.page.url().split("/").at(-1)!;
  const created = await prisma.page.findUniqueOrThrow({ where: { id: pageId } });
  expect(created.title).toBe("Proposal");
  expect(created.fromTemplate).toBe("proposal");
  expect(created.createdById).toBe(sam.id);
  expect(created.plainText).toContain("Decisions this proposal asks for");
  expect(created.plainText).toContain("@Sam");

  await maya.context.close();
  await sam.context.close();
});
