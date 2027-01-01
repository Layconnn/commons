import { expect, test, type Page } from "@playwright/test";

import { db, signUp } from "./helpers/live";

// Saving works in every tab where a person is signed in (#530), not only in
// the tab that signed in. The session cookies are shared by all tabs; the
// token that goes with each change is kept per tab, in sessionStorage.

const PROFILE = "/settings/account/profile";
const storedToken = (page: Page) => page.evaluate(() => sessionStorage.getItem("csrf_token"));

async function saveName(page: Page, name: string) {
  await page.getByLabel("Display name").fill(name);
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Name saved.")).toBeVisible();
}

const nameOf = async (id: string) => (await (await db()).user.findUniqueOrThrow({ where: { id } })).name;

test("a tab opened by address can save, and signing out there clears its token", async ({ browser }) => {
  test.setTimeout(60_000);
  const ada = await signUp(browser, "Ada");
  const tab = await ada.context.newPage();
  await tab.addInitScript(() => { (window as unknown as { tokenAtStart: string | null }).tokenAtStart = sessionStorage.getItem("csrf_token"); });
  await tab.goto(PROFILE);
  expect(await tab.evaluate(() => (window as unknown as { tokenAtStart: string | null }).tokenAtStart)).toBeNull();

  await saveName(tab, "Ada New Tab");
  expect(await nameOf(ada.id)).toBe("Ada New Tab");

  await tab.goto("/workspace");
  await tab.locator("summary", { hasText: "account menu" }).click();
  await tab.getByRole("button", { name: "Sign out" }).click();
  await expect(tab).toHaveURL(/\/login$/);
  expect(await storedToken(tab)).toBeNull();
  const after = await tab.evaluate(async () => {
    const response = await fetch("/api/auth/csrf");
    return { status: response.status, body: await response.text() };
  });
  expect(after).toEqual({ status: 204, body: "" });
  await ada.context.close();
});

test("a tab left open while another tab signs in again can still save, once", async ({ browser }) => {
  test.setTimeout(60_000);
  const ben = await signUp(browser, "Ben");
  await ben.page.goto(PROFILE);
  const before = await storedToken(ben.page);
  expect(before).toBeTruthy();

  // Another tab of the same browser signs in: every tab's cookies change.
  const again = await ben.context.request.post("/api/trpc/auth.login", {
    data: { json: { email: `${ben.username}@example.test`, password: `password-${ben.username}` } },
  });
  expect(again.ok()).toBe(true);

  const changes: Array<{ save: boolean; status: number }> = [];
  ben.page.on("response", (response) => {
    if (response.url().includes("/api/trpc/") && response.request().method() === "POST") changes.push({ save: response.url().includes("profile.update"), status: response.status() });
  });
  await saveName(ben.page, "Ben Again");
  expect(await nameOf(ben.id)).toBe("Ben Again");
  // The old token was refused (for the save, or a presence update before it),
  // and the save went through once.
  expect(changes.some(({ status }) => status === 403)).toBe(true);
  expect(changes.filter(({ save, status }) => save && status === 200)).toHaveLength(1);
  expect(await storedToken(ben.page)).not.toBe(before);
  await ben.context.close();
});

test("a change with no token or a wrong one is still refused", async ({ browser }) => {
  const cleo = await signUp(browser, "Cleo");
  const send = (token: string | null) => cleo.page.evaluate(async (value) => {
    const response = await fetch("/api/trpc/profile.update", {
      method: "POST",
      headers: { "content-type": "application/json", ...(value ? { "x-csrf-token": value } : {}) },
      body: JSON.stringify({ json: { name: "Changed" } }),
    });
    return response.status;
  }, token);
  expect(await send(null)).toBe(403);
  expect(await send("not-the-token")).toBe(403);
  expect(await nameOf(cleo.id)).toBe("Cleo");
  expect(await send(await storedToken(cleo.page))).toBe(200);
  await cleo.context.close();
});
