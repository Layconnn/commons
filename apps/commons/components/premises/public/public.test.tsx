import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PublicPremise } from "@repo/validators/premise";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), fetch: vi.fn(), link: vi.fn(), targets: {} as Record<string, unknown>, asked: [] as unknown[], premises: [] as unknown[] }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: mocks.push }),
  notFound: () => { throw new Error("NOT_FOUND"); },
  permanentRedirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ decision: { getById: { fetch: mocks.fetch } } }),
    premise: { useTargets: { useInfiniteQuery: (input: unknown) => { mocks.asked.push(input); return mocks.targets; } } },
    decision: { linkPremise: { useMutation: () => ({ mutateAsync: mocks.link }) } },
  },
}));
// Published premises only, as the service gives them.
vi.mock("@/server/premises/public", () => ({
  findPremise: async (number: number) => (mocks.premises as PublicPremise[]).find((premise) => premise.number === number) ?? null,
  publishedPremises: async () => mocks.premises,
  premisesLive: async () => mocks.premises.length > 0,
  searchFacts: async () => ({ items: mocks.premises, total: mocks.premises.length, nextCursor: null }),
}));

import PremiseRoute, { generateMetadata as premiseMetadata } from "@/app/(marketing)/premises/[number]/page";
import PremisesRoute, { generateMetadata as registerMetadata } from "@/app/(marketing)/premises/page";
import sitemap from "@/app/sitemap";

import { CiteIt } from "./CiteIt";
import { KeepCurrent, REFRESH_MS } from "./KeepCurrent";
import { PremisePage } from "./PremisePage";
import { registerHref, RegisterPage } from "./RegisterPage";
import { UseInDecision } from "./UseInDecision";

const redis: PublicPremise = {
  number: 31, statement: "Redis is BSD licensed", answer: "NO_LONGER", kind: "LICENSE", changedOn: new Date("2024-03-20"), seenOn: null,
  sourceUrl: "https://redis.io/blog/licensing/", sourceName: "Redis", confirmedOn: new Date("2027-01-04T09:00:00Z"),
  why: "Teams could host it freely.", holdsWhen: "Version 7.2 and earlier keep the license.", ifYouReliedOnIt: "Check which version you run.", instead: "Valkey",
  checkKind: null, until: null, lastCheckedAt: null, findingSince: null,
  history: [
    { on: "2024-03-20", text: "Redis moves to RSALv2 and SSPLv1.", sourceUrl: "https://redis.io/blog/licensing/", answer: "NO_LONGER", corrected: null },
    { on: "2025-12", text: "The BSD license is back.", sourceUrl: "https://www.example.com/a", answer: "HOLDS", corrected: { on: new Date("2027-01-05"), reason: "It was a different license." } },
  ],
};
const tslint: PublicPremise = { ...redis, number: 70, statement: "TSLint is maintained", kind: "RETIRED", changedOn: null, seenOn: "2027-01-01", sourceName: "npm registry", instead: null, holdsWhen: null, history: [redis.history[0]!] };
const page = (items: PublicPremise[], rest = {}) => ({ items, total: items.length, nextCursor: null, ...rest });
const text = (element: React.ReactElement) => renderToString(element).replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ");

// What only the second release may say (daily checks and reopening).
const NOT_YET = [/\bwatch/i, /every day|daily/i, /reopen/i, /last checked/i, /be told/i, /notif/i, /automatic/i];
const expectTrueToday = (shown: string) => { for (const claim of NOT_YET) expect(shown).not.toMatch(claim); };

beforeEach(() => { mocks.premises = [redis, tslint]; mocks.asked = []; });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

describe("the register (FR-2)", () => {
  it("lists number, statement, answer in words, source and the day a person confirmed it", () => {
    render(<RegisterPage page={page([redis, tslint])} total={2} onlyGone view={{ query: "" }} />);
    expect(screen.getByRole("heading", { level: 1, name: "Public Premises" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "2 facts published" })).toBeTruthy();
    const row = screen.getByRole("link", { name: "Redis is BSD licensed" }).closest("tr")!;
    expect(screen.getByRole("link", { name: "Redis is BSD licensed" }).getAttribute("href")).toBe("/premises/P-0031");
    expect(row.textContent).toContain("P-0031");
    expect(row.textContent).toContain("No longer true since 20 March 2024.");
    expect(screen.getByRole("columnheader", { name: "Confirmed by a person" })).toBeTruthy();
    expect(row.textContent).toContain("4 January 2027");
    expect(within(row).getByRole("link", { name: "Cite P-0031" }).getAttribute("href")).toBe("/premises/P-0031#cite-title");
    expect(within(row).getByRole("link", { name: "Redis" }).getAttribute("href")).toBe("https://redis.io/blog/licensing/");
    expect(screen.getByText("No longer true, seen on 1 January 2027.")).toBeTruthy();
    expect(screen.getByText(/every fact here is one that stopped being true/)).toBeTruthy();
  });

  it("keeps the search and the filter in the address", () => {
    expect(registerHref({ query: "" })).toBe("/premises");
    expect(registerHref({ query: "node 20", answer: "NO_LONGER", after: 60 })).toBe("/premises?q=node+20&answer=no-longer&after=60");
    const { container } = render(<RegisterPage page={page([redis], { nextCursor: 31 })} total={2} onlyGone view={{ query: "redis", answer: "NO_LONGER" }} />);
    const form = container.querySelector("form")!;
    expect(form.getAttribute("action")).toBe("/premises");
    expect(new FormData(form).get("q")).toBe("redis");
    expect(new FormData(form).get("answer")).toBe("no-longer");
    const filters = within(screen.getByRole("navigation", { name: "Filter by answer" }));
    expect(filters.getByRole("link", { name: "No longer true" }).getAttribute("aria-current")).toBe("true");
    expect(filters.getByRole("link", { name: "Still true" }).getAttribute("href")).toBe("/premises?q=redis&answer=holds");
    expect(screen.getByRole("link", { name: "Next facts" }).getAttribute("href")).toBe("/premises?q=redis&answer=no-longer&after=31");
    expect(screen.getByRole("status").textContent).toBe("1 of 2 facts match.");
  });

  it("says so when nothing matches, and offers every fact", () => {
    render(<RegisterPage page={page([])} total={2} onlyGone view={{ query: "zzz" }} />);
    expect(screen.getByRole("status").textContent).toBe("No published fact matches.");
    expect(screen.getByRole("link", { name: "Show every fact" }).getAttribute("href")).toBe("/premises");
  });

  it("with nothing published is honest, useful and not listed by search engines", async () => {
    mocks.premises = [];
    const { container } = render(await PremisesRoute({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { level: 2, name: "The first premises are being checked" })).toBeTruthy();
    expect(screen.getByText(/Nothing is published yet/)).toBeTruthy();
    expect(screen.queryByRole("search")).toBeNull();
    expect(container.querySelector('script[type="application/ld+json"]')).toBeNull();
    // No number and no count: either would speak of a draft.
    expect(container.textContent).not.toMatch(/P-\d|\d+ facts?|draft/i);
    expect(screen.getByRole("heading", { name: "How a fact gets here" })).toBeTruthy();
    expect((await registerMetadata()).robots).toEqual({ index: false });
    expect((await sitemap()).some((entry) => entry.url.includes("premises"))).toBe(false);
  });
});

describe("one premise (FR-3 to FR-9)", () => {
  it("shows the answer, the reasons, the history with sources, and how to cite and correct it, without JavaScript", () => {
    document.body.innerHTML = renderToString(<PremisePage premise={redis} site="https://commons.test" />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("No longer true: Redis is BSD licensed");
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Why it matters", "What changed", "When it still holds", "If you relied on it", "Do you rely on this?", "Cite it", "How it is checked",
    ]);
    const shown = document.body.textContent!;
    for (const part of ["Premise P-0031", "No longer true since 20 March 2024.", "Last confirmed by a person on 4 January 2027.", redis.why, redis.holdsWhen!, redis.ifYouReliedOnIt, "The project suggests Valkey."]) expect(shown).toContain(part);
    const [first, second] = within(document.querySelector("ol")!).getAllByRole("listitem");
    expect(first!.textContent).toBe("20 March 2024Redis moves to RSALv2 and SSPLv1. Source: redis.io");
    expect(second!.textContent).toContain("December 2025Corrected on 5 January 2027: It was a different license. The entry below was wrong.");
    expect(second!.querySelector("s")?.textContent).toBe("The BSD license is back.");
    expect(document.querySelector("pre")!.textContent).toBe("while P-0031 holds\nhttps://commons.test/premises/P-0031");
    expect(screen.getByRole("link", { name: "Use in a decision" }).getAttribute("href")).toBe("/premises/use?premise=P-0031");
    const suggest = new URL(screen.getByRole("link", { name: "Suggest a correction" }).getAttribute("href")!);
    expect(suggest.origin + suggest.pathname).toBe("https://github.com/Layconnn/commons/issues/new");
    expect([...suggest.searchParams.keys()]).toEqual(["title", "body"]);
    expect(suggest.searchParams.get("title")).toContain("P-0031");
    document.body.innerHTML = "";
  });

  it("says from when each answer counts once there is more than one", () => {
    const again = { ...redis.history[1]!, corrected: null };
    render(<PremisePage premise={{ ...redis, history: [redis.history[0]!, again] }} site="https://commons.test" />);
    expect(screen.getAllByRole("listitem").map((entry) => /(No longer|Still) true from then\./.exec(entry.textContent!)?.[0])).toEqual(["No longer true from then.", "Still true from then."]);
  });

  it("credits the data's license on both pages", () => {
    for (const element of [<PremisePage key="a" premise={redis} site="https://commons.test" />, <RegisterPage key="b" page={page([])} total={0} onlyGone view={{ query: "" }} />]) {
      const { container, unmount } = render(element);
      expect(container.querySelector('a[rel~="license"]')?.getAttribute("href")).toBe("https://creativecommons.org/licenses/by/4.0/");
      expect(container.textContent).toContain("“Public Premises by Commons, CC BY 4.0”");
      unmount();
    }
  });

  it("claims nothing that the first release does not do", () => {
    expectTrueToday(text(<PremisePage premise={redis} site="https://commons.test" />));
    expectTrueToday(text(<RegisterPage page={page([redis, tslint])} total={2} onlyGone view={{ query: "" }} />));
    expectTrueToday(text(<RegisterPage page={page([])} total={0} onlyGone view={{ query: "" }} />));
  });

  it("gives a draft, an unused number and a word the same 404, and redirects other spellings of a published one", async () => {
    const open = (number: string) => PremiseRoute({ params: Promise.resolve({ number }) }).then(() => "OK", (error: Error) => error.message);
    const title = (number: string) => premiseMetadata({ params: Promise.resolve({ number }) }).then((data) => String(data.title), (error: Error) => error.message);
    expect(await open("P-0031")).toBe("OK");
    for (const spelling of ["31", "p-31", "P-31", "p-0031", "0031"]) expect(await open(spelling), spelling).toBe("REDIRECT /premises/P-0031");
    for (const missing of ["60", "P-0060", "P-9999", "check", "0", "P-0031x", "-31"]) {
      expect(await open(missing), missing).toBe("NOT_FOUND");
      expect(await title(missing), missing).toBe("NOT_FOUND");
    }
  });

  it("says the answer in the title, the description and the structured data", async () => {
    const data = await premiseMetadata({ params: Promise.resolve({ number: "P-0031" }) });
    expect(data.title).toBe("P-0031, no longer true: Redis is BSD licensed | Commons");
    expect(data.description).toMatch(/^No longer true since 20 March 2024\./);
    expect(data.alternates?.canonical).toBe("/premises/P-0031");
    mocks.premises = [{ ...redis, statement: "</script><b>" }];
    const { container } = render(await PremiseRoute({ params: Promise.resolve({ number: "P-0031" }) }));
    const script = container.querySelector('script[type="application/ld+json"]')!;
    expect(script.innerHTML).not.toContain("<");
    const [webPage] = JSON.parse(script.innerHTML)["@graph"];
    expect(webPage).toMatchObject({ "@type": "WebPage", identifier: "P-0031", dateModified: "2027-01-04", license: "https://creativecommons.org/licenses/by/4.0/", citation: ["https://redis.io/blog/licensing/", "https://www.example.com/a"] });
    expect(webPage.description).toContain("No longer true since 20 March 2024.");
  });

  it("lists published premises in the sitemap, with the day each was confirmed", async () => {
    const entries = (await sitemap()).filter((entry) => entry.url.includes("/premises"));
    expect(entries.map((entry) => new URL(entry.url).pathname)).toEqual(["/premises", "/premises/P-0031", "/premises/P-0070"]);
    expect(entries[1]!.lastModified).toEqual(redis.confirmedOn);
  });
});

describe("Cite it (FR-6)", () => {
  const withClipboard = (writeText: () => Promise<void>) => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

  it("copies the text", async () => {
    const write = vi.fn(async () => undefined);
    withClipboard(write);
    render(<CiteIt text="while P-0031 holds" site="https://commons.example" path="/premises/P-0031" />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy" })); });
    expect(write).toHaveBeenCalledWith("while P-0031 holds\nhttps://commons.example/premises/P-0031");
    expect(screen.getByRole("status").textContent).toBe("Copied.");
  });

  it("selects it when the clipboard is refused", async () => {
    withClipboard(async () => { throw new Error("denied"); });
    render(<CiteIt text="while P-0031 holds" site="https://commons.example" path="/premises/P-0031" />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy" })); });
    expect(window.getSelection()?.toString()).toBe("while P-0031 holds\nhttps://commons.example/premises/P-0031");
    expect(screen.getByRole("status").textContent).toContain("The text is selected");
  });
});

it("an open page asks again every minute while it can be seen (NFR-2)", () => {
  vi.useFakeTimers();
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const { unmount } = render(<KeepCurrent />);
  vi.advanceTimersByTime(REFRESH_MS);
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  visible.mockReturnValue("hidden");
  vi.advanceTimersByTime(REFRESH_MS * 5);
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  visible.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(mocks.refresh).toHaveBeenCalledTimes(2);
  unmount();
  vi.advanceTimersByTime(REFRESH_MS * 2);
  expect(mocks.refresh).toHaveBeenCalledTimes(2);
});

describe("Use in a decision (FR-7)", () => {
  const fact = { number: 31, statement: "Redis is BSD licensed", answer: "NO_LONGER" as const, standing: "No longer true since 20 March 2024." };
  const item = { workspaceId: "w1", workspaceName: "Acme", decisionId: "d1", question: "Where do sessions live?", status: "DECIDED" as const };

  it("adds the fact to the chosen decision, at its version now, and opens it", async () => {
    mocks.targets = { data: { pages: [{ items: [item], nextCursor: null }] } };
    mocks.fetch.mockResolvedValue({ version: 7 });
    mocks.link.mockResolvedValue({ version: 8 });
    render(<UseInDecision fact={fact} />);
    expect(screen.getByText("Decided in Acme")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add as a reason: Where do sessions live?" })); });
    expect(mocks.link).toHaveBeenCalledWith({ workspaceId: "w1", decisionId: "d1", expectedVersion: 7, number: 31, text: "Redis is BSD licensed", reopen: false });
    expect(mocks.push).toHaveBeenCalledWith("/workspace/w1/decisions/d1");
    expectTrueToday(document.body.textContent!);
  });

  it("says why when it was not added, and lets the person try again", async () => {
    mocks.targets = { data: { pages: [{ items: [item], nextCursor: null }] } };
    mocks.fetch.mockResolvedValue({ version: 7 });
    mocks.link.mockRejectedValue(new Error("Each premise can be linked once."));
    render(<UseInDecision fact={fact} />);
    const add = screen.getByRole<HTMLButtonElement>("button", { name: /^Add/ });
    await act(async () => { fireEvent.click(add); });
    expect(screen.getByRole("alert").textContent).toContain("Each premise can be linked once.");
    expect(add.disabled).toBe(false);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("explains an empty list", () => {
    mocks.targets = { data: { pages: [{ items: [], nextCursor: null }] } };
    render(<UseInDecision fact={fact} />);
    expect(screen.getByText("You have no open decisions")).toBeTruthy();
  });
});
