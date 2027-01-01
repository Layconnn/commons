import { expect, test } from "@playwright/test";

import { sharedWorkspace, signUp } from "./helpers/live";
import { openMore } from "./helpers/rail";

// The side menu and the top bar (arch redesign FRD, FR-22 to FR-24): their
// sizes, the current page's row running into the page, every entry reachable
// with the keyboard on a desktop and on a small phone, and the way back from a
// decision to the list with its filters.

const ENTRIES = [
  "Home", "My tasks", "My action items", "Saved", "Scheduled", "Why is this here?",
  "Discussions", "Decisions", "Projects", "Tasks", "Cycles", "Automations", "Catch me up",
  "All pages", "Members", "Teams", "Settings",
];

test("the side menu and top bar: sizes, every entry by keyboard, More, and the way back with filters", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const workspace = await sharedWorkspace(maya);
  const { page } = maya;
  const base = `/workspace/${workspace.id}`;

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${base}/decisions?status=DECIDED`);
  const menu = page.getByRole("complementary", { name: "Application sidebar" });
  const current = menu.getByRole("link", { name: "Decisions", exact: true });
  await expect(current).toHaveAttribute("aria-current", "page");
  const [menuBox, rowBox, barBox] = [(await menu.boundingBox())!, (await current.boundingBox())!, (await page.getByRole("banner").locator("> div").last().boundingBox())!];
  expect(menuBox.width).toBe(248);
  expect(barBox.height).toBe(81);
  // The row reaches the page and has its colour, in both themes.
  expect(rowBox.x + rowBox.width).toBe(248);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect.poll(() => current.evaluate((row) => getComputedStyle(row).backgroundColor === getComputedStyle(document.querySelector("header > div:last-child")!).backgroundColor)).toBe(true);
  }

  // The menu scrolls in itself: it never makes a page longer than its content.
  await page.goto(`${base}/teams`);
  await expect(menu.getByRole("link", { name: "Teams", exact: true })).toHaveAttribute("aria-current", "page");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - Math.max(window.innerHeight, document.querySelector("main")!.getBoundingClientRect().bottom + window.scrollY))).toBeLessThanOrEqual(1);

  // Every entry, by Tab alone, from the top of the menu.
  const groups = (scope: typeof menu) => ["Primary navigation", "Workspace navigation"].map((name) => scope.getByRole("navigation", { name }));
  const reached = async (scope: typeof menu) => {
    for (const group of groups(scope)) await openMore(group);
    const names = new Set<string>();
    await scope.locator("summary").first().focus();
    for (let step = 0; step < 60; step += 1) {
      await page.keyboard.press("Tab");
      const name = await scope.evaluate((root) => (root.contains(document.activeElement) ? (document.activeElement!.textContent ?? "").trim() : null));
      if (name === null || name.endsWith(", account menu")) break;
      names.add(name);
    }
    return [...names];
  };
  expect(await reached(menu)).toEqual(expect.arrayContaining(ENTRIES));

  // More is left as it was after a reload, and closes from the keyboard.
  const more = menu.getByRole("button", { name: /^More in / });
  await page.reload();
  await expect(menu.getByRole("link", { name: "Cycles", exact: true })).toBeVisible();
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("link", { name: "Cycles", exact: true })).toBeHidden();
  await page.reload();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(menu.getByRole("link", { name: "Cycles", exact: true })).toBeHidden();

  // A small phone: the same entries in the drawer, and nothing scrolls sideways.
  await page.setViewportSize({ width: 360, height: 740 });
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await sideways()).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Open navigation" }).focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(drawer.getByRole("button", { name: "Close navigation" })).toBeFocused();
  expect(await reached(drawer)).toEqual(expect.arrayContaining(ENTRIES));
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 800 });

  // From inside Decisions, its name leads back to the list as it was filtered.
  await page.goto(`${base}/decisions/timeline?status=DECIDED`);
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Decisions" }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/decisions\\?status=DECIDED$`));

  await maya.context.close();
});
