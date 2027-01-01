import { expect, test, type Page } from "@playwright/test";

import { signUp } from "./helpers/live";

// Landing motion FRD: eased scrolling (FR-9), a pointer on every clickable
// control (FR-10), the hiding navbar (FR-11 to FR-13), sections that
// enter as they scroll in (FR-1 to FR-3, FR-15), screenshots that drift with
// scroll (FR-4), and the calm version under reduced motion (FR-14). The arch
// redesign (FRD, FR-4 and FR-38) keeps all of this and removes what answered
// the pointer or moved by itself: tilt, glow and the drifting lights.

test.use({ extraHTTPHeaders: { "x-forwarded-for": `10.2.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });

const LANDING = ["/", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy", "/premises"];

// Visible clickable controls whose cursor is wrong. Elements that set their
// own cursor with a utility (cursor-text, cursor-grab, …) are left alone.
function wrongCursors(page: Page) {
  return page.evaluate(() => {
    const selector = 'button, [role="button"], summary, select, label[for], a[href]';
    return [...document.querySelectorAll<HTMLElement>(selector)].flatMap((element) => {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(element).visibility === "hidden") return [];
      if ([...element.classList].some((name) => name.startsWith("cursor-"))) return [];
      const disabled = (element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true";
      const cursor = getComputedStyle(element).cursor;
      const expected = disabled ? "not-allowed" : "pointer";
      return cursor === expected ? [] : [`${element.tagName.toLowerCase()} "${(element.textContent ?? element.getAttribute("aria-label") ?? "").trim().slice(0, 40)}": ${cursor}`];
    });
  });
}

test("every clickable control on the landing pages shows a pointer", async ({ page }) => {
  for (const path of LANDING) {
    await page.goto(path);
    expect(await wrongCursors(page), path).toEqual([]);
  }
});

test("every clickable control in the app shows a pointer", async ({ browser }) => {
  test.setTimeout(90_000);
  const maya = await signUp(browser, "Maya");
  for (const path of ["/workspace", "/settings", "/inbox"]) {
    await maya.page.goto(path);
    await expect(maya.page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await wrongCursors(maya.page), path).toEqual([]);
  }
  await maya.context.close();
});

test("the wheel scrolls the page with an ease, and the keyboard is not held back by it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html.lenis")).toHaveCount(1);
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, 600);
  // Part-way after one frame or two, there after the ease settles.
  const early = await page.evaluate(() => new Promise<number>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(scrollY)))));
  await expect.poll(() => page.evaluate(() => scrollY), { timeout: 2_000 }).toBeGreaterThan(560);
  expect(early).toBeLessThan(560);

  // Pressed straight after the wheel, End still reaches the bottom: the ease
  // must not pull the page back. (Chrome animates keyboard scrolling itself.)
  await page.keyboard.press("End");
  await expect.poll(() => page.evaluate(() => scrollY - (document.documentElement.scrollHeight - innerHeight)), { timeout: 2_000 }).toBeGreaterThan(-2);
});

test("with reduced motion, scrolling is the browser's own", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForTimeout(300);
  await expect(page.locator("html.lenis")).toHaveCount(0);
});

const navbar = (page: Page) => page.locator("header.mk-navbar");
// Solid: the page does not show through it, and nothing is blurred behind it.
const isSolid = (page: Page) => page.getByTestId("navbar-bar").evaluate((bar) => {
  const style = getComputedStyle(bar);
  return style.backdropFilter === "none" && /^rgb\(/.test(style.backgroundColor);
});

test("the navbar slides away while scrolling down and returns, solid, when scrolling up", async ({ page }) => {
  await page.goto("/features");
  await expect(navbar(page)).toHaveAttribute("data-hidden", "false");
  expect(await isSolid(page)).toBe(true);

  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, 900);
  await expect(navbar(page)).toHaveAttribute("data-hidden", "true");
  await expect.poll(() => navbar(page).evaluate((header) => header.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);

  // Let the ease arrive first: turned back half-way down, 200 px up is still
  // further down the page, and the navbar is right to stay away.
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(890);
  await page.mouse.wheel(0, -200);
  await expect(navbar(page)).toHaveAttribute("data-hidden", "false");
  await expect.poll(() => navbar(page).evaluate((header) => header.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
  expect(await isSolid(page)).toBe(true);
});

test("the navbar comes back for the keyboard and stays while its menu is open", async ({ page }) => {
  await page.goto("/features");
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, 900);
  await expect(navbar(page)).toHaveAttribute("data-hidden", "true");
  await page.getByRole("link", { name: "Commons home" }).first().focus();
  await expect(navbar(page)).toHaveAttribute("data-hidden", "false");

  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.mouse.move(200, 600);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(400);
  await expect(navbar(page)).toHaveAttribute("data-hidden", "false");
});

test("with reduced motion, the navbar still hides but does not slide", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/features");
  expect(await navbar(page).evaluate((header) => parseFloat(getComputedStyle(header).transitionDuration))).toBeLessThan(0.01);
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, 900);
  await expect(navbar(page)).toHaveAttribute("data-hidden", "true");
});

// Opacity of every tagged element whose box is on screen.
const onScreenOpacity = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-reveal], [data-reveal-stagger] > *")]
  .filter((element) => { const box = element.getBoundingClientRect(); return box.top < innerHeight && box.bottom > 0 && box.height > 0; })
  .map((element) => Number(getComputedStyle(element).opacity)));

test("nothing in the first screen waits to appear, at any width", async ({ page }) => {
  test.setTimeout(120_000);
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of LANDING) {
      await page.goto(path);
      await page.waitForTimeout(1_200);
      const hidden = (await onScreenOpacity(page)).filter((opacity) => opacity < 1);
      expect(hidden, `${path} at ${width}px`).toEqual([]);
    }
  }
});

test("a section below the first screen enters once as it scrolls in, its cards one after another", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html.mk-motion")).toHaveCount(1);
  // Pin one section: a ":not(.is-in)" locator would move on once it enters.
  await page.locator("[data-reveal]:not(.is-in)").first().evaluate((element) => element.setAttribute("data-testid", "entering"));
  const below = page.getByTestId("entering");
  await expect(below).toHaveCSS("opacity", "0");
  await below.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect(below).toHaveClass(/is-in/);
  await expect(below).toHaveCSS("opacity", "1");

  const delays = await page.locator("[data-reveal-stagger]").first().evaluate((list) => [...list.children].map((item) => parseFloat(getComputedStyle(item).transitionDelay) * 1000));
  for (let index = 1; index < delays.length; index += 1) expect(delays[index]! - delays[index - 1]!).toBeLessThanOrEqual(70);
  expect(Math.max(...delays)).toBeLessThanOrEqual(350);

  // Scrolled away and back, it stays in.
  await page.evaluate(() => scrollTo(0, 0));
  await below.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect(below).toHaveCSS("opacity", "1");
});

test("every section of Home enters as it is reached, and its lists follow one by one", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html.mk-motion")).toHaveCount(1);
  const sections = [["#decision", "ol", 4], ["#record", "dl", 5], ['section[aria-labelledby="found-title"]', "dl", 3], ['section[aria-labelledby="start-title"]', null, 0]] as const;
  // All of them wait at first. The last is short enough to be reached with the one before it.
  for (const [selector] of sections) {
    await expect(page.locator(selector), selector).not.toHaveClass(/is-in/);
    await expect(page.locator(selector), selector).toHaveCSS("opacity", "0");
  }
  for (const [selector, list, items] of sections) {
    const section = page.locator(selector);
    expect(await section.evaluate((element) => getComputedStyle(element).transitionDuration), selector).toBe("0.56s, 0.56s");
    if (list) {
      const stagger = section.locator(`${list}[data-reveal-stagger]`);
      const look = await stagger.evaluate((element) => [...element.children].map((item) => { const style = getComputedStyle(item); return [style.opacity, style.transitionDuration, Math.round(parseFloat(style.transitionDelay) * 1000)]; }));
      expect(look, selector).toEqual(Array.from({ length: items }, (_, index) => ["0", "0.48s, 0.48s", index * 60]));
      await stagger.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(stagger, selector).toHaveClass(/is-in/);
      await expect(stagger.locator(":scope > *").last(), selector).toHaveCSS("opacity", "1");
    } else await section.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(section, selector).toHaveClass(/is-in/);
    await expect(section, selector).toHaveCSS("opacity", "1");
  }
  // The bridge is in the first screen and never waits for the scroll.
  await expect(page.locator("[data-hero-bridge] [data-reveal-stagger]")).toHaveCount(0);
});

test("on a phone, every section of every public page can be reached: none waits for ever", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of LANDING) {
    await page.goto(path);
    await expect(page.locator("html.mk-motion")).toHaveCount(1);
    await page.evaluate(async () => {
      const pause = () => new Promise((resolve) => setTimeout(resolve, 60));
      for (let y = 0; y < document.documentElement.scrollHeight; y += 400) { scrollTo({ top: y, behavior: "instant" }); await pause(); }
    });
    const waiting = () => page.evaluate(() => [...document.querySelectorAll("[data-reveal]:not(.is-in), [data-reveal-stagger]:not(.is-in)")].map((element) => element.id || element.getAttribute("aria-label") || element.tagName));
    await expect.poll(waiting, { message: path }).toEqual([]);
  }
});

test("with reduced motion or without JavaScript, every section is simply there", async ({ page, browser }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("html.mk-motion")).toHaveCount(0);

  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  for (const path of LANDING) {
    await plain.goto(path);
    const faded = await plain.evaluate(() => [...document.querySelectorAll("main section, main > *")].filter((element) => getComputedStyle(element).opacity !== "1").length);
    expect(faded, path).toBe(0);
  }
  await context.close();
});

test("screenshots drift with scroll, and nothing tilts, lifts or glows under the pointer", async ({ page }) => {
  await page.goto("/features");
  const frame = page.locator(".mk-parallax > *").first();
  await frame.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(700);

  // Drift: the outer layer moves with scroll, never more than 24 px.
  const drift = () => frame.evaluate((element) => new DOMMatrix(getComputedStyle(element.parentElement!).transform).m42);
  const first = await drift();
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(800);
  const second = await drift();
  expect(Math.abs(first)).toBeLessThanOrEqual(24);
  expect(Math.abs(second)).toBeLessThanOrEqual(24);
  expect(second).not.toBe(first);

  // The pointer over a screenshot or a card changes nothing about its shape.
  const look = (element: Element) => {
    const style = getComputedStyle(element);
    return { transform: style.transform, glow: getComputedStyle(element, "::before").content };
  };
  const box = (await frame.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.95, box.y + box.height * 0.5);
  await page.waitForTimeout(400);
  expect(await frame.evaluate(look)).toEqual({ transform: "none", glow: "none" });

  const card = page.locator("[data-reveal-stagger] > div").first();
  await card.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(1_000);
  const cardBox = (await card.boundingBox())!;
  await page.mouse.move(cardBox.x + 30, cardBox.y + 30);
  await page.waitForTimeout(400);
  expect(await card.evaluate(look)).toEqual({ transform: "none", glow: "none" });
});

test("nothing on the landing pages repeats for ever", async ({ page }) => {
  for (const path of LANDING) {
    await page.goto(path);
    await page.waitForTimeout(300);
    const repeating = await page.evaluate(() => document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations === Infinity).map((animation) => String((animation.effect as KeyframeEffect).target?.className ?? "")));
    expect(repeating, path).toEqual([]);
  }
});
