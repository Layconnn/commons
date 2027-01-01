import type { PublicPremiseFact } from "@repo/validators/premise";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const register = vi.hoisted(() => ({ facts: [] as unknown[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/server/premises/public", () => ({ premisesLive: async () => register.facts.length > 0, publishedPremises: async () => register.facts }));

import Home from "@/app/(marketing)/page";
import { premiseFiles } from "@/premises";
import { premiseFileSchema } from "@/lib/premises/schema";

import { exampleFrom, noLonger } from "./example";
import { today } from "./SharedReasons";

// The real files, as the public list gives them once published.
const files = premiseFiles.map((content) => premiseFileSchema.parse(content));
const fact = (number: number, change: Partial<PublicPremiseFact> = {}): PublicPremiseFact => {
  const file = files.find((entry) => entry.number === number)!;
  return {
    number, statement: file.statement, answer: file.answer, kind: file.kind, changedOn: file.changedOn ? new Date(file.changedOn) : null,
    seenOn: file.knownBy ?? null, sourceUrl: file.sourceUrl, sourceName: file.sourceName, confirmedOn: new Date("2027-01-04T09:00:00Z"), ...change,
  };
};
const WRITING = "Some reasons are out of date before you finish writing";
const SHARED = "Your reasons are not only yours";
const rows = () => within(screen.getByRole("table", { name: SHARED })).getAllByRole("row").slice(1);
const example = () => screen.getByText("Example", { selector: "figcaption" }).parentElement!;
// jsdom applies no stylesheet: a row that a filter leaves out carries its class.
const shownBy = (filter: string) => rows().filter((row) => !row.className.includes(`[value=${filter}]`)).map((row) => within(row).getByRole("rowheader").textContent);

async function home(facts: PublicPremiseFact[]) {
  register.facts = facts;
  return render(await Home());
}

beforeEach(() => { register.facts = []; });
afterEach(cleanup);

describe("with nothing published", () => {
  it("has no section, link or word about the register", async () => {
    const { container } = await home([]);
    for (const title of [WRITING, SHARED]) expect(screen.queryByRole("heading", { name: title })).toBeNull();
    expect(container.querySelector('a[href^="/premises"]')).toBeNull();
    expect(container.textContent).not.toMatch(/premise|P-\d{4}|draft/i);
  });
});

describe("with published facts", () => {
  const some = [9, 31, 47, 55, 60, 70, 71, 85].map((number) => fact(number));

  it("puts both sections between the story and the record (FR-15)", async () => {
    await home(some);
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "How a decision finds its way back to you", WRITING, SHARED, "The argument, the answer and the objection, kept together",
      "What did you decide that is no longer true?", "Free while Commons is in early access.",
    ]);
  });

  it("shows the example as Commons would say it, with its source and number", async () => {
    await home(some);
    const shown = example();
    expect(shown.textContent).toContain("“Node 20 gets security fixes.”");
    expect(shown.textContent).toContain("Node 20 no longer gets security fixes. It stopped on 30 April 2026. Source: Node.js release schedule. P-0060");
    expect(within(shown).getByRole("link", { name: "P-0060" }).getAttribute("href")).toBe("/premises/P-0060");
    expect(within(shown).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Change it", "Rely on it anyway", "Not about this"]);
    // A picture of the form, so nothing in it pretends to be pressed.
    expect(within(shown).queryByRole("button")).toBeNull();
  });

  it("lists the first facts with their answer and source, and counts all of them", async () => {
    await home(some);
    expect(rows()).toHaveLength(6);
    const first = rows()[0]!;
    expect(within(first).getByRole("link", { name: "P-0009" }).getAttribute("href")).toBe("/premises/P-0009");
    expect(first.textContent).toContain("Not since 28 November 2022");
    expect(within(first).getByRole("link", { name: "Heroku changelog" }).getAttribute("href")).toBe(some[0]!.sourceUrl);
    expect(within(first).getByText("Heroku has a free tier").tagName).toBe("S");
    expect(screen.getByRole("link", { name: "See all 8 premises" }).getAttribute("href")).toBe("/premises");
    expect(screen.getByRole("link", { name: "Read the register" }).getAttribute("href")).toBe("/premises");
  });

  it("has no filters while every fact has the same answer: one of them would be empty", async () => {
    await home(some);
    expect(screen.queryByRole("group", { name: "Filter the register" })).toBeNull();
  });

  it("filters by answer once both are published, each list up to six facts", async () => {
    await home([...some, fact(52), fact(53)].sort((a, b) => a.number - b.number));
    const filters = within(screen.getByRole("group", { name: "Filter the register" }));
    expect(filters.getAllByRole("radio").map((radio) => (radio as HTMLInputElement).checked)).toEqual([true, false, false]);
    fireEvent.click(filters.getByRole("radio", { name: "Still true" }));
    expect((filters.getByRole("radio", { name: "Still true" }) as HTMLInputElement).checked).toBe(true);
    expect(shownBy("all")).toHaveLength(6);
    expect(shownBy("holds")).toEqual(["Node 24 gets security fixes", "Node 22 gets security fixes"]);
    expect(shownBy("no-longer")).toHaveLength(6);
    expect(shownBy("no-longer")).not.toContain("Node 24 gets security fixes");
  });

  it("names no fact, number or date that is not published", async () => {
    // Neither Node 20 nor Redis: both have a place of their own on the page.
    const { container } = await home([fact(9), fact(47)]);
    const sections = [...container.querySelectorAll("#writing, #register")].map((section) => section.textContent).join(" ");
    expect(new Set(sections.match(/P-\d{4}/g))).toEqual(new Set(["P-0009", "P-0047"]));
    expect(sections).toContain("Node 18 no longer gets security fixes. It stopped on 30 April 2025.");
    expect(sections).toContain("// Rests on P-0009: Heroku has a free tier.");
    expect(sections).not.toMatch(/Redis|Node 20/);
    for (const link of container.querySelectorAll('a[href^="/premises/"]')) expect(["/premises/P-0009", "/premises/P-0047"]).toContain(link.getAttribute("href"));
  });

  it("stays whole with one fact, and with none that fits the example", async () => {
    await home([fact(70)]);
    expect(screen.getByRole("heading", { name: WRITING })).toBeTruthy();
    expect(screen.queryByText("Example")).toBeNull();
    expect(rows()).toHaveLength(1);
    expect(screen.getByRole("link", { name: "See the register" })).toBeTruthy();
  });

  it("says only what is true in the first release", async () => {
    const { container } = await home(some);
    expect(container.textContent).not.toMatch(/\bwatch|every day|daily|reopen|automatic|thousands|check a repository/i);
  });

  it("enters item by item (FR-39)", async () => {
    await home(some);
    expect(example().querySelector("[data-stagger]")?.children).toHaveLength(2);
    expect(screen.getByRole("table").querySelector("tbody")?.hasAttribute("data-stagger")).toBe(true);
  });
});

describe("the words", () => {
  it("makes the same headline as the notice a decision form shows", () => {
    const ended = files.filter((file) => file.kind === "END_OF_SUPPORT");
    expect(ended.length).toBeGreaterThan(10);
    expect(ended.map((file) => noLonger(file.statement))).toEqual(ended.map((file) => file.notice));
    expect(noLonger("Node 20")).toBeNull();
  });

  it("takes an example only from facts that ended on a known day", () => {
    expect(exampleFrom([fact(47), fact(60)])?.fact.number).toBe(60);
    expect(exampleFrom([fact(47), fact(61)])?.fact.number).toBe(47);
    expect(exampleFrom([fact(60, { answer: "HOLDS", changedOn: null }), fact(31), fact(70)])).toBeNull();
  });

  it("answers in words, with the day", () => {
    expect(today(fact(52))).toBe("Yes, confirmed on 4 January 2027");
    expect(today(fact(31))).toBe("Not since 20 March 2024");
    expect(today(fact(70))).toBe("No, seen on 1 January 2027");
    expect(today(fact(70, { seenOn: null }))).toBe("No");
  });
});
