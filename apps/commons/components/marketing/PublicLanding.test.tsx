import { cleanup, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Nothing is published, as production starts. With published facts: premises/landing.test.tsx.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/server/premises/public", () => ({ premisesLive: async () => false, publishedPremises: async () => [] }));

import Home from "@/app/(marketing)/page";

// The public pages that exist; Home links only to these.
const LANDING_PATHS = new Set(["/", "/login", "/register", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy"]);

describe("Home", () => {
  afterEach(cleanup);

  it("leads with one heading, a way to start and a way to the story", async () => {
    const { container } = render(await Home());
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "It was right at the time." })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Start a workspace" }).map((link) => link.getAttribute("href"))).toEqual(["/register", "/register", "/register"]);
    const how = screen.getByRole("link", { name: "See how it works" }).getAttribute("href")!;
    expect(container.querySelector(how)).toBeTruthy();
  });

  it("dates every reason in the bridge, so none that has ended since reads as true today (FR-21)", async () => {
    // As sent, which is what stays without JavaScript: the bridge, and the fallen one in <noscript>.
    const bridge = renderToString(await Home()).split('id="decision"')[0]!.replace(/<[^>]+>/g, "");
    expect(bridge).toContain("Example, starting on 1 November 2022");
    const claims = bridge.match(/Still true.{0,20}/g)!;
    expect(claims).toHaveLength(9);
    for (const claim of claims) expect(claim).toMatch(/^Still true on 1 (November 2022|January 2027)/);
    expect(bridge).toContain("No longer true since 20 March 2024");
  });

  it("has its sections in order (arch redesign FR-15)", async () => {
    render(await Home());
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "How a decision finds its way back to you",
      "The argument, the answer and the objection, kept together",
      "What did you decide that is no longer true?",
      "Free while Commons is in early access.",
    ]);
  });

  it("tells one story in four dated steps, labelled as an example (FR-17)", async () => {
    const { container } = render(await Home());
    const story = container.querySelector<HTMLElement>("#decision")!;
    expect(within(story).getByText("Example.")).toBeTruthy();
    expect(within(story).getAllByRole("listitem").map((step) => step.querySelector("p")?.textContent)).toEqual(["12 February 2024", "The same day", "20 March 2024", "9 April 2024"]);
    expect(within(story).getAllByRole("heading", { level: 3 })).toHaveLength(4);
  });

  it("lists five features in a grid that enters item by item (FR-39)", async () => {
    const { container } = render(await Home());
    expect([...container.querySelectorAll("#record dt")].map((term) => term.textContent)).toEqual(["Discussions", "Reviews", "Replacements", "Edit history", "Your data"]);
    expect(container.querySelector("#record dl")?.hasAttribute("data-stagger")).toBe(true);
  });

  it("says what we found in public projects, and who was written to, without naming a project (FR-15)", async () => {
    render(await Home());
    const found = screen.getByRole("region", { name: "What did you decide that is no longer true?" });
    expect(within(found).getByText("On 1 January 2027 we checked 20 public projects that write down their decisions. In 5 we found something worth acting on. In 2 of those, a decision relied on software that had already been dropped when it was written.")).toBeTruthy();
    expect(within(found).getByText("That is our own reading. On 1 January 2027 we wrote to four maintainers, about four of the five findings.")).toBeTruthy();
    expect(within(found).getAllByRole("definition").map((total) => total.textContent)).toEqual(["20", "5", "2"]);
    expect(within(found).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/register"]);
  });

  it("shows the real product in both themes, with alt text", async () => {
    const { container } = render(await Home());
    const shots = [...container.querySelectorAll("img")];
    expect(shots.map((img) => /(\w+-(?:light|dark))\.png/.exec(decodeURIComponent(img.getAttribute("src") ?? ""))?.[1])).toEqual(["replaced-light", "replaced-dark"]);
    expect(shots.every((img) => (img.getAttribute("alt") ?? "").length > 20)).toBe(true);
  });

  it("links only to pages that exist", async () => {
    const { container } = render(await Home());
    const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')].map((link) => link.getAttribute("href") ?? "");
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((href) => !LANDING_PATHS.has(href))).toEqual([]);
  });

  it("does not say that Commons watches facts, or speak of a register, before either exists", async () => {
    const text = renderToString(await Home()).replace(/<[^>]+>/g, " ").toLowerCase();
    expect(text).toContain("on the day you choose to look again");
    for (const claim of ["watch", "premise", "register ", "reopen", "check a repository", "thousands"]) expect(text, claim).not.toContain(claim);
  });
});
