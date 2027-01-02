// TEMPORARY: pictures of the work, pages and overview screens. Removed before merge.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { test, type Page } from "@playwright/test";
import { db, sharedWorkspace, signUp } from "./helpers/live";
import { motionSettled } from "./helpers/motion";
test.describe.configure({ retries: 0 });
test.setTimeout(1_200_000);
const OUT = "test-results-shots/table-shots";
const SIZES = [[390, 844], [1440, 900], [820, 1180], [1280, 800]] as const;
const AGAIN = ["tasks", "tasks-menu", "my-tasks", "action-items", "notes", "database", "database-menu", "task-links", "project-tasks"];
test("table shots", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const maya = await signUp(browser, "Maya"), sam = await signUp(browser, "Sam"), ines = await signUp(browser, "Ines");
  const prisma = await db();
  for (const [member, name] of [[maya, "Maya Okafor"], [sam, "Sam Adeyemi"], [ines, "Ines Duarte"]] as const) { await prisma.user.update({ where: { id: member.id }, data: { name } }); member.name = name; }
  const ws = await sharedWorkspace(maya, sam, ines);
  const day = 86_400_000, now = Date.now();
  const at = (days: number) => new Date(now + days * day);
  const dayAt = (days: number) => new Date(`${at(days).toISOString().slice(0, 10)}T00:00:00.000Z`);
  await prisma.workspace.update({ where: { id: ws.id }, data: { name: "Platform", taskPrefix: "PLA", taskCounter: 14, cyclesEnabled: true, cycleWeeks: 2, cycleTimeZone: "UTC" } });
  const by = { createdById: maya.id, createdByLabel: maya.name };
  const topics = ["Where should web sessions live?", "Do we still need a nightly restart window?", "How do new services get their own queue?"];
  const discussions: { id: string; title: string }[] = [];
  for (const title of topics) discussions.push(await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: maya.id, title, body: "The current setup works, but each new service repeats the same argument. Say what you would keep and what you would drop." } }));
  await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: discussions[0]!.id, authorId: sam.id, body: "Redis, because we already run it and the restart is under two seconds." } });
  const decide = (question: string, status: string, ago: number, over: object = {}) => prisma.decision.create({ data: { workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussions[0]!.id, sourceDiscussionTitle: discussions[0]!.title, ...by, ownerId: maya.id, question, outcome: "We keep web sessions in the Redis instance we already run, with a one day expiry.", rationale: "Session reads happen on every request, and the database should not carry them.", followUp: "- Move the login service\n- Write the restart runbook", status, decidedAt: status === "PROPOSED" ? null : at(-ago), createdAt: at(-ago - 2), idempotencyKey: randomUUID(), ...over } as never });
  const redis = await decide("Web sessions live in Redis so that every service we run keeps working through the winter release, the on-call handover and the restart window", "DECIDED", 6, { confidence: "HIGH", revisitAt: dayAt(-1) });
  const restart = await decide("Redis restarts happen on Tuesday mornings, outside the release window", "DECIDED", 20, { ownerId: sam.id });
  const queue = await decide("Every new service gets its own queue", "PROPOSED", 3);
  const old = await decide("Sessions live in signed cookies", "SUPERSEDED", 60, { supersededAt: at(-6) });
  await prisma.decisionSupersession.create({ data: { workspaceId: ws.id, previousDecisionId: old.id, replacementDecisionId: redis.id, reason: "Cookies grew past the header limit.", authorizedById: maya.id, authorizedByLabel: maya.name } as never }).catch((error: Error) => console.log("supersession", error.message.slice(-300)));
  for (const [from, to, type] of [[redis.id, restart.id, "RELATES_TO"], [queue.id, redis.id, "DEPENDS_ON"]]) await prisma.decisionLink.create({ data: { workspaceId: ws.id, fromId: from, toId: to, type, createdById: maya.id, createdByLabel: maya.name } as never }).catch((error: Error) => console.log("link", error.message.slice(-400)));
  const project = (name: string, icon: string | null, status: string, over: object = {}) => prisma.project.create({ data: { workspaceId: ws.id, name, icon, status, description: "Move every session out of the database **before the winter release**, one service at a time.\n\n- Login first\n- Then the API", leadId: maya.id, startedAt: at(-20), targetDate: dayAt(24), ...by, ...over } as never });
  const move = await project("Session move so that every service keeps working through the winter release", "🔑", "ACTIVE"), books = await project("Runbooks for every service we run on call", null, "ACTIVE", { leadId: sam.id, targetDate: dayAt(-3) });
  await project("Queue per service", null, "PLANNED", { leadId: null, targetDate: null, startedAt: null });
  await prisma.projectDecision.createMany({ data: [redis, restart, queue].map((d) => ({ projectId: move.id, decisionId: d.id, workspaceId: ws.id })).concat([{ projectId: books.id, decisionId: restart.id, workspaceId: ws.id }]) });
  const past = await prisma.cycle.create({ data: { workspaceId: ws.id, number: 1, startsAt: at(-20), endsAt: at(-6), startedAt: at(-20), scopeAtStart: 3, completedAt: at(-6) } });
  const current = await prisma.cycle.create({ data: { workspaceId: ws.id, number: 2, startsAt: at(-6), endsAt: at(8), startedAt: at(-6), scopeAtStart: 6 } });
  await prisma.cycle.create({ data: { workspaceId: ws.id, number: 3, startsAt: at(8), endsAt: at(22) } });
  for (let d = 0; d <= 6; d++) await prisma.cycleSnapshot.create({ data: { cycleId: current.id, day: dayAt(d - 6), scope: d < 3 ? 6 : 8, started: Math.min(4, d), done: Math.floor(d / 2), decisionsDelivered: d > 4 ? 1 : 0 } });
  const rows: [string, string, string, string | null, number | null, string | null, string | null][] = [
    ["Move the login service to Redis sessions so that every service we run keeps working through the winter release, the on-call handover and the restart window", "IN_PROGRESS", "URGENT", maya.id, 0, redis.id, move.id], ["Write the restart runbook", "TODO", "HIGH", maya.id, 2, restart.id, books.id],
    ["Turn off the session table in the database once every service has moved", "TODO", "MEDIUM", maya.id, -2, redis.id, move.id], ["Alert when session reads pass 20 ms", "IN_REVIEW", "MEDIUM", sam.id, 4, redis.id, move.id],
    ["Measure the restart time on a busy day", "DONE", "NONE", sam.id, null, restart.id, move.id], ["List the services without a queue", "BACKLOG", "LOW", null, null, queue.id, null],
    ["Ask support about logouts after the restart", "TODO", "NONE", maya.id, 9, null, null], ["Drop the cookie signing key", "CANCELED", "NONE", ines.id, null, null, move.id], ["Update the on-call guide", "DONE", "HIGH", maya.id, null, restart.id, books.id],
  ];
  const tasks = [];
  for (const [i, [title, status, priority, assigneeId, due, decisionId, projectId]] of rows.entries()) tasks.push(await prisma.task.create({ data: { workspaceId: ws.id, number: i + 1, position: `a${i}`, title, status, priority, estimate: [3, null, 5, 2, null, 1, 8, null, 2][i], assigneeId, dueOn: due === null ? null : dayAt(due), decisionId, projectId, cycleId: i === 8 ? past.id : i < 7 ? current.id : null, addedToCycleAt: at(-6), startedAt: ["IN_PROGRESS", "IN_REVIEW", "DONE"].includes(status) ? at(-3) : null, completedAt: status === "DONE" ? at(-1) : null, description: i ? "" : "Use the `sessions` prefix and a **one day** expiry.\n\n1. Ship it behind the flag\n2. Watch the read time", ...by } as never }));
  const first = tasks[0]!;
  await prisma.taskComment.create({ data: { workspaceId: ws.id, taskId: first.id, authorId: sam.id, authorLabel: sam.name, body: "The flag is on in staging. Reads take 3 ms." } });
  await prisma.taskEvent.create({ data: { workspaceId: ws.id, taskId: first.id, actorId: maya.id, actorLabel: maya.name, field: "status", fromValue: "TODO", toValue: "IN_PROGRESS" } });
  const repo = `platform-${randomUUID().slice(0, 8)}/api`, pull = `https://github.com/${repo}/pull/42`;
  await prisma.gitHubLink.create({ data: { workspaceId: ws.id, taskId: first.id, kind: "PULL_REQUEST", origin: "MANUAL", repoFullName: repo, number: 42, url: pull, title: "Read sessions from Redis so that every service we run keeps working through the winter release, the on-call handover and the restart window", state: "OPEN", authorLogin: "maya-gh" } as never });
  const rule = (name: string, trigger: string, actions: object[], position: string, over: object = {}) => prisma.automation.create({ data: { workspaceId: ws.id, name, trigger, conditions: [], actions, position, enabled: true, lastRunAt: at(-1), ...by, ...over } as never });
  const follow = await rule("Decided: tasks from follow-ups, for every service in the winter release plan", "DECISION_FINALIZED", [{ type: "createFollowUpTasks" }], "a0");
  await rule("Overdue task: tell the assignee", "TASK_OVERDUE", [{ type: "notify", who: { kind: "assignee" }, message: "{task} is overdue." }], "a1");
  await rule("Assigned: start it", "TASK_ASSIGNED", [{ type: "setStatus", value: "TODO" }], "a2", { enabled: false });
  await prisma.automationRun.create({ data: { automationId: follow.id, workspaceId: ws.id, eventId: BigInt(1), subjectLabel: "Decision 1", outcome: "DONE", actionCount: 2, detail: "Created 2 tasks." } as never }).catch((error: Error) => console.log("run", error.message.slice(-300)));

  const { createJiti } = await import("jiti");
  const { stateFromJson } = await createJiti(__filename).import<typeof import("../lib/pages/schema")>("../lib/pages/schema/index.ts");
  const text = (value: string, marks?: object[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
  const p = (blockId: string, ...content: object[]) => ({ type: "paragraph", attrs: { blockId }, content });
  const h = (blockId: string, level: number, value: string) => ({ type: "heading", attrs: { blockId, level }, content: [text(value)] });
  const item = (id: string, value: string) => ({ type: "listItem", attrs: { blockId: id }, content: [p(`${id}p`, text(value))] });
  const cell = (id: string, type: string, value: string) => ({ type, attrs: { blockId: id }, content: [p(`${id}p`, text(value))] });
  const content = { type: "doc", content: [
    p("p0", text("Redis holds the web sessions. A restart takes under two seconds, and nobody is logged out when it follows these steps. Ask "), { type: "mention", attrs: { id: sam.id, label: sam.name } }, text(" before you start.")),
    h("h1", 2, "Before you restart"),
    { type: "taskList", attrs: { blockId: "tl" }, content: [["t1", "Tell the on-call channel", true], ["t2", "Check that the replica is in step", false]].map(([id, value, checked]) => ({ type: "taskItem", attrs: { blockId: id, checked }, content: [p(`${id}p`, text(value as string))] })) },
    { type: "callout", attrs: { blockId: "c", emoji: "💡" }, content: [p("cp", text("The release window is Thursday. Restart on Tuesday morning."))] },
    h("h2", 3, "The commands"), { type: "codeBlock", attrs: { blockId: "code", language: "sh" }, content: [text("redis-cli info replication\nredis-cli shutdown save")] },
    p("p2", text("Run "), text("redis-cli ping", [{ type: "code" }]), text(" until it answers, then read "), text("the alert page", [{ type: "link", attrs: { href: "https://example.com" } }]), text(".")),
    { type: "bulletList", attrs: { blockId: "ul" }, content: [item("l1", "Reads go back to 3 ms within a minute"), item("l2", "Logins keep working during the restart")] },
    { type: "blockquote", attrs: { blockId: "q" }, content: [p("qp", text("Nobody noticed the last four restarts."))] },
    { type: "table", attrs: { blockId: "tb" }, content: [{ type: "tableRow", attrs: { blockId: "r1" }, content: [cell("a", "tableHeader", "Service"), cell("b", "tableHeader", "Reads a second"), cell("c1", "tableHeader", "Owner")] }, { type: "tableRow", attrs: { blockId: "r2" }, content: [cell("d", "tableCell", "Login"), cell("e", "tableCell", "400"), cell("f", "tableCell", "Maya")] }] },
    { type: "decisionEmbed", attrs: { blockId: "de", decisionId: redis.id } },
    { type: "details", attrs: { blockId: "d1" }, content: [{ type: "detailsSummary", attrs: { blockId: "ds" }, content: [text("If the replica is behind")] }, { type: "detailsContent", attrs: { blockId: "dc" }, content: [p("dp", text("Wait, and try again in five minutes."))] }] },
    p("n1", text("Decided: restart on Tuesday mornings")),
  ] };
  const pageRow = (title: string, position: string, over: object = {}) => prisma.page.create({ data: { workspaceId: ws.id, position, title, ...by, ownerId: maya.id, lastEditedAt: new Date(), lastEditedById: maya.id, lastEditedLabel: maya.name, ...over } as never });
  let state: Uint8Array | undefined;
  try { state = new Uint8Array(stateFromJson(content as never)); } catch (error) { console.log("content", String(error).slice(0, 400)); content.content = content.content.filter((block) => block.type !== "decisionEmbed"); state = new Uint8Array(stateFromJson(content as never)); }
  const kit = await pageRow("Runbooks", "a0", { icon: "📘" });
  const doc = await pageRow("Restart Redis", "a0", { parentId: kit.id, docState: state });
  const guide = await pageRow("On-call guide", "a1");
  await prisma.pageReference.create({ data: { workspaceId: ws.id, pageId: guide.id, blockId: "x", kind: "PAGE_LINK", targetKey: `PAGE_LINK:${doc.id}`, targetPageId: doc.id, snippet: "Restarts follow the Redis runbook." } as never });
  await pageRow("Old deploy notes", "a5", { archivedAt: at(-2), archivedById: maya.id });
  await prisma.decision.update({ where: { id: restart.id }, data: { sourceWorkspaceId: null, sourceDiscussionId: null, sourcePageId: doc.id, sourcePageBlockId: "n1" } });
  await prisma.pageVersion.create({ data: { workspaceId: ws.id, pageId: doc.id, kind: "NAMED", name: "First draft", seq: 0, title: "Restart Redis", state: new Uint8Array((await import("node:zlib")).gzipSync(stateFromJson({ type: "doc", content: [p("p0", text("Restart on Friday"))] } as never))), editorIds: [maya.id], editorLabels: [maya.name], ...by, createdAt: at(-1) } as never });
  const table = await pageRow("Services", "a2", { kind: "DATABASE", dbSchema: { properties: [{ id: "title", name: "Title", type: "title" }, { id: "p_status", name: "Status", type: "select", options: [{ id: "o_new", label: "Moving", color: "blue" }, { id: "o_won", label: "Moved", color: "green" }] }, { id: "p_call", name: "On call", type: "checkbox" }, { id: "p_due", name: "Due", type: "date" }, { id: "p_note", name: "Notes", type: "text" }, { id: "p_tags", name: "Tags", type: "multiSelect", options: ["Infrastructure", "Needs a restart", "Handover", "Winter release"].map((label, i) => ({ id: `o_${i}`, label, color: "blue" })) }] } });
  await prisma.databaseView.createMany({ data: [{ workspaceId: ws.id, databaseId: table.id, name: "Table", type: "TABLE", position: "a0", createdById: maya.id }, { workspaceId: ws.id, databaseId: table.id, name: "Progress", type: "BOARD", groupBy: "p_status", position: "a1", createdById: maya.id }] });
  for (const [i, title] of ["Login so that every service we run keeps working through the winter release, the on-call handover and the restart window", "Search", "Billing exports"].entries()) await pageRow(title, `a${i}`, { databaseId: table.id, properties: { p_status: { type: "select", value: i ? "o_new" : "o_won" }, p_call: { type: "checkbox", value: i === 1 }, p_due: { type: "date", value: at(i * 4).toISOString().slice(0, 10) }, p_note: { type: "text", value: "Ask the owner so that every service we run keeps working through the winter release, the on-call handover and the restart window" }, p_tags: { type: "multiSelect", value: ["o_0", "o_1", "o_2", "o_3"] } } });
  for (const data of [{ decisionId: redis.id }, { discussionId: discussions[1]!.id }, { pageId: doc.id }]) await prisma.savedItem.create({ data: { userId: maya.id, workspaceId: ws.id, ...data } });
  // The lists of workspaces cached at sign-up last a minute.
  await maya.page.waitForTimeout(65_000);

  const base = `/workspace/${ws.id}`, notes: string[] = [];
  const org = "platform-engineering-and-infrastructure-group", stamp = Date.now();
  const installation = await prisma.gitHubInstallation.create({ data: { installationId: BigInt(stamp), accountLogin: org, accountType: "Organization" } as never });
  await prisma.gitHubConnection.create({ data: { workspaceId: ws.id, installationRef: installation.id, connectedById: maya.id, connectedByLabel: maya.name } });
  for (const [i, name] of ["session-service-and-login-gateway", "web"].entries()) await prisma.gitHubRepository.create({ data: { installationRef: installation.id, repoId: BigInt(stamp + i), fullName: `${org}/${name}`, isPrivate: i === 0 } });
  const items = async (page: Page, rows: [string, number | null, boolean][]) => {
    await prisma.pageTask.deleteMany({ where: { assigneeId: maya.id } });
    for (const [i, [text, due, checked]] of rows.entries()) await prisma.pageTask.create({ data: { workspaceId: ws.id, pageId: guide.id, blockId: `t${i}`, text, assigneeId: maya.id, dueOn: due === null ? null : dayAt(due), checked, checkedAt: checked ? at(-1) : null } });
    await page.reload(); await page.getByText(rows.length ? rows[0]![0] : "All clear").first().waitFor({ timeout: 10_000 });
  };
  const menu = (row: RegExp) => async (page: Page) => page.getByRole("button", { name: row }).first().click();
  const act = (row: RegExp, action: string) => async (page: Page) => { await menu(row)(page); await page.getByRole("menuitem", { name: action, exact: true }).click(); await page.getByRole("dialog").waitFor({ timeout: 10_000 }); };
  const task = /^Actions for PLA-1 /, session = /^Actions for Session move/, sessions = `${base}/projects/${move.id}`;
  await prisma.pageTask.create({ data: { workspaceId: ws.id, pageId: doc.id, blockId: "t2", text: "Check that the replica is in step with the first instance before anybody restarts it", assigneeId: sam.id, dueOn: dayAt(2), checked: false } });
  const notesPanel = async (page: Page) => { await page.getByRole("button", { name: /From these notes/ }).click(); await page.getByRole("table", { name: "Decision lines" }).waitFor({ timeout: 10_000 }); };
  const screens: [string, string, ((page: Page) => Promise<unknown>)?][] = [
    ["tasks", `${base}/tasks`], ["tasks-menu", `${base}/tasks`, menu(task)], ["tasks-status", `${base}/tasks`, act(task, "Change status")], ["tasks-details", `${base}/tasks`, act(task, "View details")], ["tasks-delete", `${base}/tasks`, act(task, "Delete")],
    ["tasks-board", `${base}/tasks?layout=board`, async (page) => { if (page.viewportSize()!.width < 640) await page.locator("main label.sm\\:hidden select").first().selectOption({ index: 2 }); await menu(task)(page); }], ["my-tasks", "/my-tasks"], ["my-tasks-menu", "/my-tasks", menu(/^Actions for .*Move the login/)],
    ["action-items", "/action-items", (page) => items(page, [["Ask Sam to check the Redis restart steps so that every service we run keeps working through the winter release, the on-call handover and the restart window", -2, false], ["Update the on-call guide", 0, false], ["Write the login moving plan for the team", 6, false], ["Tidy the old deploy notes", null, false]])],
    ["action-items-convert", "/action-items", act(/^Actions for Ask Sam/, "Convert to task")],
    ["projects", `${base}/projects`], ["projects-menu", `${base}/projects`, menu(session)], ["projects-date", `${base}/projects`, act(session, "Change target date")],
    ["project", sessions], ["project-tasks", sessions, (page) => page.getByRole("button", { name: /^Tasks/ }).or(page.getByRole("radio", { name: /^Tasks/ })).first().click()],
    ["cycles", `${base}/cycles`], ["cycle", `${base}/cycles/2`], ["cycle-report", `${base}/cycles/2?view=report`],
    ["automations", `${base}/automations`], ["automations-rule", `${base}/automations?rule=${follow.id}`], ["automations-order", `${base}/automations`, act(/^Actions for Decided/, "Change run order")],
    ["github", `${base}/settings/github`], ["task-links", `${base}/tasks/PLA-1`, act(/^Actions for .*Read sessions/, "Remove link")], ["decision", `${base}/decisions/${redis.id}`],
    ["notes", `${base}/pages/${doc.id}`, notesPanel], ["notes-follow", `${base}/pages/${doc.id}`, async (page) => { await notesPanel(page); await act(/^Actions for Check that the replica/, "Change follow-up")(page); }],
    ["database", `${base}/pages/${table.id}`, (page) => page.getByText("Table", { exact: true }).first().click()], ["database-menu", `${base}/pages/${table.id}`, menu(/^Actions for Login/)], ["database-rename", `${base}/pages/${table.id}`, act(/^Actions for Login/, "Rename")], ["database-trash", `${base}/pages/${table.id}`, act(/^Actions for Login/, "Move to trash")],
    ["database-board", `${base}/pages/${table.id}`, async (page) => { await page.getByText("Progress", { exact: true }).first().click(); await menu(/^Actions for Login/)(page); }],
  ];
  const page = maya.page;
  page.setDefaultTimeout(12_000);
  for (const [w, height] of SIZES) {
    await page.setViewportSize({ width: w, height });
    for (const [name, url, go] of screens) {
      if (w !== 390 && !AGAIN.includes(name)) continue;
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto(url).catch((error: Error) => notes.push(`${name}-${w} goto ${error.message.slice(0, 120)}`));
      await page.locator("h1").first().waitFor({ timeout: 15_000 }).catch(() => notes.push(`${name}-${w} no h1`));
      await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => undefined);
      await page.getByText(/^Loading/).first().waitFor({ state: "hidden", timeout: 8_000 }).catch(() => notes.push(`${name}-${w} still loading`));
      if (go) await go(page).then(() => page.waitForTimeout(700)).catch((error: Error) => notes.push(`${name}-${w} act ${error.message.slice(0, 160)}`));
      await page.evaluate(() => document.fonts.ready);
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.waitForTimeout(250); await motionSettled(page);
        await page.screenshot({ path: `${OUT}/${name}-${w}-${colorScheme}.png`, fullPage: true });
      }
      const wide = await page.evaluate(() => {
        const over = document.documentElement.scrollWidth - innerWidth;
        const small = [...new Set([...document.querySelectorAll("main *")].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) && e.getBoundingClientRect().width > 2 && parseFloat(getComputedStyle(e).fontSize) < 13).map((e) => `${(e.textContent ?? "").trim().slice(0, 24)}=${getComputedStyle(e).fontSize}`))].slice(0, 6);
        const out = [...document.querySelectorAll("main *")].filter((e) => { const b = e.getBoundingClientRect(); if (b.width < 2 || b.right <= innerWidth + 1) return false; for (let up = e.parentElement; up; up = up.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(up).overflowX)) return false; return true; }).slice(0, 4).map((e) => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 60)}`);
        const tall = [...document.querySelectorAll("main tbody tr")].filter((e) => e.getBoundingClientRect().height > 58).slice(0, 3).map((e) => `${(e.textContent ?? "").slice(0, 30)}=${e.getBoundingClientRect().height}`);
        const cut = [...document.querySelectorAll("main tbody tr :is(td, th) *")].filter((e) => { const style = getComputedStyle(e); return e.clientWidth > 2 && e.scrollWidth > e.clientWidth + 1 && /(hidden|clip)/.test(style.overflowX) && style.textOverflow !== "ellipsis"; }).slice(0, 4).map((e) => `${(e.textContent ?? "").slice(0, 30)}.${String((e as HTMLElement).className).slice(0, 50)}`);
        return { over, small, out, tall, cut };
      });
      if (wide.over > 0 || wide.small.length || wide.out.length || wide.tall.length || wide.cut.length) notes.push(`${name}-${w} ${JSON.stringify(wide)}`);
      writeFileSync(`${OUT}/notes.txt`, notes.join("\n"));
    }
  }
});
