import { expect, test, type Page } from "@playwright/test";

// The landing page's bridge (arch redesign FRD, FR-16, FR-21, FR-36, FR-40, FR-41).

const pier = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });
const whole = (page: Page) => expect(pier(page, "Redis")).toHaveAttribute("aria-pressed", "false");
const fallen = (page: Page, timeout = 6_000) => expect(pier(page, "Redis")).toHaveAttribute("aria-pressed", "true", { timeout });

test("the bridge starts whole, then Redis gives way and its arches turn", async ({ page }) => {
  await page.goto("/");
  await whole(page);
  await fallen(page);
  await expect(pier(page, "Redis")).toContainText("No longer true since 20 March 2024");
  await expect(page.getByRole("status").filter({ hasText: "Redis announced it was leaving the BSD license" })).toBeVisible();
  // It falls: the pier ends up lower and leaning.
  await expect.poll(() => pier(page, "Redis").evaluate((button) => { const m = new DOMMatrix(getComputedStyle(button).transform); return m.f > 15 && Math.abs(m.b) > 0.01; })).toBe(true);
});

test("touched first, it waits for the visitor; PostgreSQL never drops", async ({ page }) => {
  await page.goto("/");
  await pier(page, "Terraform").click();
  await expect(pier(page, "Terraform")).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(2_500);
  await whole(page);
  // By keyboard too: Enter drops it, Space brings it back.
  await pier(page, "Redis").focus();
  await page.keyboard.press("Enter");
  await fallen(page);
  await page.keyboard.press("Space");
  await whole(page);
  await pier(page, "PostgreSQL").click();
  await expect(pier(page, "PostgreSQL")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("status").filter({ hasText: "so nothing moves" })).toBeVisible();
});

test("the wheel over the bridge scrolls the page, and selecting a pier does not", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html.lenis")).toHaveCount(1);
  await pier(page, "Terraform").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => scrollY);
  await pier(page, "Terraform").click();
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => scrollY)).toBe(before);
  const box = (await pier(page, "Terraform").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 30);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 480);
});

test("on a phone two piers fit, a tap drops one, and nothing scrolls sideways", async ({ browser }) => {
  for (const width of [390, 360]) {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width, height: 844 } });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("button", { name: /(Still|No longer) true/ })).toHaveCount(2);
    await pier(page, "Node 18").tap();
    await expect(pier(page, "Node 18")).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await context.close();
  }
});

test("with reduced motion or without JavaScript, it is already down", async ({ page, browser }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await fallen(page, 1_000);

  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  await plain.goto("/");
  await expect(pier(plain, "Redis")).toHaveCount(1);
  await expect(pier(plain, "Redis")).toBeVisible();
  await expect(pier(plain, "Redis")).toContainText("No longer true since 20 March 2024");
  await context.close();
});
