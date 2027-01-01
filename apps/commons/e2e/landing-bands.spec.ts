import { expect, test, type Page } from "@playwright/test";

// Forest bands (issue 307): in light mode the hero of each public page, and the
// closing call to action on Decisions and Security, sits on forest with the
// dark palette inside; in dark mode the bands blend into the page. Terms and
// Privacy stay plain. On Home the hero and the closing call are forest in both
// themes, and so are the navbar and the footer everywhere (arch redesign).

test.use({ extraHTTPHeaders: { "x-forwarded-for": `10.3.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });

const FOREST = "rgb(25, 45, 32)";
const HEROES = ["/features", "/decisions", "/security", "/changelog", "/roadmap", "/about"];
const CLOSING = ["/decisions", "/security"];

const bands = (page: Page) => page.locator("[data-band]").evaluateAll((elements) => elements.map((element) => {
  const style = getComputedStyle(element);
  const heading = element.querySelector("h1, h2");
  return {
    background: style.backgroundColor,
    top: Math.round(element.getBoundingClientRect().top + scrollY),
    heading: heading ? getComputedStyle(heading).color : null,
  };
}));

test("in light mode every hero sits on a forest band that runs up behind the navbar", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  for (const path of HEROES) {
    await page.goto(path);
    const [hero, ...rest] = await bands(page);
    expect(hero.background, path).toBe(FOREST);
    expect(hero.top, path).toBeLessThanOrEqual(0);
    // Cream headings on the band, from the dark palette.
    expect(hero.heading, path).toBe("rgb(238, 229, 210)");
    expect(rest.length, path).toBe(CLOSING.includes(path) ? 1 : 0);
    if (rest.length) expect(rest[0].background, path).toBe(FOREST);
  }
});

test("the navbar and the footer are solid forest on every page, and Terms and Privacy have no band", async ({ page }) => {
  const fill = (selector: string) => page.locator(selector).evaluate((element) => getComputedStyle(element).backgroundColor);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const path of ["/", "/features", "/terms", "/privacy"]) {
      await page.goto(path);
      expect(await fill('[data-testid="navbar-bar"]'), path).toBe(FOREST);
      expect(await fill("footer"), path).toBe(FOREST);
      if (path === "/terms" || path === "/privacy") expect(await page.locator("[data-band]").count(), path).toBe(0);
    }
  }
});

test("Home's hero and closing call are forest in both themes, with cream titles", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    for (const name of ["It was right at the time.", "Free while Commons is in early access."]) {
      const heading = page.getByRole("heading", { name });
      expect(await heading.evaluate((element) => getComputedStyle(element).color), name).toBe("rgb(238, 229, 210)");
      expect(await heading.evaluate((element) => getComputedStyle(element.closest(".bg-sidebar")!).backgroundColor), name).toBe(FOREST);
    }
  }
});

test("in dark mode the bands blend into the page", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  for (const path of CLOSING) {
    await page.goto(path);
    for (const band of await bands(page)) expect(band.background, path).toBe("rgba(0, 0, 0, 0)");
  }
});
