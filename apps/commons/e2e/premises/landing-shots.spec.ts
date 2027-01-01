// TEMPORARY: pictures and measures of the landing page. Removed before merge.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test, type Browser, type Page } from "@playwright/test";
import { signInCurator, turnOnTwoStep } from "../helpers/curator";
import { emptyRegister, expireRegister, seedRegister } from "../helpers/register";
test.describe.configure({ retries: 0 });
test.setTimeout(420_000);
const OUT = "test-results-shots";
const SIZES = [[1440, 900], [1280, 800], [820, 1180], [390, 844]] as const;
const measure = () => {
  const r = (n: number) => Math.round(n * 10) / 10;
  const q = (s: string) => document.querySelector(s);
  const reg = q("#register")!;
  const band = getComputedStyle(reg).backgroundColor === "rgba(0, 0, 0, 0)" ? reg.parentElement : reg;
  const label = reg.querySelector("fieldset label, [role=group] button");
  const picks: Record<string, Element | null | undefined> = { decision: q("#decision"), writing: q("#writing"), writingTitle: q("#writing h2"), figure: q("#writing figure"), band, title: reg.querySelector("h2"), intro: reg.querySelector("p"), filter: label, filters: label?.parentElement, box: reg.querySelector("table")?.parentElement, table: reg.querySelector("table"), record: q("#record"), recordTitle: q("#record h2"), codeTitle: reg.querySelector("h3"), codeText: reg.querySelector("h3 + p"), code: reg.querySelector("pre") };
  reg.querySelectorAll("thead th").forEach((e, i) => { picks[`head${i}`] = e; });
  reg.querySelectorAll("tbody tr").forEach((e, i) => { picks[`row${i}`] = e; });
  reg.querySelectorAll("tbody tr:nth-child(2) > *").forEach((e, i) => { picks[`cell${i}`] = e; });
  const top = band!.getBoundingClientRect().y;
  return Object.fromEntries(Object.entries(picks).map(([k, e]) => { if (!e) return [k, null]; const b = e.getBoundingClientRect(), c = getComputedStyle(e); return [k, `x${r(b.x)} y${r(b.y - top)} w${r(b.width)} h${r(b.height)} | ${c.fontSize}/${c.lineHeight} ${c.fontWeight} ${c.fontFamily.split(",")[0]} ${c.letterSpacing} | ${c.color} on ${c.backgroundColor}`]; }));
};
const out: Record<string, unknown> = {};
async function shoot(page: Page, name: string, themes = ["light", "dark"] as ("light" | "dark")[], sizes: readonly (readonly [number, number])[] = SIZES) {
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    await page.goto("/");
    await page.addStyleTag({ content: ".mk-navbar{position:relative!important;transform:none!important}" });
    await page.evaluate(async () => { await document.fonts.ready; for (let y = 0; y < document.documentElement.scrollHeight; y += 500) { scrollTo({ top: y, behavior: "instant" }); await new Promise((done) => setTimeout(done, 80)); } scrollTo({ top: 0, behavior: "instant" }); });
    await page.waitForTimeout(600);
    for (const colorScheme of themes) {
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/${name}-${w}-${colorScheme}.png`, fullPage: true });
      for (const id of ["writing", "register"]) if (await page.locator(`#${id}`).count()) await page.locator(`#${id}`).screenshot({ path: `${OUT}/${name}-${id}-${w}-${colorScheme}.png` });
    }
    if (await page.locator("#register").count()) out[`${name}-${w}`] = await page.evaluate(measure);
    out[`${name}-${w}-sideways`] = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    writeFileSync(`${OUT}/measure.json`, JSON.stringify(out, null, 1));
  }
}
async function publish(browser: Browser, published: number[]) {
  await seedRegister({ published });
  const [curator, other] = await signInCurator(browser);
  await turnOnTwoStep();
  await expireRegister(curator.page);
  await curator.context.close(); await other.context.close();
}
test.afterAll(async ({ browser }) => { await emptyRegister(browser); });
test("landing shots", async ({ browser, page }) => {
  mkdirSync(OUT, { recursive: true });
  await emptyRegister(browser);
  await shoot(page, "none");
  await publish(browser, [9, 18, 31, 47, 52, 53, 55, 60, 61, 70, 71, 73, 85]);
  await shoot(page, "some");
  await emptyRegister(browser);
  await publish(browser, [9, 47, 66, 70, 71]);
  await shoot(page, "gone", ["light"], [[1440, 900], [390, 844]]);
  for (const [w, h] of SIZES) {
    const context = await browser.newContext({ viewport: { width: w, height: h } });
    const mock = await context.newPage();
    await mock.setContent(readFileSync("e2e/_mock.html", "utf8"), { waitUntil: "networkidle" });
    await mock.evaluate(() => document.fonts.ready);
    await mock.locator("#register").screenshot({ path: `${OUT}/mock-register-${w}.png` });
    out[`mock-${w}`] = await mock.evaluate(measure);
    await context.close();
  }
  writeFileSync(`${OUT}/measure.json`, JSON.stringify(out, null, 1));
});
