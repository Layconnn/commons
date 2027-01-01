import { expect, test, type Page } from "@playwright/test";

// Forest bands (issue 307): in light mode each landing hero, and the closing
// call to action on Home, Decisions and Security, sits on the deep green of
// the earlier landing page with the dark palette inside; in dark mode the
// bands blend into the page. Terms and Privacy stay plain.

test.use({ extraHTTPHeaders: { "x-forwarded-for": `10.3.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });

const FOREST = "rgb(25, 45, 32)";
const HEROES = ["/", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about"];
const CLOSING = ["/", "/decisions", "/security"];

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

test("in light mode the navbar reads on a band and on cream, and Terms and Privacy stay plain", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  // Solid, so what is under it cannot make it harder to read.
  const bar = await page.getByTestId("navbar-bar").evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(bar).toBe("rgb(255, 255, 255)");
  for (const path of ["/terms", "/privacy"]) {
    await page.goto(path);
    expect(await page.locator("[data-band]").count(), path).toBe(0);
  }
});

test("the Home screenshot straddles the bottom edge of the hero band in light mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const { bandBottom, shotTop, shotBottom } = await page.evaluate(() => {
    const band = document.querySelector("[data-band]")!.getBoundingClientRect();
    const shot = document.querySelector('section[aria-label="Commons Home"]')!.getBoundingClientRect();
    return { bandBottom: band.bottom, shotTop: shot.top, shotBottom: shot.bottom };
  });
  expect(shotTop).toBeLessThan(bandBottom);
  expect(shotBottom).toBeGreaterThan(bandBottom);
});

test("in dark mode the bands blend into the page", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  for (const path of CLOSING) {
    await page.goto(path);
    for (const band of await bands(page)) expect(band.background, path).toBe("rgba(0, 0, 0, 0)");
  }
});
