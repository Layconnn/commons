import { randomUUID } from "node:crypto";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signInAgain, signUp, waitUntilLive } from "../helpers/live";

// Domains and single sign-on, row 9 (H7 TDD, test plan; FRD F9, FR-56 to
// FR-63, FR-76, NFR-6) against the stand-in issuer that playwright.config.ts
// starts. Olu adds a domain, connects the provider, tests it and turns SSO
// on, with the page open on a second device; a new person signs in with SSO;
// requiring it signs Mia out live and refuses her password; then her first
// SSO sign-in asks once for that password.
test.setTimeout(240_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const issuer = `http://localhost:${Number(process.env.OAUTH_STANDIN_PORT ?? 3199)}`;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const address = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

async function providerSays(identity: { sub: string; email: string; name: string; email_verified?: boolean }) {
  const response = await fetch(`${issuer}/next`, { method: "POST", body: JSON.stringify({ provider: "sso", identity: { email_verified: true, ...identity } }) });
  expect(response.ok).toBe(true);
}

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address() } });
  return context.newPage();
}

async function continueWithSso(page: Page, email: string) {
  await page.goto("/login");
  const field = page.getByRole("textbox", { name: "Work address", exact: true });
  // The form can hydrate after the first click.
  await expect(async () => {
    await page.getByRole("button", { name: "Continue with SSO", exact: true }).click({ timeout: 1_000 });
    await expect(field).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await field.fill(email);
  await page.getByRole("button", { name: "Go to your provider", exact: true }).click();
}

async function axe(page: Page) {
  // Headings fade in; a scan halfway through would read their colour as too faint.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addScriptTag({ path: axeSource });
  return page.evaluate(async () => {
    // Text still fading in has too little contrast.
    await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => undefined)));
    type Result = { violations: Array<{ id: string; help: string; nodes: Array<{ target: string[] }> }> };
    const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<Result> } })
      .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => `${violation.id}: ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
}

test("single sign-on: configure, test, turn on, sign in as a new person, and require it", async ({ browser }) => {
  const olu = await signUp(browser, "Olu");
  const mia = await signUp(browser, "Mia");
  const workspace = await sharedWorkspace(olu, mia);
  const prisma = await db();
  const unique = randomUUID().replaceAll("-", "").slice(0, 10);
  const domain = `sso-${unique}.test`;
  const miaEmail = `mia@${domain}`;
  const settings = `/workspace/${workspace.id}/settings/sso`;
  const second = await signInAgain(browser, olu);
  await prisma.user.update({ where: { id: mia.id }, data: { email: miaEmail } });

  // Olu adds the domain; his second device shows it without a reload.
  for (const page of [olu.page, second.page]) {
    await page.goto(settings);
    await expect(page.getByRole("heading", { level: 1, name: "Domains and SSO" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel("Add a domain", { exact: true })).toBeVisible({ timeout: 20_000 });
  }
  await waitUntilLive(second.page);
  await olu.page.getByLabel("Add a domain", { exact: true }).fill(domain);
  await olu.page.getByRole("button", { name: "Add domain", exact: true }).click();
  const row = (page: Page) => page.getByRole("list", { name: "Domains", exact: true }).getByRole("listitem").filter({ hasText: domain });
  await expect(row(olu.page).getByText("Waiting for DNS")).toBeVisible();
  await expect(row(olu.page).getByLabel("Record name", { exact: true })).toHaveValue(`_commons-verify.${domain}`);
  await expectLive(second.page, async () => { await expect(row(second.page).getByText("Waiting for DNS")).toBeVisible({ timeout: LIVE_WITHIN }); });

  // DNS belongs to the real world: the record is found here in the database
  // (sso.integration.test.mjs verifies through an injected resolver).
  await prisma.workspaceDomain.updateMany({ where: { workspaceId: workspace.id, domain }, data: { verifiedAt: new Date() } });

  // The connection: saved after its discovery document loads. What the
  // second device shows follows.
  await olu.page.getByLabel("Issuer URL", { exact: true }).fill(`${issuer}/sso`);
  await olu.page.getByLabel("Client id", { exact: true }).fill("commons-e2e");
  await olu.page.getByLabel("Client secret", { exact: true }).fill("sso-stand-in-not-secret");
  await olu.page.getByRole("button", { name: "Save connection", exact: true }).click();
  await expect(olu.page.getByRole("button", { name: "Replace secret", exact: true })).toBeVisible({ timeout: 15_000 });
  await expectLive(second.page, async () => {
    await expect(row(second.page).getByText("Verified", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(second.page.getByLabel("Issuer URL", { exact: true })).toHaveValue(`${issuer}/sso`, { timeout: LIVE_WITHIN });
  });

  // A test with an unconfirmed email fails with the reason, then passes.
  const turnOn = olu.page.getByRole("button", { name: "Turn on SSO", exact: true });
  await expect(turnOn).toBeDisabled();
  await providerSays({ sub: `olu-${unique}`, email: `olu@${domain}`, name: "Olu", email_verified: false });
  await olu.page.getByRole("button", { name: "Test sign-in", exact: true }).click();
  await expect(olu.page.getByText("Your identity provider didn't confirm your email.")).toBeVisible({ timeout: 20_000 });
  await providerSays({ sub: `olu-${unique}`, email: `olu@${domain}`, name: "Olu" });
  await olu.page.getByRole("button", { name: "Test sign-in", exact: true }).click();
  await expect(olu.page.getByText(`Test passed: signed in as olu@${domain}`)).toBeVisible({ timeout: 20_000 });
  await turnOn.click();
  await expect(olu.page.getByRole("button", { name: "Turn off SSO", exact: true })).toBeVisible();
  await expectLive(second.page, async () => { await expect(second.page.getByRole("button", { name: "Turn off SSO", exact: true })).toBeVisible({ timeout: LIVE_WITHIN }); });

  // Someone whose address has no SSO, then a new person who does.
  const ada = await freshPage(browser);
  await continueWithSso(ada, "someone@nowhere.test");
  await expect(ada.getByText("Single sign-on isn't set up for this address.")).toBeVisible();
  await providerSays({ sub: `ada-${unique}`, email: `ada@${domain}`, name: "Ada Lovelace" });
  await continueWithSso(ada, `ada@${domain}`);
  await expect(ada).toHaveURL(/\/workspace/, { timeout: 20_000 });
  const account = await prisma.user.findUniqueOrThrow({ where: { email: `ada@${domain}` }, include: { memberships: true } });
  expect([account.managedByWorkspaceId, account.passwordHash, account.memberships.map((membership) => membership.role)]).toEqual([workspace.id, null, ["MEMBER"]]);

  // Requiring it names who it affects (Mia and Ada), signs Mia out of her
  // open tab, and keeps Ada and Olu in.
  await mia.page.goto(`/workspace/${workspace.id}/discussions`);
  await expect(mia.page.getByRole("heading", { level: 1, name: "Discussions" })).toBeVisible({ timeout: 20_000 });
  await waitUntilLive(mia.page);
  await olu.page.reload();
  await olu.page.getByRole("button", { name: "Require SSO…", exact: true }).click({ timeout: 20_000 });
  const dialog = olu.page.getByRole("dialog", { name: `Require SSO for ${domain}?` });
  await expect(dialog.getByText("2 members")).toBeVisible();
  await dialog.getByRole("button", { name: "Require SSO", exact: true }).click();
  await expect(olu.page.getByRole("button", { name: "Stop requiring SSO", exact: true })).toBeVisible({ timeout: 15_000 });
  await expectLive(second.page, async () => { await expect(second.page.getByRole("button", { name: "Stop requiring SSO", exact: true })).toBeVisible({ timeout: LIVE_WITHIN }); });
  await expect(mia.page).toHaveURL(/\/login/, { timeout: 15_000 });

  // Mia's password is refused with the way forward.
  const back = await freshPage(browser);
  await back.goto("/login");
  await expect(async () => {
    await back.getByLabel("Email").fill(miaEmail);
    await back.getByLabel("Password", { exact: true }).fill(`password-${mia.username}`);
    await expect(back.getByLabel("Email")).toHaveValue(miaEmail, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await back.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(back.getByText(`${workspace.name} requires single sign-on for ${domain} addresses. Continue with SSO.`)).toBeVisible();

  // With SSO she proves the account once, then she is in.
  await providerSays({ sub: `mia-${unique}`, email: miaEmail, name: "Mia" });
  await continueWithSso(back, miaEmail);
  await expect(back).toHaveURL(/\/login\/connect$/, { timeout: 20_000 });
  await expect(back.getByText(/You already have a Commons account with/)).toContainText(miaEmail);
  expect(await axe(back)).toEqual([]);
  await back.getByLabel("Password", { exact: true }).fill(`password-${mia.username}`);
  await back.getByRole("button", { name: "Sign in and connect single sign-on", exact: true }).click();
  await expect(back).toHaveURL(/\/workspace/, { timeout: 20_000 });
  const session = await prisma.userSession.findFirstOrThrow({ where: { userId: mia.id }, orderBy: { createdAt: "desc" } });
  expect([session.signInMethod, session.ssoWorkspaceId]).toEqual(["SSO", workspace.id]);

  // Accessible in both themes, and it fits a phone, a tablet and a desktop.
  for (const colorScheme of ["light", "dark"] as const) {
    await olu.page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await olu.page.goto(settings);
    await expect(olu.page.getByRole("button", { name: "Stop requiring SSO", exact: true })).toBeVisible({ timeout: 20_000 });
    expect(await axe(olu.page), colorScheme).toEqual([]);
  }
  for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    await olu.page.setViewportSize(viewport);
    await expect(olu.page.getByLabel("Issuer URL", { exact: true })).toBeVisible();
    expect(await olu.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${viewport.width} px page`).toBe(true);
  }

  for (const context of [olu.context, second.context, mia.context, ada.context(), back.context()]) await context.close();
});
