import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Block comments, row 6 (H4 TDD, test plan; FRD F9, FR-34 to FR-37, FR-72,
// NFR-5): Ada and Sam have the same page open, Sam at phone width with the
// comments panel as a bottom sheet. Sam replies to Ada's thread, Ada edits
// her comment and resolves the thread, and Sam answers a new thread, each
// step arriving in the other's panel and header count without a reload. Sam
// cannot open Ada's private page or its comments. The threads are seeded on
// blocks of seeded content, the way the editor's block menu makes them; the
// highlights over their text are drawn once the editor (row 3) is on the page.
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

const content = {
  type: "doc",
  content: [
    { type: "paragraph", attrs: { blockId: "p1" }, content: [{ type: "text", text: "We ship on Friday after the review." }] },
    { type: "paragraph", attrs: { blockId: "p2" }, content: [{ type: "text", text: "Risks: the vendor may slip." }] },
  ],
};

const panel = (page: Page) => page.getByRole("complementary", { name: "Comments" });
const thread = (page: Page, quote: string) => panel(page).getByRole("article", { name: `Thread on “${quote}”` });
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

// Until the pages row ships page.get, the page view says pages are on their way.
async function pageViewReady(page: Page) {
  const heading = page.getByRole("heading", { level: 1 });
  const waiting = page.getByText("Pages are on their way");
  await expect(heading.or(waiting).first()).toBeVisible({ timeout: 15_000 });
  return !(await waiting.isVisible());
}

test("comments: a reply, an edit, a resolve and a new thread, each live for the other member, and private pages stay private", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const { stateFromJson } = await pageSchema();

  const launch = await prisma.page.create({
    data: {
      workspaceId: workspace.id, position: "a0", title: "Launch plan", createdById: ada.id, createdByLabel: "Ada", ownerId: ada.id,
      docState: new Uint8Array(stateFromJson(content)), lastEditedAt: new Date(), lastEditedById: ada.id, lastEditedLabel: "Ada",
    },
  });
  await prisma.pageCommentThread.create({
    data: {
      workspaceId: workspace.id, pageId: launch.id, blockId: "p1", quote: "We ship on Friday after the review.", createdById: ada.id, createdByLabel: "Ada",
      comments: { create: { workspaceId: workspace.id, authorId: ada.id, authorLabel: "Ada", body: "Is Friday **firm**?" } },
    },
  });
  const secret = await prisma.page.create({
    data: { workspaceId: workspace.id, position: "a1", title: "Salary notes", access: "PRIVATE", createdById: ada.id, createdByLabel: "Ada", ownerId: ada.id },
  });
  await prisma.pageCommentThread.create({
    data: {
      workspaceId: workspace.id, pageId: secret.id, blockId: "s1", quote: "Raise", createdById: ada.id, createdByLabel: "Ada",
      comments: { create: { workspaceId: workspace.id, authorId: ada.id, authorLabel: "Ada", body: "Private note" } },
    },
  });
  const path = `/workspace/${workspace.id}/pages/${launch.id}`;

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  test.skip(!(await pageViewReady(sam.page)), "The page view arrives with the pages row (page.get).");
  await waitUntilLive(sam.page);
  await ada.page.goto(path);
  await waitUntilLive(ada.page);

  // The header shows the open count; on the phone it opens a bottom sheet (F9.4).
  await sam.page.getByRole("button", { name: "Comments, 1 open", exact: true }).click();
  await expect(panel(sam.page)).toBeVisible();
  const first = "We ship on Friday after the review.";
  await expect(thread(sam.page, first).getByText("firm", { exact: true })).toBeVisible();
  expect(await noSideScroll(sam.page)).toBe(true);
  await ada.page.getByRole("button", { name: "Comments, 1 open", exact: true }).click();
  await expect(thread(ada.page, first)).toBeVisible();
  // With the editor on the page, the commented block is highlighted for every reader.
  if (await ada.page.locator(".ProseMirror").count()) {
    await expect(ada.page.locator(".ProseMirror [data-thread-id]").first()).toContainText("We ship on Friday");
  }

  // Sam replies (FR-35); Ada's panel follows.
  const samThread = thread(sam.page, first);
  const reply = samThread.getByRole("textbox", { name: `Reply to thread on “${first}”`, exact: true });
  await reply.fill("Yes, unless the review slips.");
  await samThread.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(samThread.getByRole("listitem", { name: "Comment by Sam" })).toBeVisible();
  await expectLive(ada.page, async () => {
    await expect(thread(ada.page, first).getByText("Yes, unless the review slips.")).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Ada edits her comment: "(edited)" shows for Sam.
  const adaThread = thread(ada.page, first);
  await adaThread.getByRole("button", { name: "Edit comment by Ada", exact: true }).click();
  const edit = adaThread.getByRole("textbox", { name: "Edit comment", exact: true });
  await edit.fill("");
  await adaThread.getByRole("button", { name: "Save", exact: true }).click();
  await expect(adaThread.locator("p[role=alert]")).toHaveText("Write a comment.");
  await edit.fill("Is Friday firm for everyone?");
  await adaThread.getByRole("button", { name: "Save", exact: true }).click();
  await expect(adaThread.getByText("Is Friday firm for everyone?")).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(samThread.getByText("Is Friday firm for everyone?")).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(samThread.getByText("(edited)")).toBeVisible();
  });
  // Sam may not edit Ada's comment.
  await expect(samThread.getByRole("button", { name: "Edit comment by Ada", exact: true })).toHaveCount(0);

  // Ada resolves it (FR-36): it leaves Sam's open list and his count, and shows under Resolved.
  await adaThread.getByRole("button", { name: `Resolve thread on “${first}”`, exact: true }).click();
  await expect(panel(ada.page).getByText("No comments. Select text and choose Comment.")).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(samThread).toHaveCount(0, { timeout: LIVE_WITHIN });
    await expect(sam.page.getByRole("button", { name: "Comments", exact: true })).toBeVisible();
  });
  await panel(sam.page).getByRole("button", { name: /^Resolved/ }).click();
  await expect(thread(sam.page, first).getByText("Resolved by Ada")).toBeVisible();
  expect(await noSideScroll(sam.page)).toBe(true);

  // A new thread from Ada arrives for Sam with the count; Sam answers it.
  await prisma.pageCommentThread.create({
    data: {
      workspaceId: workspace.id, pageId: launch.id, blockId: "p2", quote: "Risks: the vendor may slip.", createdById: ada.id, createdByLabel: "Ada",
      comments: { create: { workspaceId: workspace.id, authorId: ada.id, authorLabel: "Ada", body: "Who watches the vendor?" } },
    },
  });
  // Seeded threads have no notice; Ada reopening the first one sends one for both.
  await panel(ada.page).getByRole("button", { name: /^Resolved/ }).click();
  await thread(ada.page, first).getByRole("button", { name: `Reopen thread on “${first}”`, exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("button", { name: "Comments, 2 open", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await panel(sam.page).getByRole("button", { name: /^Open/ }).click();
  const risks = thread(sam.page, "Risks: the vendor may slip.");
  await risks.getByRole("textbox", { name: "Reply to thread on “Risks: the vendor may slip.”", exact: true }).fill("I do. Weekly call.");
  await risks.getByRole("button", { name: "Reply", exact: true }).click();
  await panel(ada.page).getByRole("button", { name: /^Open/ }).click();
  await expectLive(ada.page, async () => {
    await expect(thread(ada.page, "Risks: the vendor may slip.").getByText("I do. Weekly call.")).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Escape closes the panel.
  await panel(sam.page).focus();
  await sam.page.keyboard.press("Escape");
  await expect(panel(sam.page)).toBeHidden();

  // Ada's private page: Sam cannot open it or its comments.
  await sam.page.goto(`/workspace/${workspace.id}/pages/${secret.id}`);
  await expect(sam.page.getByText("Page not found")).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByRole("button", { name: /^Comments/ })).toHaveCount(0);
  await expect(sam.page.getByText("Private note")).toHaveCount(0);
});
