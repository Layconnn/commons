import { createHmac } from "node:crypto";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Required two-step, row 13 (H7 TDD, test plan; FRD F9b, FR-81, FR-82, FR-85,
// FR-87, NFR-6): Olu (the owner) requires two-step while Sam has a page of the
// workspace open. Sam's page turns into the set-up without a reload, Amy's
// (an admin's) member list marks Sam, and Sam goes back to the same page when
// the recovery codes are saved. Every way around it is covered by
// two-step-rule.integration.test.mjs.
test.describe.configure({ retries: 0 });
test.setTimeout(400_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 10_000;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const SIZES = [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 820, height: 1180 }, { width: 390, height: 844 }];

async function problemsIn(page: Page, where: string): Promise<string[]> {
  await page.addScriptTag({ path: axeSource });
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    // Colours are read after every animation that ends has ended.
    await page.evaluate(async () => {
      for (let frame = 0; frame < 2; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
      const finite = document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity);
      await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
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

// Each screen at the four sizes: nothing scrolls sideways, and axe is clean.
async function check(page: Page, where: string): Promise<string[]> {
  const problems: string[] = [];
  const before = page.viewportSize()!;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    if (!await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)) problems.push(`${where}: scrolls sideways at ${size.width}`);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await page.waitForTimeout(400);
      await page.screenshot({ path: test.info().outputPath(`shot-${where.replace(/[^a-z]+/g, "-")}-${size.width}x${size.height}-${colorScheme}.png`) });
    }
    if (size.width === 1440 || size.width === 390) problems.push(...await problemsIn(page, `${where} at ${size.width}`));
  }
  await page.setViewportSize(before);
  return problems;
}

// What an authenticator app shows for a key typed by hand (RFC 6238).
function codeFor(key: string): string {
  const bits = [...key.replace(/\s/g, "")].map((letter) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter).toString(2).padStart(5, "0")).join("");
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac("sha1", secret).update(counter).digest();
  const offset = hash[19]! & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

test("the owner requires two-step: open pages ask for it live, and open again after the set-up", async ({ browser }) => {
  const olu = await signUp(browser, "Olu");
  const amy = await signUp(browser, "Amy");
  const sam = await signUp(browser, "Sam");
  const gus = await signUp(browser, "Gus");
  const workspace = await sharedWorkspace(olu, amy, sam);
  const prisma = await db();
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: amy.id } }, data: { role: "ADMIN" } });
  await prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId: gus.id, role: "GUEST" } });
  await prisma.user.update({ where: { id: amy.id }, data: { totpSecret: "e2e", totpEnabledAt: new Date() } });
  const settings = `/workspace/${workspace.id}/settings/two-step`;
  const requires = `${workspace.name} requires two-step sign-in`;
  const problems: string[] = [];

  // Without two-step of their own, the owner can't turn it on.
  await olu.page.goto(settings);
  await expect(olu.page.getByRole("button", { name: "Require two-step…" })).toBeDisabled({ timeout: 20_000 });
  await expect(olu.page.getByRole("link", { name: "Set up your two-step" })).toBeVisible();
  problems.push(...await check(olu.page, "rule, owner without two-step"));
  await prisma.user.update({ where: { id: olu.id }, data: { totpSecret: "e2e", totpEnabledAt: new Date() } });

  // An admin has no such page, and sees no label while the rule is off.
  await amy.page.goto(settings);
  await expect(amy.page.getByText("You don't have access to this page.")).toBeVisible({ timeout: 20_000 });
  await amy.page.goto(`/workspace/${workspace.id}/members`);
  const people = amy.page.getByRole("list", { name: "Members", exact: true });
  const samRow = people.getByRole("listitem").filter({ hasText: `@${sam.username}` });
  await expect(samRow).toBeVisible({ timeout: 20_000 });
  await expect(amy.page.getByText("No two-step", { exact: true })).toHaveCount(0);
  await waitUntilLive(amy.page);

  await sam.page.goto(`/workspace/${workspace.id}/decisions`);
  const decisions = sam.page.getByRole("heading", { name: "Pick a decision", exact: true });
  await expect(decisions).toBeVisible({ timeout: 20_000 });
  await waitUntilLive(sam.page);

  // Sam and Gus have none.
  await olu.page.reload();
  await olu.page.getByRole("button", { name: "Require two-step…" }).click({ timeout: 20_000 });
  const dialog = olu.page.getByRole("dialog", { name: `Require two-step sign-in in ${workspace.name}?` });
  await expect(dialog.getByText("2 people don’t", { exact: true })).toBeVisible();
  problems.push(...await check(olu.page, "dialog"));
  await dialog.getByRole("button", { name: "Require two-step", exact: true }).click();
  await expect(olu.page.getByText("Required", { exact: true })).toBeVisible();
  problems.push(...await check(olu.page, "rule, on"));

  // Live: Sam's page becomes the set-up, and Amy sees who lacks it.
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("heading", { level: 1, name: requires })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(decisions).toHaveCount(0);
  });
  await expectLive(amy.page, async () => {
    await expect(samRow.getByText("No two-step", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(amy.page.getByText("No two-step", { exact: true })).toHaveCount(1);
  problems.push(...await check(amy.page, "members"));
  const guests = await amy.context.newPage();
  await guests.goto(`/workspace/${workspace.id}/settings/guests`);
  await expect(guests.getByRole("rowheader").filter({ hasText: "Gus" }).getByText("No two-step", { exact: true })).toBeVisible({ timeout: 20_000 });
  problems.push(...await check(guests, "guests"));
  await guests.close();
  problems.push(...await check(sam.page, "gate"));

  // A guest meets the same page; signed in, with the rest of Commons open.
  await gus.page.goto(`/workspace/${workspace.id}/shared`);
  await expect(gus.page.getByRole("heading", { level: 1, name: requires })).toBeVisible({ timeout: 20_000 });
  await gus.page.getByRole("link", { name: "Go to Home" }).click();
  await expect(gus.page).toHaveURL(/\/workspace$/, { timeout: 15_000 });

  // The set-up by keyboard, and straight back to the page Sam had open.
  await sam.page.getByRole("button", { name: "Set up two-step" }).press("Enter");
  await expect(sam.page.getByRole("heading", { level: 1, name: "Set up two-step sign-in" })).toBeFocused();
  const key = await sam.page.getByLabel("Setup key").innerText({ timeout: 15_000 });
  problems.push(...await check(sam.page, "set-up"));
  await sam.page.getByLabel("Enter the 6-digit code it shows").fill(codeFor(key));
  await sam.page.getByLabel("Enter the 6-digit code it shows").press("Enter");
  const codes = sam.page.getByRole("list", { name: "Recovery codes" }).getByRole("listitem");
  await expect(codes).toHaveCount(10, { timeout: 15_000 });
  const recovery = await codes.first().innerText();
  // Live updates have opened the workspace by now; the codes stay until saved.
  await expect(amy.page.getByText("No two-step", { exact: true })).toHaveCount(0, { timeout: LIVE_WITHIN });
  await expect(codes).toHaveCount(10);
  problems.push(...await check(sam.page, "recovery codes"));
  await sam.page.getByLabel("I’ve saved my recovery codes").check();
  await expectLive(sam.page, async () => {
    await sam.page.getByRole("button", { name: `Open ${workspace.name}` }).click();
    await expect(decisions).toBeVisible({ timeout: 15_000 });
  });

  // Turning it off again says what it costs, and closes the open tab.
  // Opened from the page, as a person does: a tab takes its CSRF token from the
  // one that opened it, and a tab opened from nowhere has none.
  const [account] = await Promise.all([
    sam.context.waitForEvent("page"),
    sam.page.evaluate(() => { window.open("/settings/security/two-step"); }),
  ]);
  await account.getByRole("button", { name: "Turn off", exact: true }).click({ timeout: 20_000 });
  await expect(account.getByText(`You won’t be able to open ${workspace.name} until you turn it on again.`)).toBeVisible();
  problems.push(...await check(account, "turning off"));
  await account.getByLabel("Password", { exact: true }).fill(`password-${sam.username}`);
  await account.getByLabel("Code from your app or a recovery code").fill(recovery);
  await account.getByRole("button", { name: "Turn off two-step sign-in" }).click();
  await expect(account.getByText("Two-step sign-in is off.")).toBeVisible({ timeout: 15_000 });
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("heading", { level: 1, name: requires })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // The owner turns the rule off before their own, and Sam's tab opens.
  await olu.page.goto("/settings/security/two-step");
  await expect(olu.page.getByRole("link", { name: `${workspace.name} two-step rule` })).toBeVisible({ timeout: 20_000 });
  await expect(olu.page.getByRole("button", { name: "Turn off", exact: true })).toHaveCount(0);
  problems.push(...await check(olu.page, "owner's own two-step"));
  await olu.page.getByRole("link", { name: `${workspace.name} two-step rule` }).click();
  await olu.page.getByRole("button", { name: "Stop requiring two-step" }).click({ timeout: 20_000 });
  await olu.page.getByRole("dialog").getByRole("button", { name: "Stop requiring", exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(decisions).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(problems, problems.join("\n")).toEqual([]);
  throw new Error("Temporary: the report with the pictures is uploaded only when a test fails.");
});
