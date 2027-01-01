import { expect, test } from "@playwright/test";

// The logo, titles and social image on every public page (arch redesign FRD,
// FR-9 to FR-13). A new public page joins this list.
const TITLES: Record<string, string> = {
  "/": "Commons: decisions that come back when it is time to look again",
  "/features": "Product | Commons",
  "/decisions": "Decisions | Commons",
  "/security": "Security | Commons",
  "/premises": "Public Premises | Commons",
  "/changelog": "Changelog | Commons",
  "/roadmap": "Roadmap | Commons",
  "/about": "About | Commons",
  "/terms": "Terms | Commons",
  "/privacy": "Privacy | Commons",
  "/login": "Sign in | Commons",
  "/register": "Create an account | Commons",
};
const pngSize = (body: Buffer) => [body.readUInt32BE(16), body.readUInt32BE(20)];

test("every public page has its own title, a description and the social image", async ({ page }) => {
  const descriptions = new Set<string>();
  for (const [path, title] of Object.entries(TITLES)) {
    await page.goto(path);
    await expect(page, path).toHaveTitle(title);
    const meta = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`);
    await expect(meta("og:title"), path).toHaveAttribute("content", title);
    const description = (await meta("description").getAttribute("content")) ?? "";
    expect(description.length, path).toBeGreaterThan(40);
    expect(`${title} ${description}`.toLowerCase(), path).not.toContain("open-source communit");
    descriptions.add(description);
    await expect(meta("og:description"), path).toHaveAttribute("content", description);
    await expect(meta("og:image"), path).toHaveAttribute("content", /^https?:\/\/.+\/opengraph-image/);
    await expect(meta("og:image:alt"), path).toHaveAttribute("content", /three reasons/);
    await expect(meta("twitter:card"), path).toHaveAttribute("content", "summary_large_image");
  }
  expect(descriptions.size).toBe(Object.keys(TITLES).length);
});

test("the social image is 1200 by 630 and the linked icons load at their sizes", async ({ page, request }) => {
  await page.goto("/");
  const image = new URL((await page.locator('meta[property="og:image"]').getAttribute("content"))!);
  const social = await request.get(`${image.pathname}${image.search}`);
  expect(social.headers()["content-type"]).toContain("image/png");
  expect(pngSize(await social.body())).toEqual([1200, 630]);

  const links = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((all) => all.map((link) => link.getAttribute("href")!));
  for (const wanted of ["/favicon.ico", "/icon.svg", "/icons/apple-touch-icon.png"]) {
    const href = links.find((link) => link.startsWith(wanted));
    expect(href, wanted).toBeTruthy();
    expect((await request.get(href!)).status(), wanted).toBe(200);
  }
  for (const [name, size] of [["icon-192", 192], ["icon-512", 512], ["icon-maskable-512", 512], ["apple-touch-icon", 180], ["badge-96", 96]] as const) {
    expect(pngSize(await (await request.get(`/icons/${name}.png`)).body()), name).toEqual([size, size]);
  }
});

test("sign-in and the offline page carry the double arch", async ({ page }) => {
  await page.goto("/login");
  const home = page.getByRole("link", { name: "Commons home", exact: true });
  await expect(home).toHaveAttribute("href", "/");
  await expect(home.locator('svg[viewBox="0 0 32 22"]')).toBeVisible();
  await page.goto("/offline");
  await expect(page.getByRole("main").locator('svg[viewBox="0 0 32 22"]')).toBeVisible();
});
