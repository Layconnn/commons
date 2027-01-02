import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { signInCurator, turnOnTwoStep } from "../helpers/curator";
import { db, sharedWorkspace, signUp } from "../helpers/live";
import { emptyRegister, expireRegister, seedRegister } from "../helpers/register";

// The public pages of the register (Public Premises FR-2 to FR-9, NFR-2,
// NFR-9): what a visitor without an account reads, and what nobody can find out.
test.setTimeout(180_000);

const PUBLISHED = [9, 31, 47, 55, 60, 70, 71, 85];
// Real files that nobody has published.
const DRAFTS = [18, 62, 69];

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

// Every width and both themes, without sideways scrolling.
const SIZES = [[360, 740], [390, 844], [820, 1180], [1280, 800], [1440, 900]] as const;
async function expectEverywhere(page: Page, address: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await noSideScroll(page), `${address} at ${width}`).toBe(true);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      if (width > 360) expect(await axe(page), `${address} at ${width} ${colorScheme}`).toEqual([]);
    }
  }
}

test.beforeEach(async ({ browser }) => { await emptyRegister(browser); });
test.afterAll(async ({ browser }) => { await emptyRegister(browser); });

async function publishSome(...args: Parameters<typeof signInCurator>) {
  await seedRegister({ published: PUBLISHED, drafts: DRAFTS });
  const [curator] = await signInCurator(...args);
  await turnOnTwoStep();
  await expireRegister(curator.page);
  return curator.page;
}

test("with nothing published the page is honest, and nothing links to it or gives a draft away", async ({ page, request }) => {
  await seedRegister({ drafts: DRAFTS });
  await expectEverywhere(page, "/premises");
  await expect(page.getByRole("heading", { name: "The first premises are being checked" })).toBeVisible();
  await expect(page.getByRole("search")).toHaveCount(0);
  await page.goto("/");
  await expect(page.locator('a[href^="/premises"]')).toHaveCount(0);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("premises");
});

// All that the server sends for an address, to compare two of them. Only two things
// may differ: the number that was asked for, where the address itself is repeated,
// and the order of the rows that Next streams after the markup. A row's id is its
// place in that order, so the ids, and the references to them, go as well.
function answerOf(html: string, address: string) {
  const number = address.split("/")[2]!;
  const streamed = /<script[^>]*>self\.__next_f\.push\((\[1,[\s\S]*?\])\)<\/script>/g;
  const asked = (text: string) => text
    .replaceAll(`/premises/${number}`, "/premises/<number>")
    .replaceAll(`"premises","${number}"`, '"premises","<number>"')
    .replaceAll(`"number","${number}"`, '"number","<number>"')
    .replaceAll(`"n":"number","t":"d","k":"${number}"`, '"n":"number","t":"d","k":"<number>"');
  const rows = [...html.matchAll(streamed)].map(([, chunk]) => (JSON.parse(chunk!) as [number, string])[1]).join("").split("\n");
  const placed = (row: string) => row.replace(/^[0-9a-f]+:/, "<id>:").replace(/"\$([L@]?)[0-9a-f]+(?=[":])/g, '"$$$1<id>');
  return { markup: asked(html.replace(streamed, "")), rows: rows.map((row) => placed(asked(row))).sort() };
}

test("a draft answers exactly as a number nobody has used, on every address", async ({ browser, page, request }) => {
  await publishSome(browser);
  const addresses = (number: string) => [`/premises/${number}`, `/premises/${number}/opengraph-image`, `/premises/${Number(number.slice(2))}`];
  // Next sends a 404 as an empty body that the browser then draws: wait for the words.
  const open = async (address: string) => { await page.goto(address); await expect(page.getByText("This page could not be found.")).toBeVisible(); };
  const bodyOf = async (address: string) => { await open(address); return page.getByRole("main").or(page.locator("body")).first().innerText(); };
  for (const [index, address] of addresses("P-0018").entries()) {
    const unused = addresses("P-9998")[index]!;
    const [draft, nobodys] = [await request.get(address, { maxRedirects: 0 }), await request.get(unused, { maxRedirects: 0 })];
    expect(draft.status(), address).toBe(404);
    expect(nobodys.status(), unused).toBe(404);
    const sent = answerOf(await draft.text(), address);
    expect(sent.rows.length, address).toBeGreaterThan(1);
    expect(sent, address).toEqual(answerOf(await nobodys.text(), unused));
  }
  expect(await bodyOf("/premises/P-0018")).toBe(await bodyOf("/premises/P-9998"));
  const titleOf = async (address: string) => { await open(address); return page.title(); };
  expect(await titleOf("/premises/P-0018")).toBe(await titleOf("/premises/P-9998"));
  // The curator's screen has its own address, never read as a number: a visitor signs in first.
  const curate = await request.get("/premises/curate", { maxRedirects: 0 });
  expect(curate.status()).toBe(307);
  expect(curate.headers().location).toContain("/login");
  // A word is no number, and no page takes a repository (FR-54).
  expect((await request.get("/premises/check")).status()).toBe(404);

  const ask = async (number: number) => { const answer = await request.get(`/api/trpc/premise.byNumber?input=${encodeURIComponent(JSON.stringify({ json: { number } }))}`); return [answer.status(), await answer.text()]; };
  expect(await ask(18)).toEqual(await ask(9998));

  // Not in the list, a search, the sitemap or the structured data.
  for (const address of ["/premises", "/premises?q=terraform", "/premises?q=P-0018", "/premises?answer=no-longer", "/sitemap.xml"]) {
    const source = await (await request.get(address)).text();
    expect(source, address).not.toMatch(/Terraform is open source|premises\/P-0018|serde_yaml/);
  }
  expect((await (await request.get("/sitemap.xml")).text()).match(/premises\/P-\d+/g)).toHaveLength(PUBLISHED.length);
});

test("anyone can find, read and cite a published fact without JavaScript", async ({ browser }) => {
  await publishSome(browser);
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name: "Public Premises" }).click();
  await expect(page.getByRole("heading", { name: `${PUBLISHED.length} facts published` })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search by name or number" }).fill("redis");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/\/premises\?q=redis$/);
  await expect(page.getByText(`1 of ${PUBLISHED.length} facts match.`)).toBeVisible();
  await page.getByRole("link", { name: "No longer true", exact: true }).click();
  await expect(page).toHaveURL(/\/premises\?q=redis&answer=no-longer$/);
  await page.getByRole("link", { name: "Redis is BSD licensed" }).click();
  await expect(page).toHaveURL(/\/premises\/P-0031$/);
  await expect(page).toHaveTitle("P-0031, no longer true: Redis is BSD licensed | Commons");
  await expect(page.getByText("No longer true since 20 March 2024.")).toBeVisible();
  await expect(page.getByText(/Last confirmed by a person on \d+ \w+ \d{4}\./)).toBeVisible();
  for (const heading of ["Why it matters", "What changed", "When it still holds", "If you relied on it", "Cite it", "How it is checked"]) await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  await expect(page.getByText("while P-0031 holds")).toBeVisible();
  await expect(page.getByRole("link", { name: "Suggest a correction" })).toHaveAttribute("href", /issues\/new\?.*P-0031/);
  await context.close();
});

test("other spellings go to one address for good, and a shared link has its own picture", async ({ browser, page, request }) => {
  await publishSome(browser);
  for (const spelling of ["31", "p-31", "P-31", "p-0031"]) {
    const answer = await request.get(`/premises/${spelling}`, { maxRedirects: 0 });
    expect([answer.status(), answer.headers().location], spelling).toEqual([308, "/premises/P-0031"]);
  }
  await page.goto("/premises/P-0031");
  const picture = new URL((await page.locator('meta[property="og:image"]').first().getAttribute("content"))!);
  const answer = await request.get(picture.pathname + picture.search);
  expect([answer.status(), answer.headers()["content-type"]]).toEqual([200, "image/png"]);
  // An answer can change, so the picture is not kept for long.
  expect(answer.headers()["cache-control"]).toContain("max-age=300");
});

test("the pages read well at every width, in light and dark", async ({ browser, page }) => {
  await publishSome(browser);
  await expectEverywhere(page, "/premises");
  await expectEverywhere(page, "/premises?q=nothing-like-this");
  await expectEverywhere(page, "/premises/P-0031");
  await expectEverywhere(page, "/premises/P-0071");

  // Seven links in the navbar: they fit where the row shows, and are in the menu below that.
  for (const width of [1100, 1280, 1359, 1360, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/premises");
    expect(await noSideScroll(page), `navbar at ${width}`).toBe(true);
    const inRow = await page.getByRole("navigation", { name: "Site", exact: true }).getByRole("link", { name: "Public Premises" }).isVisible();
    expect(inRow, `row at ${width}`).toBe(width >= 1360);
    if (!inRow) {
      await page.getByRole("button", { name: "Open menu" }).click();
      await expect(page.getByRole("navigation", { name: "Site menu" }).getByRole("link", { name: "Public Premises" })).toHaveAttribute("aria-current", "page");
    } else {
      const heights = await page.getByRole("navigation", { name: "Site", exact: true }).getByRole("link").evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().height)));
      expect(Math.max(...heights), `one line at ${width}`).toBeLessThan(50);
      await expect(page.getByRole("banner").getByRole("link", { name: "Start a workspace" })).toBeInViewport({ ratio: 1 });
    }
  }
});

test("sections enter on scroll, and are simply there with reduced motion", async ({ browser, page }) => {
  await publishSome(browser);
  await page.goto("/premises/P-0031");
  await expect(page.locator("html.mk-motion.lenis")).toHaveCount(1);
  const last = page.locator("section", { has: page.getByRole("heading", { name: "If you relied on it" }) }).last();
  await expect(last).not.toHaveClass(/is-in/);
  await last.scrollIntoViewIfNeeded();
  await expect(last).toHaveClass(/is-in/);
  await page.goto("/premises");
  const steps = page.locator("ol[data-reveal-stagger]");
  await steps.scrollIntoViewIfNeeded();
  await expect(steps).toHaveClass(/is-in/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/premises/P-0031");
  await expect(page.locator("html.mk-motion")).toHaveCount(0);
  await expect(last).toHaveCSS("opacity", "1");
});

test("an open page follows a change without a reload, for a visitor without an account (NFR-2)", async ({ browser, page }) => {
  const curator = await publishSome(browser);
  await page.clock.install();
  await page.goto("/premises");
  await expect(page.getByRole("heading", { name: `${PUBLISHED.length} facts published` })).toBeVisible();
  await page.evaluate(() => { (window as unknown as { same: boolean }).same = true; });
  // Typed, and not sent yet.
  await page.getByRole("searchbox").fill("half a wor");

  await curator.goto("/premises/curate");
  await curator.getByRole("button", { name: "Terraform is open source", exact: true }).click();
  await curator.getByRole("button", { name: "Publish P-0018" }).click();
  await expect(curator.getByRole("status").filter({ hasText: "P-0018 is published." })).toBeVisible();

  await page.clock.fastForward(61_000);
  await expect(page.getByRole("heading", { name: `${PUBLISHED.length + 1} facts published` })).toBeVisible();
  await expect(page.getByRole("link", { name: "Terraform is open source" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
  await expect(page.getByRole("searchbox")).toHaveValue("half a wor");
});

test("Cite it copies the number and the address; Use in a decision keeps the fact through sign-in (FR-6, FR-7)", async ({ browser, page, context, baseURL }) => {
  await publishSome(browser);
  const maya = await signUp(browser, "Maya");
  const workspace = await sharedWorkspace(maya);
  const prisma = await db();
  await prisma.decision.create({ data: { workspaceId: workspace.id, sourceDiscussionTitle: "Sessions", createdById: maya.id, createdByLabel: "Maya", ownerId: maya.id, question: "Where do sessions live?", status: "DECIDED", idempotencyKey: `register-${maya.id}` } });

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/premises/P-0031");
  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByText("Copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^while P-0031 holds\nhttps?:\/\/[^/]+\/premises\/P-0031$/);

  await page.getByRole("link", { name: "Use in a decision" }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Fpremises%2Fuse%3Fpremise%3DP-0031/);
  await page.getByLabel("Email").fill(`${maya.username}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill(`password-${maya.username}`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${baseURL}/premises/use?premise=P-0031`, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Add as a reason: Where do sessions live?" })).toBeVisible();
  await expectEverywhere(page, "/premises/use?premise=P-0031");

  // A draft cannot be found here either. The signed-in shell sends its loading
  // screen first, so the status is already 200: what counts is that the page is
  // the one for an unused number, and that nothing of the draft was sent. ("No
  // longer true" is in the site's own picture text, about Redis.)
  for (const code of ["P-0018", "P-9998"]) {
    const sent = await (await page.goto(`/premises/use?premise=${code}`))!.text();
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.getByRole("button", { name: /Add as a reason/ })).toHaveCount(0);
    for (const html of [sent, await page.content()]) expect(html, code).not.toMatch(/Terraform|HashiCorp|Business Source License|NO_LONGER|10 August 2023/i);
  }

  // Added, and the record leads back to the public page (FR-29).
  await page.goto("/premises/use?premise=P-0031");
  await page.getByRole("button", { name: "Add as a reason: Where do sessions live?" }).click();
  await expect(page).toHaveURL(/\/decisions\/[^/]+$/, { timeout: 20_000 });
  // A reason on the bridge opens when it is selected.
  await page.getByRole("list", { name: "What this rests on" }).getByRole("button", { name: /Redis is BSD licensed/ }).click();
  await page.getByRole("link", { name: "Read P-0031", exact: true }).click();
  await expect(page).toHaveURL(`${baseURL}/premises/P-0031`);
});
