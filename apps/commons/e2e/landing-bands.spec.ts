import { expect, test, type Page } from "@playwright/test";

// Forest bands (arch redesign FRD, FR-20): on every public page the navbar, the
// hero, the closing call and the footer are forest in both themes, with cream
// headings. Terms and Privacy have a hero and no closing call.

test.use({ extraHTTPHeaders: { "x-forwarded-for": `10.3.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });

const FOREST = "rgb(25, 45, 32)";
const CREAM = "rgb(238, 229, 210)";
const PAGES = ["/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy"];
const PLAIN_END = ["/terms", "/privacy"];

const bands = (page: Page) => page.locator("[data-band], [data-closing]").evaluateAll((elements) => elements.map((element) => {
  const style = getComputedStyle(element);
  const heading = element.querySelector("h1, h2");
  return {
    background: style.backgroundColor,
    top: Math.round(element.getBoundingClientRect().top + scrollY),
    heading: heading ? getComputedStyle(heading).color : null,
  };
}));

test("in both themes every hero is a forest band that runs up behind the navbar, and the closing call joins the footer", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const path of PAGES) {
      await page.goto(path);
      const where = `${path} (${colorScheme})`;
      const all = await bands(page);
      expect(all.length, where).toBe(PLAIN_END.includes(path) ? 1 : 2);
      expect(all[0]!.top, where).toBeLessThanOrEqual(0);
      for (const band of all) expect([band.background, band.heading], where).toEqual([FOREST, CREAM]);
      if (PLAIN_END.includes(path)) continue;
      const gap = await page.evaluate(() => document.querySelector("footer")!.getBoundingClientRect().top - document.querySelector("[data-closing]")!.getBoundingClientRect().bottom);
      expect(Math.abs(gap), where).toBeLessThan(1);
    }
  }
});

test("the navbar and the footer are solid forest on every page", async ({ page }) => {
  const fill = (selector: string) => page.locator(selector).evaluate((element) => getComputedStyle(element).backgroundColor);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const path of ["/", "/features", "/terms", "/privacy"]) {
      await page.goto(path);
      expect(await fill('[data-testid="navbar-bar"]'), path).toBe(FOREST);
      expect(await fill("footer"), path).toBe(FOREST);
    }
  }
});

test("Home's hero, what we found and the closing call are forest in both themes, with cream titles", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    for (const name of ["It was right at the time.", "What did you decide that is no longer true?", "Free while Commons is in early access."]) {
      const heading = page.getByRole("heading", { name });
      expect(await heading.evaluate((element) => getComputedStyle(element).color), name).toBe(CREAM);
      expect(await heading.evaluate((element) => getComputedStyle(element.closest(".bg-sidebar")!).backgroundColor), name).toBe(FOREST);
    }
  }
});
