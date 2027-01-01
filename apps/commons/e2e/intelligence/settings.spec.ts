import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Intelligence settings, row 2 (H6 TDD, test plan; FRD F1, F2, FR-1 to FR-4,
// FR-8, FR-46, FR-49, NFR-6). The app runs with AI_FAKE_MODEL=1, so AI counts
// as configured and nothing calls Google. Olu (the owner) turns AI on after
// reading the disclosure; Sam, a member with workspace settings open, sees
// the switch turn on without a reload, then off again. Sam hides AI features
// in one tab and his other tab follows. The settings fit a phone.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

test("intelligence settings: the switch with its disclosure, live for members, and AI preferences across tabs", async ({ browser }) => {
  const olu = await signUp(browser, "Olu");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(olu, sam);
  const settings = `/workspace/${workspace.id}/settings`;

  // Sam, a member, sees the state only.
  await sam.page.goto(settings);
  const samSection = sam.page.getByRole("region", { name: "Intelligence" });
  await expect(sam.page.getByRole("heading", { name: "Intelligence", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(samSection.getByText("Off", { exact: true })).toBeVisible();
  await expect(samSection.getByRole("switch")).toHaveCount(0);
  await expect(samSection.getByText("Only admins and the owner can change this.")).toBeVisible();
  await waitUntilLive(sam.page);

  // Olu turns AI on: the disclosure first, then the acknowledgement.
  await olu.page.goto(settings);
  const toggle = olu.page.getByRole("switch", { name: `Use AI in ${workspace.name}`, exact: true });
  await expect(toggle).toHaveAttribute("aria-checked", "false", { timeout: 15_000 });
  await expect(olu.page.getByText("No AI requests yet.")).toBeVisible();
  await toggle.click();
  const dialog = olu.page.getByRole("dialog", { name: `Turn on AI in ${workspace.name}?` });
  await expect(dialog.getByText("Google's Gemini API.")).toBeVisible();
  await expect(dialog.getByText(/never private channels, direct messages or private pages/)).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Turn on AI", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox", { name: `I understand and want to use AI in ${workspace.name}`, exact: true }).check();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(olu.page.getByRole("status").filter({ hasText: `AI is on in ${workspace.name}.` })).toBeVisible();
  await expect(olu.page.getByText("0 of 200 AI requests today")).toBeVisible();

  // Sam's settings follow without a reload (FR-46).
  await expectLive(sam.page, async () => {
    await expect(samSection.getByText("Turned on by Olu on", { exact: false })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(samSection.getByText("On", { exact: true })).toBeVisible();

  // One AI_ENABLED event on the workspace (FR-49).
  const prisma = await db();
  const events = await prisma.activityEvent.findMany({ where: { workspaceId: workspace.id, kind: { in: ["AI_ENABLED", "AI_DISABLED"] } } });
  expect(events.map((event) => [event.kind, event.actorUserId])).toEqual([["AI_ENABLED", olu.id]]);

  // Off, with Undo; Sam sees it too.
  await toggle.click();
  await expect(olu.page.getByRole("status").filter({ hasText: "AI is off. Cached AI summaries were deleted." })).toBeVisible();
  await expect(olu.page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(samSection.getByText("Turned off by Olu on", { exact: false })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Sam hides AI features in one tab; his other tab follows (FR-4).
  await sam.page.goto("/settings/appearance");
  const other = await sam.context.newPage();
  await other.goto("/settings/appearance");
  const features = sam.page.getByRole("switch", { name: /^Show AI features/ });
  const otherFeatures = other.getByRole("switch", { name: /^Show AI features/ });
  await expect(features).toBeChecked({ timeout: 15_000 });
  await expect(otherFeatures).toBeChecked({ timeout: 15_000 });
  await waitUntilLive(other);
  // A controlled switch: it shows the new value once the save starts.
  await features.click();
  await expect(features).not.toBeChecked();
  await expectLive(other, async () => {
    await expect(otherFeatures).not.toBeChecked({ timeout: LIVE_WITHIN });
  });
  expect((await prisma.userPreference.findUniqueOrThrow({ where: { userId: sam.id } })).aiFeatures).toBe(false);
  await other.close();

  // The settings fit a phone.
  await olu.page.setViewportSize(PHONE);
  await olu.page.goto(settings);
  await expect(olu.page.getByRole("switch", { name: `Use AI in ${workspace.name}`, exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await olu.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
