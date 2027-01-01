import { randomUUID } from "node:crypto";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signInAgain, signUp, waitUntilLive } from "../helpers/live";

// SCIM, row 10 (H7 TDD, test plan; FRD F10, FR-64, FR-67, FR-68, FR-76,
// NFR-5, NFR-6): Ada makes a token and it appears in her other tab; an
// identity provider, played by plain requests, adds Grace and deactivates
// Sam, and Ada's open member list follows; Sam's open tab signs out. The
// protocol itself is covered by scim.integration.test.mjs.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function problemsIn(page: Page, where: string): Promise<string[]> {
  await page.addScriptTag({ path: axeSource });
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    await page.evaluate(async () => {
      for (let frame = 0; frame < 2; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
      await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
    });
    problems.push(...await page.evaluate(async (label) => {
      type Violation = { id: string; help: string; nodes: { target: string[] }[] };
      const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } })
        .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return result.violations.map((violation) => `${label}: ${violation.id} ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
    }, `${where} ${colorScheme}`));
  }
  return problems;
}

test("SCIM: a token appears in the owner's other tab, and the identity provider's changes reach open member lists and sign people out", async ({ browser, request }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const settings = `/workspace/${workspace.id}/settings/scim`;

  // Before a domain and a connection there is nothing to make.
  await ada.page.goto(settings);
  await expect(ada.page.getByRole("heading", { name: "Before you can add a token" })).toBeVisible({ timeout: 15_000 });
  await expect(ada.page.getByRole("button", { name: "New token", exact: true })).toBeDisabled();
  const problems = await problemsIn(ada.page, "SCIM, not ready");

  const domain = `s${randomUUID().replaceAll("-", "").slice(0, 14)}.test`;
  await prisma.workspaceDomain.create({ data: { workspaceId: workspace.id, domain, token: randomUUID(), verifiedAt: new Date(), checkUntil: new Date() } });
  await prisma.ssoConnection.create({ data: { workspaceId: workspace.id, issuer: "https://idp.example.test", clientId: "commons", clientSecretSealed: "v1:test" } });
  await prisma.user.update({ where: { id: sam.id }, data: { email: `sam@${domain}`, managedByWorkspaceId: workspace.id } });

  const second = await signInAgain(browser, ada);
  await second.page.setViewportSize({ width: 390, height: 844 });
  await second.page.goto(settings);
  await expect(second.page.getByText("No tokens yet.", { exact: false })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(second.page);

  await ada.page.goto(settings);
  await ada.page.getByRole("button", { name: "New token", exact: true }).click({ timeout: 15_000 });
  const form = ada.page.getByRole("dialog", { name: "New SCIM token" });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Okta");
  problems.push(...await problemsIn(ada.page, "token form"));
  await form.getByRole("button", { name: "Create token", exact: true }).click();
  const secretField = ada.page.getByRole("dialog", { name: "Your new token" }).getByRole("textbox", { name: "Token", exact: true });
  await expect(secretField).toHaveValue(/^cmns_scim_[A-Za-z0-9_-]{56}$/);
  const secret = await secretField.inputValue();
  await ada.page.getByRole("dialog").getByRole("button", { name: "Done", exact: true }).click();
  await expectLive(second.page, async () => {
    await expect(second.page.getByRole("button", { name: "Revoke Okta", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(await noSideScroll(second.page)).toBe(true);
  for (const width of [390, 820, 1440]) {
    await second.page.setViewportSize({ width, height: 900 });
    expect(await noSideScroll(second.page), `no sideways scroll at ${width}`).toBe(true);
    problems.push(...await problemsIn(second.page, `SCIM at ${width}`));
  }

  // Ada's member list and Sam's tab are open when the provider calls.
  await ada.page.goto(`/workspace/${workspace.id}/members`);
  const members = ada.page.getByRole("list", { name: "Members", exact: true });
  await expect(members.getByText("Sam", { exact: true })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(ada.page);
  // The member list is for managers; Sam has the decisions open.
  await sam.page.goto(`/workspace/${workspace.id}/decisions`);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Decisions", exact: true })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(sam.page);

  const headers = { authorization: `Bearer ${secret}`, "content-type": "application/scim+json" };
  const created = await request.post("/api/scim/v2/Users", {
    headers, data: { schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], userName: `grace@${domain}`, displayName: "Grace Hopper", active: true },
  });
  expect(created.status()).toBe(201);
  await expectLive(ada.page, async () => {
    await expect(members.getByText("Grace Hopper", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  const found = await request.get(`/api/scim/v2/Users?filter=${encodeURIComponent(`userName eq "sam@${domain}"`)}`, { headers });
  const [user] = (await found.json() as { Resources: { id: string }[] }).Resources;
  const off = await request.patch(`/api/scim/v2/Users/${user!.id}`, {
    headers, data: { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", value: { active: false } }] },
  });
  expect(off.status()).toBe(200);
  await expectLive(ada.page, async () => {
    await expect(members.getByText("Sam", { exact: true })).toHaveCount(0, { timeout: LIVE_WITHIN });
  });
  await expect(sam.page).toHaveURL(/\/login/, { timeout: 15_000 });

  // Revoked, the token stops at once.
  await ada.page.goto(settings);
  await ada.page.getByRole("button", { name: "Revoke Okta", exact: true }).click({ timeout: 15_000 });
  const confirm = ada.page.getByRole("dialog", { name: "Revoke Okta?" });
  problems.push(...await problemsIn(ada.page, "revoke"));
  await confirm.getByRole("button", { name: "Revoke token", exact: true }).click();
  await expect(ada.page.getByText("No tokens yet.", { exact: false })).toBeVisible();
  expect((await request.get("/api/scim/v2/Users", { headers })).status()).toBe(401);
  expect(problems, problems.join("\n")).toEqual([]);
});
