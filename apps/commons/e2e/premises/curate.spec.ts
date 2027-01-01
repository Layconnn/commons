import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { signInCurator, turnOnTwoStep } from "../helpers/curator";
import { db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { emptyRegister } from "../helpers/register";

// The curator's screen (Public Premises FR-17 to FR-28, NFR-1, NFR-9): who gets
// in, and two open tabs, one wide and one a phone, that follow each other while
// facts are imported, published one by one, changed and undone.
test.setTimeout(180_000);

const LIVE_WITHIN = 5_000;
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SMALL = { width: 360, height: 740 };
const HELD = 900_052;

// TEMPORARY, reverted before review: pictures for the pull request.
async function picture(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.screenshot({ path: `review-pictures/${name}-${colorScheme}.png`, fullPage: true });
  }
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
async function axe(page: Page) {
  await page.addScriptTag({ path: axeSource });
  return page.evaluate(async () => {
    const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: { id: string; help: string; nodes: { target: string[] }[] }[] }> } })
      .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => `${violation.id}: ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
}
async function expectAccessible(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    expect(await axe(page), colorScheme).toEqual([]);
  }
}

async function clearPremises() {
  await (await db()).premise.deleteMany({});
}
test.beforeEach(clearPremises);
// The public pages keep what was published until a curator acts again.
test.afterAll(async ({ browser }) => { await emptyRegister(browser); });

test("everyone else gets a 404, whatever their role, and a curator needs two-step sign-in", async ({ browser, page }) => {
  // Without an account: sign in first, like every signed-in page.
  await page.goto("/premises/curate");
  await expect(page).toHaveURL(/\/login\?next=%2Fpremises%2Fcurate/);

  // The creator of a workspace, with two-step sign-in on.
  const mia = await signUp(browser, "Mia");
  await sharedWorkspace(mia);
  const prisma = await db();
  await prisma.user.update({ where: { id: mia.id }, data: { totpSecret: "sealed", totpEnabledAt: new Date() } });
  for (const address of ["/premises/curate", "/premises/curate/anything"]) {
    const response = await mia.page.goto(address);
    expect(response?.status(), address).toBe(404);
    await expect(mia.page.getByText("This page could not be found.")).toBeVisible();
    await expect(mia.page.getByText("Facts to publish")).toHaveCount(0);
    expect(await mia.page.title()).not.toMatch(/fact|real/i);
  }

  const [cleo] = await signInCurator(browser);
  await cleo.page.goto("/premises/curate");
  await expect(cleo.page.getByRole("heading", { level: 1, name: "Turn on two-step sign-in first" })).toBeVisible();
  await picture(cleo.page, "two-step-1440");
  await expect(cleo.page.getByRole("button", { name: "Import drafts" })).toHaveCount(0);
  await turnOnTwoStep();
  await cleo.page.reload();
  await expect(cleo.page.getByRole("heading", { level: 1, name: "Facts to publish" })).toBeVisible();

  // Where the owner finds the value for PREMISE_CURATORS.
  await cleo.context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await cleo.page.goto("/settings/account");
  await cleo.page.getByRole("button", { name: "Copy account ID" }).click();
  await expect(cleo.page.getByRole("main").getByText(cleo.id, { exact: true })).toBeVisible();
  await picture(cleo.page, "account-id-1440");
  expect(await cleo.page.evaluate(() => navigator.clipboard.readText())).toBe(cleo.id);
});

test("drafts are imported, read and published one by one by keyboard, and the other tab follows", async ({ browser }) => {
  const prisma = await db();
  const [wide, phone] = await signInCurator(browser);
  await turnOnTwoStep();
  await wide.page.setViewportSize(WIDE);
  await phone.page.setViewportSize(PHONE);
  for (const { page } of [wide, phone]) {
    await page.goto("/premises/curate");
    await expect(page.getByText("There are no drafts yet.")).toBeVisible();
    await waitUntilLive(page);
  }

  // Importing publishes nothing; the phone hears of it by itself.
  await wide.page.getByRole("button", { name: "Import drafts" }).click();
  await expect(wide.page.getByRole("status").filter({ hasText: "Nothing was published." })).toBeVisible();
  const ready = phone.page.getByRole("list", { name: "Ready to read" });
  await expectLive(phone.page, async () => { await expect(ready.getByRole("button", { name: /Redis is BSD licensed/ })).toBeVisible({ timeout: LIVE_WITHIN }); });
  expect(await prisma.premise.count({ where: { status: "PUBLISHED" } })).toBe(0);

  // Keyboard only: open the fact, read it, publish it.
  const redis = wide.page.getByRole("button", { name: /Redis is BSD licensed/ });
  await redis.focus();
  await wide.page.keyboard.press("Enter");
  const panel = wide.page.getByRole("region", { name: /Redis is BSD licensed/ });
  await expect(panel.getByText("Starting with Redis 7.4", { exact: false })).toBeVisible();
  await expect(panel.getByRole("link", { name: /Open the source/ })).toHaveAttribute("href", /^https:\/\/redis\.io\//);
  await expectAccessible(wide.page);
  await picture(wide.page, "drafts-1440");
  await panel.getByRole("link", { name: /Open the source/ }).focus();
  await wide.page.keyboard.press("Tab");
  await expect(panel.getByRole("button", { name: /^Send back/ })).toBeFocused();
  await wide.page.keyboard.press("Tab");
  await expect(panel.getByRole("button", { name: "Publish P-0031" })).toBeFocused();
  await wide.page.keyboard.press("Enter");
  await expect(wide.page.getByRole("status").filter({ hasText: "P-0031 is published." })).toBeVisible();
  // The keyboard is on the next fact, still closed.
  await expect(wide.page.locator(":focus")).toHaveAttribute("aria-expanded", "false");
  await expectLive(phone.page, async () => { await expect(phone.page.getByRole("list", { name: "Published facts" }).getByText("Redis is BSD licensed")).toBeVisible({ timeout: LIVE_WITHIN }); });
  expect(await prisma.premise.findMany({ where: { status: "PUBLISHED" }, select: { number: true } })).toEqual([{ number: 31 }]);

  // Still true: there is no button for it while nobody would be watching.
  const waiting = phone.page.getByRole("list", { name: "Waiting for daily checks" });
  await waiting.getByRole("button", { name: /Node 24 gets security fixes/ }).click();
  await expect(waiting.getByText("It can be published when the daily checks start.", { exact: false })).toBeVisible();
  await expect(phone.page.getByRole("button", { name: /^Publish/ })).toHaveCount(0);
  await picture(phone.page, "drafts-390");
  expect(await noSideScroll(phone.page)).toBe(true);
  await expectAccessible(phone.page);
});

test("an answer is changed by hand and undone, and the other tab follows", async ({ browser }) => {
  const prisma = await db();
  // A published premise that holds, as the daily checks will allow later.
  const content = { kind: "END_OF_SUPPORT", notice: "Node 24 no longer gets security fixes", why: "Old versions get no fixes.", holdsWhen: null, ifYouReliedOnIt: "Move to a newer version.", instead: null, sourceName: "Node.js", match: { names: ["node"], version: "24" }, repository: null, evidence: [{ type: "SCHEDULE", quote: "24", url: "https://nodejs.org/" }], history: [{ on: "2025-05-06", text: "Released.", sourceUrl: "https://nodejs.org/" }] };
  await prisma.premise.create({ data: { number: HELD, statement: "Node 24 gets security fixes", answer: "HOLDS", status: "PUBLISHED", publishedAt: new Date(), content, contentHash: "e2e", sourceUrl: "https://nodejs.org/", checkKind: "END_DATE", checkTarget: { endsOn: "2028-04-30" } } });
  const [wide, phone] = await signInCurator(browser);
  await turnOnTwoStep();
  await phone.page.setViewportSize(PHONE);
  for (const { page } of [wide, phone]) {
    await page.goto("/premises/curate");
    await expect(page.getByRole("list", { name: "Published facts" })).toBeVisible();
    await waitUntilLive(page);
  }
  const facts = wide.page.getByRole("list", { name: "Published facts" });

  await phone.page.getByRole("button", { name: /^Change the answer/ }).click();
  const dialog = phone.page.getByRole("dialog", { name: /^Change the answer/ });
  await expect(dialog.getByText("No decision rests on this yet.", { exact: false })).toBeVisible();
  await picture(phone.page, "change-390");
  await expectAccessible(phone.page);
  await dialog.getByLabel("What changed, in one sentence").fill("Support ended early.");
  await dialog.getByRole("button", { name: "Change and publish" }).click();
  await expect(dialog).toHaveCount(0);
  await expectLive(wide.page, async () => {
    await expect(facts.getByText("No longer true")).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(facts.getByText(/You can undo until/)).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await picture(wide.page, "published-1440");
  await picture(phone.page, "published-390");
  expect(await noSideScroll(phone.page)).toBe(true);

  await wide.page.getByRole("button", { name: /^Undo/ }).click();
  await expect(facts.getByText("Still true")).toBeVisible();
  await expectLive(phone.page, async () => { await expect(phone.page.getByRole("list", { name: "Published facts" }).getByText("Still true")).toBeVisible({ timeout: LIVE_WITHIN }); });
  expect((await prisma.premise.findUniqueOrThrow({ where: { number: HELD } })).answer).toBe("HOLDS");

  // A finding, as a daily check will leave it: both answers stay in reach on a small phone (FR-19).
  const premise = await prisma.premise.findUniqueOrThrow({ where: { number: HELD } });
  const finding = await prisma.premiseFinding.create({ data: { premiseId: premise.id, before: { endsOn: "2028-04-30" }, observed: { endsOn: "2026-12-01" } } });
  await phone.page.setViewportSize(SMALL);
  await phone.page.goto(`/premises/curate/${finding.id}`);
  await expect(phone.page.getByRole("heading", { level: 1, name: "Is this real?" })).toBeVisible();
  for (const name of ["Not a real change", "Confirm"]) await expect(phone.page.getByRole("button", { name, exact: true })).toBeInViewport();
  expect(await phone.page.evaluate(() => document.documentElement.scrollHeight <= innerHeight * 3), "two screens of scrolling at most").toBe(true);
  expect(await noSideScroll(phone.page)).toBe(true);
  await expectAccessible(phone.page);

  // Settled on one device: the other, still open, shows what was recorded.
  await wide.page.goto(`/premises/curate/${finding.id}`);
  await expect(wide.page.getByRole("button", { name: "Confirm", exact: true })).toBeVisible();
  await picture(wide.page, "finding-1440");
  await phone.page.setViewportSize(PHONE);
  await picture(phone.page, "finding-390");
  const home = await wide.context.newPage();
  await home.goto("/workspace");
  await expect(home.getByRole("list", { name: "Public facts to confirm" })).toBeVisible();
  await picture(home, "home-1440");
  await home.close();
  await waitUntilLive(wide.page);
  await phone.page.getByRole("button", { name: "Not a real change" }).click();
  await phone.page.getByRole("button", { name: "It changed, but the statement is still true" }).click();
  await expectLive(wide.page, async () => { await expect(wide.page.getByText(/^This was settled/)).toBeVisible({ timeout: LIVE_WITHIN }); });
  await expect(wide.page.getByRole("button", { name: "Confirm", exact: true })).toHaveCount(0);
});
