import { describe, expect, it } from "vitest";

import { layoutGraph, NODE_WIDTH, type LayoutEdgeInput } from "./layout";

const nodes = (...ids: string[]) => ids.map((id) => ({ id }));
const edge = (from: string, to: string, type: LayoutEdgeInput["type"] = "DEPENDS_ON"): LayoutEdgeInput => ({ id: `${from}-${type}-${to}`, from, to, type });
const at = (layout: ReturnType<typeof layoutGraph>, id: string) => layout.nodes.find((node) => node.id === id)!;

describe("layoutGraph (signature depth FR-31, NFR-3)", () => {
  it("puts what a decision depends on or replaces in a column to its left", () => {
    // c depends on b, b depends on a; d replaces c.
    const layout = layoutGraph(nodes("a", "b", "c", "d"), [edge("c", "b"), edge("b", "a"), edge("d", "c", "REPLACES")]);
    expect(["a", "b", "c", "d"].map((id) => at(layout, id).rank)).toEqual([0, 1, 2, 3]);
    expect(at(layout, "a").x).toBeLessThan(at(layout, "b").x);
    expect(layout.ranks).toBe(4);
  });

  it("ranks by the longest path, not the shortest", () => {
    // d depends on a directly and through b and c.
    const layout = layoutGraph(nodes("a", "b", "c", "d"), [edge("d", "a"), edge("d", "c"), edge("c", "b"), edge("b", "a")]);
    expect(at(layout, "d").rank).toBe(3);
  });

  it("does not rank by RELATES_TO or CONFLICTS_WITH, and draws them as edges", () => {
    const layout = layoutGraph(nodes("a", "b", "c"), [edge("a", "b", "RELATES_TO"), edge("b", "c", "CONFLICTS_WITH")]);
    expect(layout.nodes.map((node) => node.rank)).toEqual([0, 0, 0]);
    expect(layout.edges).toHaveLength(2);
    for (const placed of layout.edges) expect(placed.path).toMatch(/^M [\d.]+ [\d.]+ C /);
  });

  it("gives the same picture for the same data in any order", () => {
    const ids = ["k", "b", "x", "a", "m", "q"];
    const links = [edge("k", "a"), edge("x", "a"), edge("m", "k"), edge("q", "x", "REPLACES"), edge("b", "m", "RELATES_TO")];
    const first = layoutGraph(nodes(...ids), links);
    const second = layoutGraph(nodes(...[...ids].reverse()), [...links].reverse());
    expect(second).toEqual(first);
  });

  it("keeps each column ordered by its neighbours, so edges cross less", () => {
    // Two chains: a <- c and b <- d. The second column follows the first.
    const layout = layoutGraph(nodes("a", "b", "c", "d"), [edge("d", "b"), edge("c", "a")]);
    expect(at(layout, "c").order).toBe(at(layout, "a").order);
    expect(at(layout, "d").order).toBe(at(layout, "b").order);
  });

  it("survives a loop it is given and still places every node", () => {
    const layout = layoutGraph(nodes("a", "b", "c"), [edge("a", "b"), edge("b", "c"), edge("c", "a")]);
    expect(layout.nodes).toHaveLength(3);
    expect(new Set(layout.nodes.map((node) => node.rank)).size).toBe(3);
  });

  it("puts decisions without links in a grid below the linked ones", () => {
    const loose = Array.from({ length: 10 }, (_, index) => `z${index}`);
    const layout = layoutGraph(nodes("a", "b", ...loose), [edge("b", "a")]);
    const linkedBottom = Math.max(at(layout, "a").y, at(layout, "b").y);
    for (const id of loose) {
      expect(at(layout, id).linked).toBe(false);
      expect(at(layout, id).y).toBeGreaterThan(linkedBottom);
    }
    // Several columns, not one tall one.
    expect(new Set(loose.map((id) => at(layout, id).x)).size).toBeGreaterThan(2);
    expect(layout.width).toBeGreaterThanOrEqual(Math.max(...layout.nodes.map((node) => node.x)) + NODE_WIDTH);
  });

  it("ignores edges to nodes it was not given and edges to the same node", () => {
    const layout = layoutGraph(nodes("a", "b"), [edge("a", "missing"), edge("a", "a"), edge("b", "a")]);
    expect(layout.edges.map((placed) => placed.id)).toEqual(["b-DEPENDS_ON-a"]);
  });

  it("handles an empty graph", () => {
    const layout = layoutGraph([], []);
    expect(layout).toMatchObject({ nodes: [], edges: [], ranks: 0 });
    expect(layout.width).toBeGreaterThan(0);
  });

  it("lays out 300 nodes and 600 links in under 100 ms", () => {
    const ids = Array.from({ length: 300 }, (_, index) => `n${String(index).padStart(3, "0")}`);
    const links: LayoutEdgeInput[] = [];
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let index = 0; links.length < 600; index += 1) {
      const a = Math.floor(random() * 300), b = Math.floor(random() * 300);
      if (a === b) continue;
      // Edges point from a higher index to a lower one, so there is no loop.
      const [from, to] = a > b ? [ids[a]!, ids[b]!] : [ids[b]!, ids[a]!];
      links.push({ id: `e${index}`, from, to, type: index % 3 === 0 ? "RELATES_TO" : "DEPENDS_ON" });
    }
    layoutGraph(nodes(...ids), links);
    const started = performance.now();
    const layout = layoutGraph(nodes(...ids), links);
    expect(performance.now() - started).toBeLessThan(100);
    expect(layout.nodes).toHaveLength(300);
  });
});
