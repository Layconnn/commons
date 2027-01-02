import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { db, signUp, waitUntilLive } from "./helpers/live";
import { chooseRowAction } from "./helpers/rowActions";
import { motionSettled } from "./helpers/motion";

// Google and GitHub sign-in end to end (Google and GitHub sign-in FRD, NFR-8)
// against the stand-in provider that playwright.config.ts starts: sign up
// (F1), sign in (F2), an email that already has an account (F3), back to where
// you started (F8, FR-19), the error paths (F9), and the new pages'
// accessibility (NFR-4).

const issuer = `http://localhost:${Number(process.env.OAUTH_STANDIN_PORT ?? 3199)}`;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const unique = () => randomUUID().replaceAll("-", "").slice(0, 10);
const address = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
// A 1×1 PNG for the provider photo hosts, so nothing leaves the machine.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

type GitHubIdentity = { id: number; login: string; name: string; avatar_url: string | null; emails: Array<{ email: string; primary: boolean; verified: boolean }> };

async function approveNext(provider: "google" | "github", body: { identity?: unknown; error?: string }) {
  const response = await fetch(`${issuer}/next`, { method: "POST", body: JSON.stringify({ provider, ...body }) });
  expect(response.ok).toBe(true);
}

function github(id = unique()): GitHubIdentity {
  return { id: Number.parseInt(id.slice(0, 8), 16), login: `Maya-${id}`, name: "Maya Okafor", avatar_url: `https://avatars.githubusercontent.com/u/${id}`, emails: [{ email: `gh_${id}@example.test`, primary: true, verified: true }] };
}

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address() } });
  const page = await context.newPage();
  for (const host of ["https://avatars.githubusercontent.com/**", "https://lh3.googleusercontent.com/**"]) {
    await page.route(host, (route) => route.fulfill({ contentType: "image/png", body: PNG }));
  }
  return page;
}

async function axe(page: Page) {
  await page.addScriptTag({ path: axeSource });
  await motionSettled(page);
  return page.evaluate(async () => {
    type Result = { violations: Array<{ id: string; help: string; nodes: Array<{ target: string[] }> }> };
    const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<Result> } })
      .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => `${violation.id}: ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
}

// The proof the tab can make changes: saving a name needs the CSRF token.
async function saveName(page: Page, name: string) {
  await page.goto("/settings/account/profile");
  await page.getByLabel("Display name").fill(name);
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Name saved.")).toBeVisible();
}

test("sign up with GitHub: choose a username, then you're in (F1, FR-3 to FR-5, NFR-4)", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await freshPage(browser);
  const identity = github();
  await approveNext("github", { identity });

  await page.goto("/register");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await page.getByRole("button", { name: "Continue with GitHub" }).click();

  await expect(page).toHaveURL(/\/register\/continue$/, { timeout: 20_000 });
  await expect(page.getByLabel("Email")).toHaveValue(identity.emails[0]!.email);
  const username = identity.login.toLowerCase().replace("-", "_");
  await expect(page.getByRole("textbox", { name: "Username" })).toHaveValue(username);
  await expect(page.getByText(`@${username} is available.`)).toBeVisible();
  const photo = page.getByRole("checkbox", { name: /Use this photo/ });
  await expect(photo).toBeChecked();

  // The new page meets WCAG 2.2 AA in light and dark (NFR-4).
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    expect(await axe(page), `${colorScheme} /register/continue`).toEqual([]);
  }

  await photo.uncheck();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/workspace/, { timeout: 20_000 });

  const prisma = await db();
  const user = await prisma.user.findUniqueOrThrow({ where: { username }, include: { oauthAccounts: true } });
  expect(user.passwordHash).toBeNull();
  expect(user.avatarKey).toBeNull();
  expect(user.oauthAccounts.map((account) => [account.provider, account.providerUserId])).toEqual([["GITHUB", String(identity.id)]]);
  await saveName(page, "Maya O");
  await page.context().close();
});

test("sign in with GitHub lands where you started, and Sessions says so (F2, FR-19, FR-22)", async ({ browser }) => {
  test.setTimeout(90_000);
  const prisma = await db();
  const id = unique();
  const identity = github(id);
  const user = await prisma.user.create({ data: { email: identity.emails[0]!.email, username: `gh_${id}`, oauthAccounts: { create: { provider: "GITHUB", providerUserId: String(identity.id), email: identity.emails[0]!.email } } } });

  const page = await freshPage(browser);
  await approveNext("github", { identity });
  await page.goto("/login?next=%2Fsettings%2Faccount%2Fprofile");
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page).toHaveURL(/\/settings\/account\/profile$/, { timeout: 20_000 });
  // Signed in through the callback page, the tab can still make changes.
  await saveName(page, "Maya Okafor");
  expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).name).toBe("Maya Okafor");

  await page.goto("/settings/security/sessions");
  await page.getByRole("table", { name: "Signed-in sessions" }).getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "View details", exact: true }).click();
  await expect(page.getByRole("dialog").getByText(/With GitHub/)).toBeVisible();
  await page.context().close();
});

test("an email that already has an account connects only after its password (F3, FR-8, FR-9, NFR-4)", async ({ browser }) => {
  test.setTimeout(90_000);
  const maya = await signUp(browser, "Maya");
  await maya.context.close();
  const identity = github();
  identity.emails = [{ email: `${maya.username}@example.test`, primary: true, verified: true }];

  const page = await freshPage(browser);
  await approveNext("github", { identity });
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page).toHaveURL(/\/login\/connect$/, { timeout: 20_000 });
  await expect(page.getByText("Sign in with your password to connect GitHub")).toBeVisible();

  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    expect(await axe(page), `${colorScheme} /login/connect`).toEqual([]);
  }

  const prisma = await db();
  await page.getByLabel("Password", { exact: true }).fill("not-my-password");
  await page.getByRole("button", { name: "Sign in and connect GitHub" }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("That password isn’t right.");
  expect(await prisma.oAuthAccount.count({ where: { userId: maya.id } })).toBe(0);

  await page.getByLabel("Password", { exact: true }).fill(`password-${maya.username}`);
  await page.getByRole("button", { name: "Sign in and connect GitHub" }).click();
  await expect(page).toHaveURL(/\/workspace/, { timeout: 20_000 });
  await expect(page.getByText("GitHub is now connected. Next time you can continue with GitHub.")).toBeVisible();
  expect((await prisma.oAuthAccount.findMany({ where: { userId: maya.id } })).map((row) => row.provider)).toEqual(["GITHUB"]);
  await page.context().close();
});

test("join a workspace from an invite with Google (F8, FR-19)", async ({ browser }) => {
  test.setTimeout(90_000);
  const prisma = await db();
  const id = unique();
  const owner = await prisma.user.create({ data: { email: `owner_${id}@example.test`, username: `owner_${id}`, passwordHash: "not-used" } });
  const workspace = await prisma.workspace.create({ data: { name: `Invite ${id.slice(0, 4)}`, slug: `invite-${id}`, ownerId: owner.id } });
  await prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId: owner.id, role: "OWNER" } });
  const token = randomBytes(32).toString("base64url");
  await prisma.workspaceInvite.create({ data: { workspaceId: workspace.id, createdById: owner.id, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 86_400_000) } });

  const page = await freshPage(browser);
  await approveNext("google", { identity: { sub: `g-${id}`, email: `g_${id}@example.test`, name: "Sam Rivera", picture: null } });
  await page.goto(`/join/${token}`);
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(/\/register\/continue$/, { timeout: 20_000 });
  // Suggested from Google's name (FR-4); a suffix if someone has it already.
  await expect(page.getByRole("textbox", { name: "Username" })).toHaveValue(/^sam_rivera(_\d+)?$/, { timeout: 10_000 });
  await page.getByRole("textbox", { name: "Username" }).fill(`sam_${id}`);
  await expect(page.getByText(`@sam_${id} is available.`)).toBeVisible();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(new RegExp(`/join/${token}$`), { timeout: 20_000 });
  await page.getByRole("button", { name: `Join ${workspace.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/workspace/${workspace.id}`), { timeout: 20_000 });
  await page.context().close();
});

test("cancelled, unverified and expired attempts say why and create nothing (F9, FR-20)", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await freshPage(browser);

  await approveNext("google", { error: "access_denied" });
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("Sign-in with Google was cancelled. You can try again or use another way.", { timeout: 20_000 });
  await expect(page).toHaveURL(/\/login\?error=cancelled&provider=google$/);

  const unverified = github();
  unverified.emails = [{ email: unverified.emails[0]!.email, primary: true, verified: false }];
  await approveNext("github", { identity: unverified });
  await page.goto("/register");
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("Your GitHub account has no verified email. Add one at GitHub, or sign up with email.", { timeout: 20_000 });

  await page.goto("/api/auth/callback/github?code=made-up&state=made-up");
  await expect(page).toHaveURL(/\/login\?error=expired/, { timeout: 20_000 });
  await expect(page.locator("p[role=alert]")).toHaveText("That sign-in link has expired. Please try again.");

  // Leaving Choose your username without a waiting step starts again (F9.6).
  await page.goto("/register/continue");
  await expect(page).toHaveURL(/\/login\?error=expired/, { timeout: 20_000 });

  const prisma = await db();
  expect(await prisma.user.count({ where: { email: unverified.emails[0]!.email } })).toBe(0);
  await page.context().close();
});

test("Connected accounts: connect, the last way in, confirm it's you, add a password, live in another tab (FR-13 to FR-18, FR-24)", async ({ browser }) => {
  test.setTimeout(150_000);
  const prisma = await db();
  const id = unique();
  const identity = github(id);
  const email = identity.emails[0]!.email;
  const user = await prisma.user.create({ data: { email, username: `only_${id}`, oauthAccounts: { create: { provider: "GITHUB", providerUserId: String(identity.id), email } } } });

  // Signed in with GitHub only: GitHub is the last way in (FR-15).
  const page = await freshPage(browser);
  await approveNext("github", { identity });
  await page.goto("/login?next=%2Fsettings%2Fsecurity");
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page).toHaveURL(/\/settings\/security$/, { timeout: 20_000 });
  const accounts = page.getByRole("table", { name: "Connected accounts" });
  await expect(accounts.getByRole("row").filter({ hasText: "GitHub" })).toContainText(email);
  await expect(accounts.getByRole("row").filter({ hasText: "GitHub" }).getByText("Connected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Actions for GitHub", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Disconnect", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByText("GitHub is the only way you sign in. Add a password or connect another account first.")).toBeVisible();

  // A second tab follows along without a reload (FR-24).
  const other = await page.context().newPage();
  await other.goto("/settings/security");
  await expect(other.getByRole("table", { name: "Connected accounts" })).toBeVisible();
  await waitUntilLive(other);

  // Connect Google (FR-14).
  await approveNext("google", { identity: { sub: `g-${id}`, email: `g_${id}@example.test`, name: "Maya", picture: null } });
  await chooseRowAction(page, "Google", "Connect");
  await expect(page).toHaveURL(/\/settings\/security\?connected=google$/, { timeout: 20_000 });
  await expect(page.getByRole("status").filter({ hasText: "Google is now connected." })).toBeVisible();
  await expect(other.getByRole("table", { name: "Connected accounts" }).getByRole("row").filter({ hasText: "Google" })).toContainText(`g_${id}@example.test`, { timeout: 5_000 });

  // Disconnect it again (FR-16); the other tab updates too.
  await chooseRowAction(page, "Google", "Disconnect");
  await page.getByRole("dialog", { name: "Disconnect Google?" }).getByRole("button", { name: "Disconnect Google", exact: true }).click();
  await expect(page.getByText("Google was disconnected. Sessions already signed in stay signed in.")).toBeVisible();
  await expect(other.getByRole("table", { name: "Connected accounts" }).getByRole("row").filter({ hasText: "Google" })).toContainText("Not connected", { timeout: 5_000 });
  await other.close();

  // No password: changing email asks to confirm it's you with GitHub (FR-18).
  await page.goto("/settings/account/email");
  await expect(page.getByText("Confirm it’s you", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);

  // Add a password: confirm with GitHub, come back, save (FR-17).
  await page.goto("/settings/account/password");
  await expect(page.getByRole("heading", { name: "Add a password" })).toBeVisible();
  await approveNext("github", { identity });
  await page.getByRole("button", { name: "Confirm with GitHub" }).click();
  await expect(page).toHaveURL(/\/settings\/account\/password$/, { timeout: 20_000 });
  await expect(page.getByText("You confirmed it’s you. You can add a password for the next 10 minutes.")).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    expect(await axe(page), `${colorScheme} /settings/account/password (add)`).toEqual([]);
  }
  await page.getByLabel("New password", { exact: true }).fill(`added-${id}`);
  await page.getByLabel("Confirm new password", { exact: true }).fill(`added-${id}`);
  await page.getByRole("button", { name: "Add password" }).click();
  await expect(page.getByText("Password added. You can now sign in with your email and password too.")).toBeVisible();
  expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash).not.toBeNull();

  // Now GitHub isn't the last way in; the Security page shows it, light and dark (NFR-4).
  await page.goto("/settings/security");
  await page.getByRole("button", { name: "Actions for GitHub", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Disconnect", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    expect(await axe(page), `${colorScheme} /settings/security`).toEqual([]);
  }
  await page.goto("/settings/security/log");
  await expect(page.getByText("Password added", { exact: true })).toBeVisible();
  await expect(page.getByText("Disconnected Google", { exact: true })).toBeVisible();
  await expect(page.getByText("Connected Google", { exact: true })).toBeVisible();
  await page.context().close();
});
