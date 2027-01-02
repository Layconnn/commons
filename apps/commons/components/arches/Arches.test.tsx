import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { Arches, HeroArches, type Pier, type Reason } from ".";

afterEach(cleanup);

const reasons = (count: number, failed: number[] = []): Reason[] => Array.from({ length: count }, (_, index) => ({
  id: `r${index}`,
  text: `Reason ${index + 1}`,
  state: failed.includes(index) ? "GAVE_WAY" : "HOLDS",
  detail: `Checked on day ${index + 1}`,
}));
const bridge = (piers: Reason[]) => <Arches title="Sessions live in Redis" piers={piers} />;
const names = (list: HTMLElement) => within(list).getAllByRole("button").map((button) => button.textContent);

describe("Arches", () => {
  it.each([1, 2, 3, 4, 5, 7, 10])("names a list of %i reasons, in order, each with its state", (count) => {
    render(bridge(reasons(count, [0])));
    const list = screen.getByRole("list", { name: "What this rests on" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(count);
    expect(names(list)).toEqual(Array.from({ length: count }, (_, index) => `Reason ${index + 1} ${index ? "Marked as holding" : "No longer true"}`));
  });

  it("says when nothing is written down, with the action it was given", () => {
    render(<Arches title="Sessions live in Redis" piers={[]} empty={<button>Add a reason</button>} />);
    expect(screen.getByText("Nothing written down yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a reason" })).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("says nothing on load, then shows the selected reason in full", () => {
    const text = "x".repeat(500);
    render(bridge([{ id: "long", text, state: "GAVE_WAY", premise: { number: 31 }, detail: "Checked daily" }, ...reasons(1)]));
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    const pier = screen.getByRole("button", { name: /^x{500} No longer true$/ });
    fireEvent.click(pier);
    expect(pier.getAttribute("aria-pressed")).toBe("true");
    expect(status.textContent).toBe(`${text}. No longer true.Public premise P-0031Checked daily`);
    fireEvent.click(screen.getByRole("button", { name: /Reason 1/ }));
    expect(pier.getAttribute("aria-pressed")).toBe("false");
    expect(status.textContent).toContain("Checked on day 1");
    fireEvent.click(screen.getByRole("button", { name: /Reason 1/ }));
    expect(status.textContent).toBe("");
  });

  it("drops a pier that fails while the page is open and announces it once", () => {
    const view = render(bridge(reasons(3)));
    const pier = screen.getByRole("button", { name: /Reason 2/ });
    view.rerender(bridge(reasons(3, [1])));
    // The same element, so its style moves instead of appearing moved.
    expect(screen.getByRole("button", { name: "Reason 2 No longer true" })).toBe(pier);
    const notice = screen.getByText("“Reason 2” is no longer true.");
    view.rerender(bridge(reasons(3, [1])));
    expect(screen.getByText("“Reason 2” is no longer true.")).toBe(notice);
    view.rerender(bridge(reasons(3)));
    expect(screen.getByRole("status").textContent).toBe("“Reason 2” is marked as holding again.");
    view.rerender(bridge(reasons(3, [0, 2])));
    expect(screen.getByRole("status").textContent).toBe("2 reasons are no longer true.");
  });

  it("keeps what the reader selected when another reason fails, and says a selected one only once", () => {
    const view = render(bridge(reasons(3)));
    fireEvent.click(screen.getByRole("button", { name: /Reason 1/ }));
    view.rerender(bridge(reasons(3, [1])));
    expect(screen.getByRole("status").textContent).toBe("“Reason 2” is no longer true.Reason 1. Marked as holding.Checked on day 1");
    view.rerender(bridge(reasons(3, [0, 1])));
    expect(screen.getByRole("status").textContent).toContain("Reason 1. No longer true.");
    expect(screen.queryByText("“Reason 1” is no longer true.")).toBeNull();
  });

  it("does not announce a reason that arrives already failed, or one that leaves", () => {
    const view = render(bridge(reasons(1)));
    view.rerender(bridge(reasons(2, [1])));
    fireEvent.click(screen.getByRole("button", { name: /Reason 2/ }));
    view.rerender(bridge(reasons(1)));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("is complete in the first HTML", () => {
    const html = renderToString(bridge(reasons(10, [3])));
    expect(html).toContain("Reason 10");
    expect(html).toContain("No longer true");
  });

  it("keeps two bridges' patterns apart", () => {
    const { container } = render(<>{bridge(reasons(2))}{bridge(reasons(2))}</>);
    const ids = [...container.querySelectorAll("pattern")].map((pattern) => pattern.id);
    expect(new Set(ids).size).toBe(4);
    const used = [...container.querySelectorAll("[fill^='url']")].map((shape) => shape.getAttribute("fill")!.slice(5, -1));
    expect(used.every((id) => ids.includes(id))).toBe(true);
  });
});

describe("HeroArches", () => {
  const piers: Pier[] = [
    { id: "node", text: "Node 18 gets security fixes", state: "HOLDS" },
    { id: "redis", text: "Redis is BSD licensed", state: "GAVE_WAY", note: "Since 20 March 2024" },
    { id: "postgres", text: "PostgreSQL is open source", state: "HOLDS" },
  ];

  it("gives each pier its state and the decisions above it, and leaves the state to the page", () => {
    const onPress = vi.fn();
    render(<HeroArches piers={piers} decisions={["Sessions live in Redis", "Terraform runs our cache"]} onPress={onPress} status="Select a pier." />);
    expect(screen.getByRole("status").textContent).toBe("Select a pier.");
    const redis = screen.getByRole("button", { name: "Redis is BSD licensed No longer true Since 20 March 2024" });
    expect(redis.getAttribute("aria-pressed")).toBe("true");
    expect(document.getElementById(redis.getAttribute("aria-describedby")!)!.textContent).toBe("Holds up “Sessions live in Redis” and “Terraform runs our cache”");
    fireEvent.click(redis);
    expect(onPress).toHaveBeenCalledWith("redis");
    expect(redis.getAttribute("aria-pressed")).toBe("true");
  });
});
