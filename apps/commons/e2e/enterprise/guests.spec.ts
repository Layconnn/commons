import { randomUUID } from "node:crypto";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Guests, H7 row 4 (TDD, test plan; FRD F4, FR-20 to FR-26, FR-76): the owner
// invites someone from outside to one channel, who joins by the link, posts,
// and is labelled; then things are shared and unshared while the guest's page
// is open, each arriving there without a reload. Phone width, and both themes.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const composer = (page: Page, label: string) => page.getByRole("textbox", { name: `Message ${label}`, exact: true });

async function seed(browser: Browser) {
  const olu = await signUp(browser, "Olu");
  const gus = await signUp(browser, "Gus");
  const workspace = await sharedWorkspace(olu);
  const prisma = await db();
  const unique = workspace.id.slice(-6);
  const channel = await prisma.conversation.create({ data: { workspaceId: workspace.id, kind: "PUBLIC_CHANNEL", name: `launch-${unique}`, createdById: olu.id, createdByLabel: "Olu", memberCount: 1 } });
  await prisma.conversationMember.create({ data: { conversationId: channel.id, workspaceId: workspace.id, userId: olu.id } });
  const page = await prisma.page.create({ data: { workspaceId: workspace.id, position: "a0", title: `Press kit ${unique}`, createdById: olu.id, createdByLabel: "Olu", ownerId: olu.id, lastEditedAt: new Date(), lastEditedById: olu.id, lastEditedLabel: "Olu" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: olu.id, title: "Vendor talks", body: "Which one?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: olu.id, createdByLabel: "Olu",
      question: `Which vendor for ${unique}?`, outcome: "The small one.", rationale: "They answer the phone.", status: "DECIDED", decidedAt: new Date(), idempotencyKey: randomUUID(),
    },
  });
  return { olu, gus, workspace, channel, page, decision, base: `/workspace/${workspace.id}` };
}

async function audit(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.addScriptTag({ path: axeSource });
    const violations = await page.evaluate(async () => {
      // Text still fading in has too little contrast.
      await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => undefined)));
      type Result = { violations: Array<{ id: string; nodes: Array<{ target: string[] }> }> };
      const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<Result> } })
        .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return result.violations.map((violation) => `${violation.id} at ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
    });
    expect(violations, colorScheme).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null, reducedMotion: null });
}

test("a guest joins by link, sees only what is shared, and follows sharing and unsharing live", async ({ browser }) => {
  const { olu, gus, channel, page, decision, base } = await seed(browser);
  const label = `#${channel.name}`;

  // The owner invites Gus to one channel and copies the link (F4.1).
  await olu.page.goto(`${base}/settings/guests`);
  await expect(olu.page.getByText("No guests. Invite someone from outside", { exact: false })).toBeVisible();
  await olu.page.getByRole("button", { name: "Invite a guest" }).click();
  const invite = olu.page.getByRole("dialog", { name: "Invite a guest" });
  await invite.getByRole("textbox", { name: "Email or username" }).fill(gus.username);
  await invite.getByRole("textbox", { name: "What to share" }).fill("launch");
  await invite.getByRole("button", { name: `Share ${channel.name}`, exact: true }).click();
  await invite.getByRole("button", { name: "Send invite" }).click();
  const ready = olu.page.getByRole("dialog", { name: "Invite ready" });
  const url = await ready.getByRole("textbox", { name: "Invite link" }).inputValue();
  await ready.getByRole("button", { name: "Done" }).click();
  await expect(olu.page.getByText(`@${gus.username}`, { exact: true })).toBeVisible();
  await waitUntilLive(olu.page);

  // Gus joins, and the Guests page shows him without a reload.
  await gus.page.goto(new URL(url).pathname);
  await expect(gus.page.getByText(/You will join as a guest/)).toBeVisible();
  await gus.page.getByRole("button", { name: /^Join / }).click();
  await expect(gus.page).toHaveURL(new RegExp(`${base}/shared$`), { timeout: 20_000 });
  await expect(gus.page.getByRole("heading", { level: 1, name: "Shared with you" })).toBeVisible();
  await expect(gus.page.getByRole("region", { name: "Channels" }).getByRole("link")).toHaveCount(1);
  await expectLive(olu.page, async () => {
    await expect(olu.page.getByRole("row", { name: /Gus/ })).toContainText(label, { timeout: LIVE_WITHIN });
  });
  await audit(olu.page);

  // A page and a decision arrive on his open home as they are shared (FR-22).
  await waitUntilLive(gus.page);
  await olu.page.getByRole("button", { name: "Edit access for Gus" }).click();
  const access = olu.page.getByRole("dialog", { name: "What Gus can open" });
  for (const title of [page.title, decision.question]) {
    await access.getByRole("button", { name: `Share ${title}`, exact: true }).click();
    await expectLive(gus.page, async () => {
      await expect(gus.page.getByRole("main").getByRole("link", { name: new RegExp(title.replace("?", "\\?")) })).toBeVisible({ timeout: LIVE_WITHIN });
    });
  }
  await audit(gus.page);

  // The rest of the workspace leads back to what is shared (F4.3).
  await gus.page.goto(`${base}/members`);
  await expect(gus.page).toHaveURL(new RegExp(`${base}/shared$`));
  await expect(gus.page.getByRole("navigation", { name: "Workspace navigation" })).toHaveCount(0);

  // The decision reads on its own, without the discussion behind it.
  await gus.page.goto(`${base}/decisions/${decision.id}`);
  await expect(gus.page.getByRole("heading", { level: 1, name: decision.question })).toBeVisible();
  await expect(gus.page.getByText("Vendor talks")).toHaveCount(0);

  // The channel at phone width: he posts, and the owner sees his label (FR-23).
  await gus.page.setViewportSize({ width: 390, height: 844 });
  await gus.page.goto(`${base}/c/${channel.id}`);
  await composer(gus.page, label).fill("Hello from outside");
  await composer(gus.page, label).press("Enter");
  await expect(gus.page.getByRole("article", { name: /^Message from Gus at / })).toBeVisible();
  expect(await noSideScroll(gus.page)).toBe(true);
  const theirs = await olu.context.newPage();
  await theirs.goto(`${base}/c/${channel.id}`);
  await expect(theirs.getByRole("article", { name: /^Message from Gus at / }).getByText("Guest", { exact: true })).toBeVisible();

  // Unshared while he has it open: it closes at once (FR-22, NFR-7).
  await waitUntilLive(gus.page);
  await access.getByRole("button", { name: `Unshare ${label}` }).click();
  await expectLive(gus.page, async () => {
    await expect(gus.page.getByText("This was unshared with you.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(gus.page.getByText("Hello from outside")).toHaveCount(0);

  // The Guests page fits a phone too, and removing him ends his access.
  await access.getByRole("button", { name: "Done" }).click();
  await olu.page.setViewportSize({ width: 390, height: 844 });
  await expect(olu.page.getByRole("button", { name: "Remove Gus" })).toBeVisible();
  expect(await noSideScroll(olu.page)).toBe(true);
  await gus.page.goto(`${base}/shared`);
  await expect(gus.page.getByRole("region", { name: "Pages" })).toBeVisible();
  await waitUntilLive(gus.page);
  await olu.page.getByRole("button", { name: "Remove Gus" }).click();
  await olu.page.getByRole("button", { name: "Remove guest" }).click();
  await expectLive(gus.page, async () => {
    await expect(gus.page.getByText(/You no longer have access to/)).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(olu.page.getByText("No guests. Invite someone from outside", { exact: false })).toBeVisible();

  await Promise.all([olu, gus].map((member) => member.context.close()));
});
