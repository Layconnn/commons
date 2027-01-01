import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { SpanBridge, Viaduct } from "@/components/arches";
import { Closing, PageHero } from "./PublicPage";

// What every public page is built from (arch redesign FRD, FR-20).
describe("the parts of a public page", () => {
  afterEach(cleanup);

  it("has a hero with one title, read whole, that stands on a silent bridge", () => {
    const { container } = render(<PageHero title="Your record, protected." phrases={["Your record,", "protected."]}><p>Why.</p></PageHero>);
    expect(screen.getByRole("heading", { level: 1, name: "Your record, protected." })).toBeTruthy();
    expect(container.querySelector("[data-band] pattern")?.closest('[aria-hidden="true"]')).toBeTruthy();
  });

  it("leaves the bridge out when asked", () => {
    const { container } = render(<PageHero title="Terms of use" phrases={["Terms", "of use"]} foot={null}><p>Rules.</p></PageHero>);
    expect(container.querySelector("pattern")).toBeNull();
  });

  it("ends in a closing call that the footer can find", () => {
    const { container } = render(<Closing title="Start."><a href="/register">Go</a></Closing>);
    expect(container.querySelector("[data-closing]")?.textContent).toContain("Start.");
  });

  it("gives two bridges on a page their own patterns", () => {
    const { container } = render(<><Viaduct /><Viaduct /></>);
    const ids = [...container.querySelectorAll("[id]")].map((element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("draws what is built in stone and what is planned in dashes", () => {
    const { container } = render(<SpanBridge spans={[{ name: "H1", built: true }, { name: "H2", built: true }, { name: "H3", built: false }]} />);
    expect([...container.querySelectorAll("text")].map((name) => name.textContent)).toEqual(["H1", "H2", "H3"]);
    expect(container.querySelectorAll('[class*="planned"]')).toHaveLength(1);
  });
});
