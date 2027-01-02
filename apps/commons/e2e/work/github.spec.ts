import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { deliverWebhook } from "../helpers/github";
import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// GitHub, row 7 (H5 TDD, test plan; FRD F12, F13, FR-47 to FR-55, FR-78,
// NFR-6): the e2e server runs a test-only GitHub App whose API is the
// stand-in (playwright.config.ts). Sam, a member, has GitHub settings open
// at phone width when GitHub reports a new repository through a signed
// webhook, and sees it without a reload; only Ada, the owner, can connect
// or disconnect. On a task's page, a signed pull request naming the task's
// key links it live for both, and a link Ada adds and removes by hand
// appears and goes in Sam's tab. Webhook security, link rules and authors
// are covered by github.integration.test.mjs.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };
const letters = () => Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");
const bigId = () => 1_000_000_000 + Math.floor(Math.random() * 900_000_000);
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

// A workspace connected to a GitHub installation with one repository, and one task.
async function connectedWorkspace(ada: Member, sam: Member) {
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const prefix = `G${letters()}`;
  await prisma.workspace.update({ where: { id: workspace.id }, data: { taskPrefix: prefix, taskCounter: 1 } });
  const installationId = bigId();
  const repoId = bigId();
  const repo = `acme/web-${randomUUID().slice(0, 6)}`;
  const installation = await prisma.gitHubInstallation.create({ data: { installationId: BigInt(installationId), accountLogin: "acme", accountType: "Organization" } });
  await prisma.gitHubRepository.create({ data: { installationRef: installation.id, repoId: BigInt(repoId), fullName: repo, isPrivate: true } });
  await prisma.gitHubConnection.create({ data: { workspaceId: workspace.id, installationRef: installation.id, connectedById: ada.id, connectedByLabel: "Ada" } });
  const task = await prisma.task.create({ data: { workspaceId: workspace.id, number: 1, title: "Add the search index", position: "a0", createdById: ada.id, createdByLabel: "Ada" } });
  return { workspace, prefix, installationId, repoId, repo, task };
}

test("GitHub settings: a repository added on GitHub appears live for a member at phone width; only managers connect", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const setup = await connectedWorkspace(ada, sam);
  const path = `/workspace/${setup.workspace.id}/settings/github`;

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  await expect(sam.page.getByRole("heading", { level: 1, name: "GitHub" })).toBeVisible({ timeout: 15_000 });
  const repositories = sam.page.getByRole("table", { name: "Repositories" });
  await expect(repositories.getByText(setup.repo, { exact: true })).toBeVisible();
  // Sam is a member: no Connect, no Disconnect; who connected it is in the details.
  await expect(sam.page.getByRole("button", { name: "Connect GitHub", exact: true })).toHaveCount(0);
  await sam.page.getByRole("button", { name: "Actions for acme", exact: true }).click();
  await expect(sam.page.getByRole("menuitem")).toHaveText(["Manage on GitHub", "View details"]);
  await sam.page.getByRole("menuitem", { name: "View details" }).click();
  await expect(sam.page.getByRole("dialog", { name: "acme" }).getByText(/^Ada on /)).toBeVisible();
  await sam.page.keyboard.press("Escape");
  await waitUntilLive(sam.page);

  await ada.page.goto(path);
  await expect(ada.page.getByRole("button", { name: "Connect GitHub", exact: true })).toBeVisible({ timeout: 15_000 });
  await chooseRowAction(ada.page, "acme", "Disconnect");
  await ada.page.getByRole("dialog", { name: "Disconnect acme?" }).getByRole("button", { name: "Cancel" }).click();

  // GitHub reports a new repository (FR-49): Sam's list follows without a reload.
  const status = await deliverWebhook(ada.page.request, "installation_repositories", {
    action: "added",
    installation: { id: setup.installationId, account: { login: "acme", type: "Organization" } },
    repositories_added: [{ id: bigId(), full_name: "Acme/Search-API", private: false }],
    repositories_removed: [],
  });
  expect(status).toBe(200);
  await expectLive(sam.page, async () => {
    await expect(repositories.getByText("acme/search-api", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(sam.page.getByRole("heading", { name: "2 repositories" })).toBeVisible();
  });
  expect(await noSideScroll(sam.page)).toBe(true);

  // Workspace settings link to it.
  await sam.page.goto(`/workspace/${setup.workspace.id}/settings`);
  await expect(sam.page.getByRole("link", { name: /GitHub settings/ })).toContainText("acme (2 repositories)", { timeout: 15_000 });
});

// Until the tasks row ships task.get, the task page says tasks are on their way.
async function taskViewReady(page: Page) {
  const heading = page.getByRole("heading", { level: 1 });
  const waiting = page.getByText("Tasks are on their way");
  await expect(heading.or(waiting).first()).toBeVisible({ timeout: 15_000 });
  return !(await waiting.isVisible());
}

test("GitHub links: a signed pull request naming the key links the task live, and manual links come and go in another tab", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const setup = await connectedWorkspace(ada, sam);
  const key = `${setup.prefix}-1`;
  const path = `/workspace/${setup.workspace.id}/tasks/${key}`;

  await sam.page.setViewportSize(TABLET);
  await sam.page.goto(path);
  test.skip(!(await taskViewReady(sam.page)), "The task page arrives with the tasks row (task.get).");
  await waitUntilLive(sam.page);
  await ada.page.goto(path);
  await expect(ada.page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(ada.page);
  await expect(ada.page.getByRole("button", { name: "Copy branch name", exact: true })).toBeVisible();

  // A pull request names the key in its title (FR-51): both tabs show it, open.
  const status = await deliverWebhook(ada.page.request, "pull_request", {
    action: "opened",
    installation: { id: setup.installationId },
    repository: { id: setup.repoId, full_name: setup.repo },
    sender: { login: "ada-gh", id: 99 },
    pull_request: {
      number: 118, title: `${key} Add the search index`, body: `Fixes ${key}`, state: "open", draft: false, merged: false, merged_at: null, closed_at: null,
      merge_commit_sha: null, head: { ref: `${key.toLowerCase()}-add-the-search-index` }, requested_reviewers: [], user: { login: "ada-gh", id: 99 },
      html_url: `https://github.com/${setup.repo}/pull/118`,
    },
  });
  expect(status).toBe(200);
  for (const member of [sam, ada]) {
    await expectLive(member.page, async () => {
      const links = member.page.getByRole("table", { name: "GitHub links" });
      await expect(links.getByRole("link", { name: /^Pull request: .*Add the search index/ })).toBeVisible({ timeout: LIVE_WITHIN });
      // The state has no column on a phone; it is in the details there.
      await expect(links.getByText("Open", { exact: true })).toHaveCount(1);
      await expect(links).toContainText("Closes this task");
    });
  }

  // Ada adds a link by hand (FR-53); without access it shows the reference.
  await ada.page.getByRole("button", { name: "Add link", exact: true }).click();
  const dialog = ada.page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Pull request, issue or commit link", exact: true }).fill("https://github.com/acme/other/issues/5");
  await dialog.getByRole("button", { name: "Add link", exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: LIVE_WITHIN });
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("link", { name: /^Issue: acme\/other#5/ })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  // Sam may not remove GitHub's link, but may remove a manual one; Ada removes it.
  await sam.page.getByRole("button", { name: /^Actions for .*Add the search index/ }).click();
  await expect(sam.page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  await expect(sam.page.getByRole("menuitem", { name: "Remove link" })).toHaveCount(0);
  await sam.page.keyboard.press("Escape");
  await chooseRowAction(ada.page, "acme/other#5", "Remove link");
  await ada.page.getByRole("dialog", { name: "Remove this link?" }).getByRole("button", { name: "Remove link", exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("link", { name: /^Issue: acme\/other#5/ })).toHaveCount(0, { timeout: LIVE_WITHIN });
  });
  expect(await noSideScroll(sam.page)).toBe(true);
});
