import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MotionRoot } from "./MotionRoot";

const lists = (html: string) => {
  const { container } = render(<><main id="main-content" dangerouslySetInnerHTML={{ __html: html }} /><MotionRoot pathname="/" /></>);
  return [...container.querySelectorAll<HTMLElement>("[data-reveal-stagger]")];
};

// How lists that enter one item after another are found (arch redesign TDD,
// "Scroll animation"): never by the class "glass".
describe("MotionRoot", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  });
  afterEach(() => { cleanup(); document.documentElement.className = ""; vi.unstubAllGlobals(); });

  it("finds lists, grids of cards and what asks with data-stagger, and numbers their items up to six", () => {
    const found = lists(`<section>
      <ol id="steps"><li>1</li><li>2</li></ol>
      <div id="cards"><div data-stagger-item></div><div data-stagger-item></div></div>
      <dl id="asked" data-stagger>${"<div></div>".repeat(8)}</dl>
    </section>`);
    expect(found.map((list) => list.id)).toEqual(["steps", "cards", "asked"]);
    expect([...found[2]!.children].map((item) => (item as HTMLElement).style.getPropertyValue("--i"))).toEqual(["0", "1", "2", "3", "4", "5", "5", "5"]);
    expect(document.documentElement.classList.contains("mk-motion")).toBe(true);
  });

  it("does not read the class glass, and leaves alone what says none", () => {
    expect(lists(`<section>
      <div><div class="glass"></div><div class="glass"></div></div>
      <div data-stagger="none"><ol><li>1</li><li>2</li></ol></div>
    </section>`)).toEqual([]);
  });

  it("shows a list that is too tall to ever have 15% of itself on a phone's screen", () => {
    let report: (entries: object[]) => void = () => undefined;
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof report) { report = callback; } observe() {} unobserve() {} disconnect() {} });
    // jsdom puts everything at 0, which counts as in view: move the lists down.
    const below = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 5000, bottom: 11000, height: 6000 } as DOMRect);
    const [list] = lists("<section><ul><li>1</li><li>2</li></ul></section>");
    below.mockRestore();
    expect(list!.classList.contains("is-in")).toBe(false);
    report([{ target: list, intersectionRatio: 0.02, intersectionRect: { height: innerHeight * 0.1 } }]);
    expect(list!.classList.contains("is-in")).toBe(false);
    report([{ target: list, intersectionRatio: 0.05, intersectionRect: { height: innerHeight * 0.4 } }]);
    expect(list!.classList.contains("is-in")).toBe(true);
  });

  it("tags every section, and the blocks of a page that has none", () => {
    lists("<section></section><div><section></section></div>");
    expect(document.querySelectorAll("section[data-reveal]")).toHaveLength(2);
    cleanup();
    lists("<h1></h1><p></p>");
    expect(document.querySelectorAll("main > [data-reveal]")).toHaveLength(2);
  });
});
