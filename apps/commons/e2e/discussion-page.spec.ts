import { randomUUID } from "node:crypto";

import { expect, test, type Locator } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "./helpers/live";

// The discussion page in the arch design (arch redesign FRD, FR-28, FR-29; TDD
// row B8): an open proposal stands in the thread, live, without touching what
// someone is writing, and the page and its proposal form fit every width.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

// The words of these elements that are broken over two lines.
const splitWords = (items: Locator) => items.evaluateAll((elements) => elements.flatMap((element) => {
  const text = element.firstChild!;
  return [...text.textContent!.matchAll(/\S+/g)].flatMap((word) => {
    const range = document.createRange();
    range.setStart(text, word.index);
    range.setEnd(text, word.index + word[0].length);
    return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1 ? [word[0]] : [];
  });
}));

test("a proposal joins the open thread live and keeps the reader's words; the page and its form fit every width", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Where do sessions go?", body: "We should agree before the next upgrade." } });
  const path = `/workspace/${workspace.id}/discussions/${discussion.id}`;

  const page = maya.page;
  await page.goto(path);
  await waitUntilLive(page);
  const words = page.getByRole("textbox", { name: "Your reply", exact: true });
  await words.fill("Half a thought about sessions");

  await sam.page.goto(path);
  await sam.page.getByRole("button", { name: "Propose decision" }).click();
  await sam.page.getByLabel("Decision question").fill("Move sessions to Valkey");
  await sam.page.getByRole("button", { name: "Save proposal" }).click();
  await expect(sam.page).toHaveURL(/\/decisions\/c[a-z0-9]+$/, { timeout: 20_000 });

  const card = page.getByRole("region", { name: "Move sessions to Valkey" });
  await expectLive(page, async () => {
    await expect(card.getByText("A decision was proposed in this discussion")).toBeVisible({ timeout: 5_000 });
  });
  await expect(words).toHaveValue("Half a thought about sessions");
  await expect(words).toBeFocused();

  // It leaves the thread once it is decided; the list beside it keeps it.
  await prisma.decision.create({ data: { workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: maya.id, createdByLabel: "Maya", question: "Settled already", status: "DECIDED", decidedAt: new Date(), idempotencyKey: randomUUID() } });
  await page.reload();
  await expect(page.getByRole("complementary", { name: "About this discussion" }).getByRole("listitem").filter({ hasText: "Settled already" })).toContainText("Decided");
  await expect(page.getByRole("region", { name: "Settled already" })).toHaveCount(0);

  await page.getByRole("button", { name: "Propose decision" }).click();
  const types = page.getByRole("group", { name: "Decision type" });
  for (const width of [1440, 1280, 820, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(types).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${width} px`).toBe(true);
    // No word of a type card is split over two lines.
    const split = await splitWords(types.locator("label span"));
    expect(split, `whole words at ${width} px`).toEqual([]);
  }

  // Pages open at their top, whatever still settles in them.
  await page.setViewportSize({ width: 390, height: 300 });
  for (const opened of [path, `/workspace/${workspace.id}/discussions`]) {
    await page.goto(opened);
    await expect(page.getByRole("link", { name: "Move sessions to Valkey" }).or(page.getByRole("link", { name: "Where do sessions go?" })).first()).toBeAttached();
    await waitUntilLive(page);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => window.scrollY), opened).toBe(0);
  }

  // The list beside the menu leaves its titles room at every width.
  await prisma.discussion.update({ where: { id: discussion.id }, data: { title: "What should happen when a background job fails more than three times?" } });
  await page.reload();
  const title = page.getByRole("list", { name: "Discussions" }).getByRole("link", { name: "What should happen" });
  for (const width of [1440, 1024, 820, 700, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(title).toBeVisible();
    expect(await splitWords(title), `whole words in the list at ${width} px`).toEqual([]);
    expect((await title.boundingBox())!.width, `room for the title at ${width} px`).toBeGreaterThan(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${width} px`).toBe(true);
  }
});

test("the thread reads oldest first: earlier replies load above, a new one lands just above the reply box", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "What keeps the queue safe?", body: "Write down what we know." } });
  // Ids decide the order, so each is given one that sorts by when it was said.
  const say = (n: number, more: object = {}) => prisma.comment.create({ data: { id: `c${Date.now().toString(36)}${String(n).padStart(4, "0")}${randomUUID().replaceAll("-", "").slice(0, 12)}`, workspaceId: workspace.id, discussionId: discussion.id, authorId: sam.id, body: `Point ${n}.`, createdAt: new Date(Date.now() - (100 - n) * 60_000), ...more } });
  const points = [];
  for (let n = 1; n <= 25; n += 1) points.push(await say(n));
  for (let n = 41; n <= 63; n += 1) await say(n, { parentCommentId: points[24]!.id, depth: 1, body: `Answer ${n - 40}.` });

  const page = maya.page;
  await page.setViewportSize({ width: 1280, height: 800 });
  const path = `/workspace/${workspace.id}/discussions/${discussion.id}`;
  await page.goto(path);
  await waitUntilLive(page);
  const thread = page.getByRole("list", { name: "Replies" });
  const said = () => thread.evaluate((list) => [...list.querySelectorAll(":scope > li > article")].map((item) => /(Point|Answer) \d+\.|Mine\.|Sam's\./.exec(item.textContent ?? "")?.[0]));
  const words = (from: number, to: number, word = "Point") => Array.from({ length: to - from + 1 }, (_, index) => `${word} ${from + index}.`);
  const top = async (text: string) => (await page.getByText(text, { exact: true }).boundingBox())!.y;
  await expect.poll(said).toEqual(words(6, 25));

  // The page before joins above; what was being read does not move.
  const earlier = page.getByRole("button", { name: "Show earlier replies" }).first();
  await earlier.scrollIntoViewIfNeeded();
  const readAt = await top("Point 6.");
  await earlier.click();
  await expect.poll(said).toEqual(words(1, 25));
  await expect.poll(async () => Math.abs(await top("Point 6.") - readAt)).toBeLessThanOrEqual(2);
  await expect(page.getByRole("button", { name: /new repl/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show earlier replies" })).toHaveCount(0);
  await expect(page.locator("article:focus")).toContainText("Point 6.");

  // The same inside a thread.
  const last = thread.locator(":scope > li").nth(24);
  await last.getByRole("button", { name: "Check for replies" }).first().click();
  const answers = () => last.evaluate((item) => [...item.querySelectorAll(":scope li > article")].map((article) => /Answer \d+\.|Agreed\./.exec(article.textContent ?? "")?.[0]));
  await expect.poll(answers).toEqual(words(4, 23, "Answer"));
  const inner = last.getByRole("button", { name: "Show earlier replies" });
  await inner.scrollIntoViewIfNeeded();
  const answerAt = await top("Answer 4.");
  await inner.click();
  await expect.poll(answers).toEqual(words(1, 23, "Answer"));
  await expect.poll(async () => Math.abs(await top("Answer 4.") - answerAt)).toBeLessThanOrEqual(2);

  // A reply in a thread takes the place of the box it was written in, in sight, with the focus.
  await last.getByRole("button", { name: "Reply", exact: true }).first().click();
  const inThread = page.getByRole("textbox", { name: "Your reply in this thread" });
  await expect(inThread).toBeFocused();
  await expect(inThread).toBeInViewport();
  await inThread.fill("Agreed.");
  await last.getByRole("button", { name: "Post reply" }).click();
  await expect.poll(answers).toEqual([...words(1, 23, "Answer"), "Agreed."]);
  await expect(page.getByText("Agreed.", { exact: true })).toBeInViewport();
  await expect(page.locator("article:focus")).toContainText("Agreed.");

  // Her own comment lands just above the box, in sight, and the box keeps the focus.
  const box = page.getByRole("textbox", { name: "Your reply", exact: true });
  await box.fill("Mine.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect.poll(async () => (await said()).at(-1)).toBe("Mine.");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("");
  await expect(page.getByText("Mine.", { exact: true })).toBeInViewport();
  await expect(box).toBeInViewport();
  const gap = () => page.evaluate(() => document.querySelector("#add-comment")!.getBoundingClientRect().top - document.querySelector('[aria-label="Replies"] > li:last-child')!.getBoundingClientRect().bottom);
  expect(await gap()).toBeLessThan(40);

  // One from Sam lands there live, while she writes: the box and her words stay where they are.
  await box.fill("Half a thought");
  const boxAt = (await box.boundingBox())!.y;
  await sam.page.goto(path);
  await sam.page.getByRole("textbox", { name: "Your reply", exact: true }).fill("Sam's.");
  await sam.page.getByRole("button", { name: "Post comment" }).click();
  await expectLive(page, async () => {
    await expect.poll(async () => (await said()).at(-1), { timeout: 5_000 }).toBe("Sam's.");
  });
  await expect(page.getByText("Sam's.", { exact: true })).toBeInViewport();
  await expect.poll(async () => Math.abs((await box.boundingBox())!.y - boxAt)).toBeLessThanOrEqual(2);
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("Half a thought");

  // A link to one reply opens there.
  const other = await maya.context.newPage();
  await other.goto(`${path}#comment-${points[24]!.id}`);
  await expect(other.getByText("Point 25.", { exact: true })).toBeInViewport();
  await expect(other.locator("article:focus")).toContainText("Point 25.");

  // On a phone the same holds: a reply in a thread, then one in the main box, each in sight.
  await other.setViewportSize({ width: 390, height: 844 });
  const answered = other.getByRole("article", { name: "Comment by Sam" }).filter({ hasText: "Point 25." });
  await answered.getByRole("button", { name: "Reply", exact: true }).click();
  const narrow = other.getByRole("textbox", { name: "Your reply in this thread" });
  await expect(narrow).toBeFocused();
  await narrow.fill("From my phone.");
  await other.getByRole("button", { name: "Post reply" }).click();
  await expect(other.locator("article:focus")).toContainText("From my phone.");
  await expect(other.getByText("From my phone.", { exact: true })).toBeInViewport({ ratio: 1 });
  const below = other.getByRole("textbox", { name: "Your reply", exact: true });
  await below.fill("And one more.");
  await other.getByRole("button", { name: "Post comment" }).click();
  await expect(other.getByText("And one more.", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(below).toBeFocused();
  await expect(below).toHaveValue("");
  await expect(below).toBeInViewport({ ratio: 1 });
  // In sight means under the bar that stays at the top, not behind it.
  expect((await other.getByText("And one more.", { exact: true }).boundingBox())!.y).toBeGreaterThan(60);
});
