import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Roles and permissions, row 3 (H7 TDD, test plan; FRD F3, FR-15, FR-16,
// FR-18, FR-19, FR-76, NFR-6). Olu (the owner) grants Ada's team finalize for
// its own decisions; Ada, with the team's proposal open, gets Finalize without
// a reload, and the record names the authority. Olu removes the grant and the
// control goes from Ada's next proposal. A raised policy hides New discussion
// for Ada. She reads the policy and her own permissions; it fits a phone.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

// The workspace is seeded straight into the database after Ada's first page
// cached her (empty) workspace list for a minute.
async function forgetWorkspaceLists(userId: string) {
  const { default: Redis } = await import("ioredis");
  const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    const keys = await redis.keys(`user:${userId}:workspaces:*`);
    if (keys.length) await redis.del(...keys);
  } finally {
    redis.disconnect();
  }
}

test("permissions: a team grant, the recorded authority, policy changes live, and what a member sees", async ({ browser }) => {
  const olu = await signUp(browser, "Olu");
  const ada = await signUp(browser, "Ada");
  const workspace = await sharedWorkspace(olu, ada);
  const prisma = await db();
  const team = await prisma.team.create({ data: { workspaceId: workspace.id, name: "Architecture", handle: `architecture-${randomUUID().slice(0, 6)}`, createdById: olu.id, createdByLabel: "Olu" } });
  await prisma.teamMember.create({ data: { teamId: team.id, workspaceId: workspace.id, userId: ada.id } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: olu.id, title: "Databases", body: "Which one?" } });
  const proposal = (question: string) => prisma.decision.create({ data: {
    workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: olu.id, createdByLabel: "Olu", ownerId: olu.id, teamId: team.id,
    question, outcome: "Use PostgreSQL", rationale: "One database to run", idempotencyKey: `e2e-${randomUUID()}`,
  } });
  const first = await proposal("Which database should we use?");
  const second = await proposal("Which cache should we use?");
  const permissions = `/workspace/${workspace.id}/settings/permissions`;

  // Ada opens the team's proposal: a member can't finalize it.
  await ada.page.goto(`/workspace/${workspace.id}/decisions/${first.id}`);
  await expect(ada.page.getByRole("heading", { level: 1, name: first.question })).toBeVisible({ timeout: 20_000 });
  const finalize = ada.page.getByRole("button", { name: "Finalize decision", exact: true });
  await expect(finalize).toHaveCount(0);
  await waitUntilLive(ada.page);

  // Olu grants the team finalize for its own decisions.
  await olu.page.goto(permissions);
  await expect(olu.page.getByRole("heading", { level: 1, name: "Permissions" })).toBeVisible({ timeout: 20_000 });
  await chooseRowAction(olu.page, "“Finalize decisions”", "Add grant");
  const dialog = olu.page.getByRole("dialog", { name: "Grant “Finalize decisions”" });
  await dialog.getByRole("combobox", { name: "Team", exact: true }).selectOption(team.id);
  await expect(dialog.getByRole("radio", { name: /^Only the team/ })).toBeChecked();
  await dialog.getByRole("button", { name: "Grant permission", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(olu.page.getByText("Permissions updated. Changes apply now.")).toBeVisible();
  const grants = olu.page.getByRole("table", { name: "Grants", exact: true });
  await expect(grants.getByRole("rowheader", { name: `@${team.handle}` })).toBeVisible();
  const grantName = `“Finalize decisions” for @${team.handle} (own decisions)`;

  // Ada's open record offers Finalize at once, and her finalize names the grant.
  await expectLive(ada.page, async () => { await expect(finalize).toBeVisible({ timeout: LIVE_WITHIN }); });
  await finalize.click();
  await ada.page.getByRole("button", { name: "Confirm finalization", exact: true }).click();
  await expect(ada.page.getByText("(Architecture team grant)").first()).toBeVisible({ timeout: 15_000 });
  expect((await prisma.decision.findUniqueOrThrow({ where: { id: first.id } })).finalizedAuthority).toBe(`grant:team:${team.id}`);

  // The grant goes, and so does the control on the team's next proposal.
  await ada.page.goto(`/workspace/${workspace.id}/decisions/${second.id}`);
  await expect(finalize).toBeVisible({ timeout: 20_000 });
  await waitUntilLive(ada.page);
  await chooseRowAction(olu.page, grantName, "Remove grant");
  await olu.page.getByRole("dialog", { name: `Remove ${grantName}?` }).getByRole("button", { name: "Remove grant", exact: true }).click();
  await expect(grants).toHaveCount(0);
  await expectLive(ada.page, async () => { await expect(finalize).toHaveCount(0, { timeout: LIVE_WITHIN }); });

  // Ada reads the policy; Olu's change shows in it live.
  await ada.page.goto(permissions);
  await expect(ada.page.getByText(/Only the workspace owner can change permissions/)).toBeVisible({ timeout: 20_000 });
  await expect(ada.page.getByRole("button", { name: /^Change role/ })).toHaveCount(0);
  const discussions = ada.page.getByRole("row").filter({ has: ada.page.getByRole("rowheader", { name: /^Start discussions/ }) });
  await expect(discussions.getByText("Members and above").first()).toBeVisible();
  await waitUntilLive(ada.page);
  await chooseRowAction(olu.page, "“Start discussions”", "Change role");
  const lowest = olu.page.getByRole("dialog", { name: "Lowest role for “Start discussions”" });
  await lowest.getByRole("combobox", { name: "Lowest role", exact: true }).selectOption("ADMIN");
  await lowest.getByRole("button", { name: "Change role", exact: true }).click();
  await expectLive(ada.page, async () => { await expect(discussions.getByText("Admins and the owner")).toBeVisible({ timeout: LIVE_WITHIN }); });
  await ada.page.goto(`/workspace/${workspace.id}/discussions`);
  await expect(ada.page.getByRole("heading", { level: 1, name: "Discussions" })).toBeVisible({ timeout: 20_000 });
  await expect(ada.page.getByRole("button", { name: "New discussion", exact: true })).toHaveCount(0);

  // What can this person do?
  await olu.page.getByRole("combobox", { name: "Person", exact: true }).selectOption(ada.id);
  const answers = olu.page.getByRole("list", { name: "What Ada can do" });
  await expect(answers.getByRole("listitem").filter({ hasText: "Start discussions" })).toContainText("Not allowed");

  // Ada's own list, in Settings.
  await forgetWorkspaceLists(ada.id);
  await ada.page.goto("/settings/workspaces");
  await chooseRowAction(ada.page, workspace.name, "Your permissions");
  await expect(ada.page.getByRole("list", { name: `Your permissions in ${workspace.name}` }).getByRole("listitem").filter({ hasText: "Propose decisions" })).toContainText("Member role");

  // Three admin events, by Olu.
  const events = await prisma.auditEvent.findMany({ where: { workspaceId: workspace.id }, orderBy: { createdAt: "asc" }, select: { action: true, actorUserId: true } });
  expect(events).toEqual(["CAPABILITY_GRANTED", "CAPABILITY_REVOKED", "POLICY_CHANGED"].map((action) => ({ action, actorUserId: olu.id })));

  // It fits a phone, a tablet and a desktop; the table stays inside its card.
  await olu.page.goto(permissions);
  for (const viewport of [PHONE, { width: 820, height: 1180 }, { width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    await olu.page.setViewportSize(viewport);
    await expect(olu.page.getByRole("button", { name: "Actions for “Finalize decisions”", exact: true })).toBeVisible({ timeout: 20_000 });
    expect(await olu.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${viewport.width} px page`).toBe(true);
    expect(await olu.page.getByRole("table", { name: "Permissions", exact: true }).evaluate((table) => table.getBoundingClientRect().width <= table.parentElement!.clientWidth + 1), `${viewport.width} px table`).toBe(true);
  }

  await olu.context.close();
  await ada.context.close();
});
