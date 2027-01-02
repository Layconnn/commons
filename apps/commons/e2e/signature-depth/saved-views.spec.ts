import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Signature depth, row 8 (H2 FRD, F13; FR-37, FR-38, FR-43): a member saves
// the filtered decision list as a view, which shows in the sidebar of their
// other open tab without a reload; opening it restores the page and filters;
// renaming, moving and deleting follow there too. A teammate never sees it,
// and a view naming a member who left opens without that filter and says so.
// The member also works at phone width, through the navigation drawer.
test.setTimeout(120_000);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const views = (page: Page) => page.getByRole("navigation", { name: "Views", exact: true });

async function seeded(browser: Parameters<typeof signUp>[0]) {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Pricing", body: "Should small teams pay?" } });
  const base = { workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdByLabel: "Maya", outcome: "Yes.", rationale: "Growth." };
  await prisma.decision.create({ data: { ...base, createdById: maya.id, ownerId: sam.id, question: "Offer a free plan", status: "DECIDED", decidedAt: new Date(), idempotencyKey: `views-${randomUUID()}` } });
  await prisma.decision.create({ data: { ...base, createdById: maya.id, ownerId: maya.id, question: "Raise the team price", idempotencyKey: `views-${randomUUID()}` } });
  return { maya, sam, workspace, prisma, decisions: `/workspace/${workspace.id}/decisions` };
}

test("a saved view shows in the member's other tab, live, and reopens the page and filters", async ({ browser }) => {
  const { maya, sam, workspace, decisions } = await seeded(browser);
  const other = await maya.context.newPage();
  await other.goto(`/workspace/${workspace.id}`);
  await waitUntilLive(other);
  await expect(other.getByText("Save the filters you use often. They’ll show here.")).toBeVisible();

  await maya.page.goto(`${decisions}?status=DECIDED`);
  const rail = maya.page.getByRole("navigation", { name: "Decision list" });
  await expect(rail.getByRole("region", { name: "Decision filters" }).getByLabel("Status", { exact: true })).toHaveValue("DECIDED");
  await expect(rail.getByRole("link", { name: "Offer a free plan", exact: true })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Raise the team price", exact: true })).toHaveCount(0);

  await rail.getByRole("button", { name: "Save view" }).click();
  const dialog = maya.page.getByRole("dialog", { name: "Save view" });
  await expect(dialog).toContainText("Decisions with Status: Decided");
  await dialog.getByRole("button", { name: "Save view" }).click();
  await expect(dialog.locator("p[role=alert]")).toHaveText("Name the view.");
  await dialog.getByLabel("Name", { exact: true }).fill("Decided only");
  await dialog.getByRole("button", { name: "Save view" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(views(maya.page).getByRole("link", { name: /Decided only/ })).toHaveAttribute("aria-current", "page");

  await expectLive(other, async () => {
    await expect(views(other).getByRole("link", { name: /Decided only/ })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Another view, then reorder; the other tab follows.
  await maya.page.goto(`/workspace/${workspace.id}/discussions`);
  await maya.page.getByRole("button", { name: "Save view" }).click();
  await maya.page.getByRole("dialog", { name: "Save view" }).getByLabel("Name", { exact: true }).fill("Threads");
  await maya.page.getByRole("dialog", { name: "Save view" }).getByRole("button", { name: "Save view" }).click();
  await views(maya.page).getByRole("button", { name: "Options for view Threads" }).click();
  await maya.page.getByRole("menuitem", { name: "Move up" }).click();
  await expect(views(maya.page).getByRole("link").first()).toContainText("Threads");
  await expectLive(other, async () => {
    await expect(views(other).getByRole("link").first()).toContainText("Threads", { timeout: LIVE_WITHIN });
  });

  // Opening the view restores the page and its filters.
  await views(other).getByRole("link", { name: /Decided only/ }).click();
  await expect(other).toHaveURL(new RegExp(`/workspace/${workspace.id}/decisions\\?status=DECIDED$`));
  await expect(other.getByRole("region", { name: "Decision filters" }).getByLabel("Status", { exact: true })).toHaveValue("DECIDED");

  // Rename and delete; the other tab follows.
  await views(maya.page).getByRole("button", { name: "Options for view Decided only" }).click();
  await maya.page.getByRole("menuitem", { name: "Rename" }).click();
  await maya.page.getByRole("dialog", { name: "Rename view" }).getByLabel("Name", { exact: true }).fill("Finalized");
  await maya.page.getByRole("dialog", { name: "Rename view" }).getByRole("button", { name: "Save name" }).click();
  await expectLive(other, async () => {
    await expect(views(other).getByRole("link", { name: /Finalized/ })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await views(maya.page).getByRole("button", { name: "Options for view Finalized" }).click();
  await maya.page.getByRole("menuitem", { name: "Delete" }).click();
  await maya.page.getByRole("dialog", { name: "Delete this view?" }).getByRole("button", { name: "Delete view" }).click();
  await expectLive(other, async () => {
    await expect(views(other).getByRole("link", { name: /Finalized/ })).toHaveCount(0, { timeout: LIVE_WITHIN });
  });

  // Views are personal: Sam sees none of Maya's.
  await sam.page.goto(`/workspace/${workspace.id}`);
  await expect(sam.page.getByText("Save the filters you use often. They’ll show here.")).toBeVisible();
});

test("at phone width, a view naming a member who left opens without that filter and says so", async ({ browser }) => {
  const { maya, sam, workspace, prisma, decisions } = await seeded(browser);
  await maya.page.setViewportSize(PHONE);
  await maya.page.goto(`${decisions}?owner=${sam.id}`);
  await maya.page.getByRole("button", { name: "Save view" }).click();
  await maya.page.getByRole("dialog", { name: "Save view" }).getByLabel("Name", { exact: true }).fill("Sam's decisions");
  await maya.page.getByRole("dialog", { name: "Save view" }).getByRole("button", { name: "Save view" }).click();
  await expect(maya.page.getByRole("dialog", { name: "Save view" })).toHaveCount(0);

  await prisma.workspaceMember.deleteMany({ where: { workspaceId: workspace.id, userId: sam.id } });
  await maya.page.goto(`/workspace/${workspace.id}`);
  await maya.page.getByRole("button", { name: "Open navigation" }).click();
  const link = views(maya.page).getByRole("link", { name: /Sam's decisions/ });
  await expect(link).toContainText("opens without the Owner filter");
  await link.click();

  await expect(maya.page).toHaveURL(new RegExp(`/workspace/${workspace.id}/decisions\\?view=`));
  const notice = maya.page.getByRole("status").filter({ hasText: "opened without the Owner filter" });
  await expect(notice).toBeVisible();
  await expect(maya.page.getByRole("region", { name: "Decision filters" }).getByLabel("Owner", { exact: true })).toHaveValue("");
  await notice.getByRole("button", { name: "Dismiss notice" }).click();
  await expect(notice).toHaveCount(0);
  await expect(maya.page).toHaveURL(new RegExp(`/workspace/${workspace.id}/decisions$`));
});
