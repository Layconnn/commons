import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { signInCurator, turnOnTwoStep } from "../helpers/curator";
import { motionSettled } from "../helpers/motion";
import { emptyRegister, expireRegister, seedRegister } from "../helpers/register";

// The landing page's premise sections (arch redesign FR-15, FR-38, FR-39, row
// B10): nothing of them before a fact is published, and real facts after.
test.setTimeout(180_000);

const PUBLISHED = [9, 31, 47, 52, 55, 60, 70, 71, 85];
// Real files that nobody has published. One comes before every fact shown.
const DRAFTS = [18, 62, 69];
const DRAFT_WORDS = /Terraform is no longer|P-0018|P-0062|P-0069|ESLint 9|serde_yaml/;

const WRITING = "#writing", REGISTER = "#register";
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
async function axe(page: Page) {
  await page.addScriptTag({ path: axeSource });
  return page.evaluate(async () => {
    const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: { id: string; help: string; nodes: { target: string[] }[] }[] }> } })
      .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => `${violation.id}: ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
}

async function publishSome(browser: Browser, published = PUBLISHED) {
  await seedRegister({ published, drafts: DRAFTS });
  const [curator, other] = await signInCurator(browser);
  await turnOnTwoStep();
  await expireRegister(curator.page);
  await curator.context.close();
  await other.context.close();
}

test.beforeEach(async ({ browser }) => { await emptyRegister(browser); });
test.afterAll(async ({ browser }) => { await emptyRegister(browser); });

test("with nothing published, Home says nothing of a register and gives no draft away", async ({ page, request }) => {
  await seedRegister({ drafts: DRAFTS });
  const sent = await (await request.get("/")).text();
  expect(sent).not.toMatch(DRAFT_WORDS);
  expect(sent).not.toContain("/premises");
  await page.goto("/");
  await expect(page.locator(`${WRITING}, ${REGISTER}`)).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(/premise/i);
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(4);
});

test("published facts are on Home, without JavaScript too, and a draft is not", async ({ browser, request }) => {
  await publishSome(browser);
  expect(await (await request.get("/")).text()).not.toMatch(DRAFT_WORDS);

  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  // The bridge shows its reasons on a day in the past, and says which.
  const shown = await page.getByRole("button", { name: /^(Heroku|Node 18|Terraform|PostgreSQL)/ }).allInnerTexts();
  expect(shown).toHaveLength(4);
  for (const reason of shown) expect(reason).toMatch(/Still true\s+on 1 (November 2022|January 2027)/);
  await expect(page.locator(WRITING)).toContainText("Node 20 no longer gets security fixes. It stopped on 30 April 2026.");
  const table = page.getByRole("table", { name: "Your reasons are not only yours" });
  // The header and the first six.
  await expect(table.getByRole("row")).toHaveCount(7);
  await expect(table.getByRole("row", { name: /Redis is BSD licensed/ })).toContainText("Not since 20 March 2024");

  // The filters are CSS, so they work here.
  const filters = page.getByRole("group", { name: "Filter the register" });
  await filters.getByText("Still true", { exact: true }).click();
  await expect(filters.getByRole("radio", { name: "Still true" })).toBeChecked();
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByRole("row", { name: /Node 24 gets security fixes/ })).toContainText(/Yes, confirmed on \d+ \w+ \d{4}/);
  await filters.getByText("No longer true", { exact: true }).click();
  await expect(table.getByRole("row")).toHaveCount(7);
  await expect(table.getByRole("row", { name: /Node 24/ })).toHaveCount(0);

  await page.getByRole("link", { name: `See all ${PUBLISHED.length} premises` }).click();
  await expect(page.getByRole("heading", { name: `${PUBLISHED.length} facts published` })).toBeVisible();
  await page.goto("/");
  await table.getByRole("link", { name: "P-0031" }).click();
  await expect(page).toHaveURL(/\/premises\/P-0031$/);
  await context.close();
});

test("with facts of one answer only there is nothing to filter", async ({ browser, page }) => {
  await publishSome(browser, [9, 31]);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "See all 2 premises" })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
});

test("Home reads well at every width, in light and dark, and by keyboard", async ({ browser, page }) => {
  await publishSome(browser);
  for (const [width, height] of [[360, 740], [390, 844], [820, 1180], [1280, 800], [1440, 900]] as const) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator(REGISTER)).toBeVisible();
    expect(await noSideScroll(page), `at ${width}`).toBe(true);
    // The table's box cuts what does not fit, so that is measured by itself.
    const cut = await page.locator(`${REGISTER} table`).evaluate((table) => [...table.querySelectorAll("td, th")].filter((cell) => cell.scrollWidth > cell.clientWidth + 1 && getComputedStyle(cell).position !== "absolute").map((cell) => cell.textContent));
    expect(cut, `cut at ${width}`).toEqual([]);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await motionSettled(page);
      expect(await axe(page), `at ${width} ${colorScheme}`).toEqual([]);
    }
  }
  await page.getByRole("radio", { name: "All" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Still true" })).toBeChecked();
  await expect(page.locator(`${REGISTER} tbody`).getByRole("row")).toHaveCount(1);
  const ring = await page.locator(`${REGISTER} label`, { hasText: "Still true" }).evaluate((label) => getComputedStyle(label).outlineWidth);
  expect(ring).toBe("3px");
});

test("the premise sections enter on scroll, one item after another, and are simply there with reduced motion", async ({ browser, page }) => {
  await publishSome(browser);
  await page.goto("/");
  await expect(page.locator("html.mk-motion")).toHaveCount(1);
  for (const [selector, items] of [[WRITING, 2], [REGISTER, 6]] as const) {
    const section = page.locator(selector);
    await expect(section, selector).toHaveCSS("opacity", "0");
    const list = section.locator("[data-reveal-stagger]").first();
    const delays = await list.evaluate((element) => [...element.children].slice(0, 6).map((item) => Math.round(parseFloat(getComputedStyle(item).transitionDelay) * 1000)));
    expect(delays, selector).toEqual(Array.from({ length: items }, (_, index) => index * 60));
    await list.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(section, selector).toHaveCSS("opacity", "1");
    await expect(list.locator(":scope > *").first(), selector).toHaveCSS("opacity", "1");
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("html.mk-motion")).toHaveCount(0);
  for (const selector of [WRITING, REGISTER]) await expect(page.locator(selector)).toHaveCSS("opacity", "1");
});
