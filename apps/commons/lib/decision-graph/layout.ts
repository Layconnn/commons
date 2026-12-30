// A small deterministic layered layout for the decision graph (signature
// depth TDD, "Why plain SVG and a layered layout"; FRD FR-31, NFR-3).
//
// 1. Rank by longest path over DEPENDS_ON and REPLACES: what a decision
//    depends on or replaces sits in a column to its left. Loops are refused on
//    write, but the layout still breaks any it is given.
// 2. Order each column by the barycentre of its neighbours in the column
//    before it, then the column after it (two sweeps).
// 3. Place on a grid, columns centred on the tallest. Decisions without any
//    link go in a grid below, so 300 loose decisions don't make one column.
// 4. Draw ranked edges as S-curves from left to right and RELATES_TO and
//    CONFLICTS_WITH (or edges within a column) as arcs.
//
// The same input always gives the same picture: every tie breaks on id.

export type LayoutEdgeType = "DEPENDS_ON" | "CONFLICTS_WITH" | "RELATES_TO" | "REPLACES";

export type LayoutNodeInput = { id: string };
// "from depends on to", "from replaces to": `to` is drawn left of `from`.
export type LayoutEdgeInput = { id: string; from: string; to: string; type: LayoutEdgeType };

export type PlacedNode = { id: string; x: number; y: number; rank: number; order: number; linked: boolean };
export type PlacedEdge = LayoutEdgeInput & { path: string; ranked: boolean };

export type GraphLayout = {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  width: number;
  height: number;
  ranks: number;
};

export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 64;
const GAP_X = 96;
const GAP_Y = 28;
const PADDING = 32;
// Space between the layered part and the grid of decisions without links.
const SECTION_GAP = 72;

const RANKED: ReadonlySet<LayoutEdgeType> = new Set(["DEPENDS_ON", "REPLACES"]);

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Longest-path ranks (Kahn's algorithm). When only a loop is left, the
// lowest id in it starts a column and its remaining incoming edges are ignored.
function rankNodes(ids: string[], edges: LayoutEdgeInput[]) {
  const before = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  const after = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  for (const edge of edges) {
    if (!RANKED.has(edge.type) || edge.from === edge.to) continue;
    // `to` comes first.
    before.get(edge.from)!.add(edge.to);
    after.get(edge.to)!.add(edge.from);
  }
  const rank = new Map<string, number>();
  const waiting = new Map<string, number>(ids.map((id) => [id, before.get(id)!.size]));
  const remaining = new Set(ids);
  const ready = ids.filter((id) => waiting.get(id) === 0);
  while (remaining.size) {
    if (!ready.length) {
      // A loop: start from its lowest id.
      const start = [...remaining].sort(byId)[0]!;
      ready.push(start);
      waiting.set(start, 0);
    }
    ready.sort(byId);
    const id = ready.shift()!;
    if (!remaining.has(id)) continue;
    remaining.delete(id);
    let value = 0;
    for (const prior of before.get(id)!) if (rank.has(prior)) value = Math.max(value, rank.get(prior)! + 1);
    rank.set(id, value);
    for (const next of after.get(id)!) {
      if (!remaining.has(next)) continue;
      const left = waiting.get(next)! - 1;
      waiting.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
  return rank;
}

// Orders columns by the mean position of each node's neighbours in the
// column beside it; nodes without such neighbours keep their place.
function orderColumns(columns: string[][], neighbours: Map<string, Set<string>>, rank: Map<string, number>) {
  const position = new Map<string, number>();
  const remember = (column: string[]) => column.forEach((id, index) => position.set(id, index));
  columns.forEach(remember);
  const sweep = (index: number, side: number) => {
    const column = columns[index]!;
    const keyed = column.map((id) => {
      const near = [...(neighbours.get(id) ?? [])].filter((other) => rank.get(other) === index + side);
      const centre = near.length ? near.reduce((sum, other) => sum + position.get(other)!, 0) / near.length : position.get(id)!;
      return { id, centre, was: position.get(id)! };
    });
    keyed.sort((a, b) => a.centre - b.centre || a.was - b.was || byId(a.id, b.id));
    columns[index] = keyed.map((item) => item.id);
    remember(columns[index]!);
  };
  for (let index = 1; index < columns.length; index += 1) sweep(index, -1);
  for (let index = columns.length - 2; index >= 0; index -= 1) sweep(index, 1);
}

function edgePath(from: PlacedNode, to: PlacedNode): { path: string; ranked: boolean } {
  const fromMid = from.y + NODE_HEIGHT / 2;
  const toMid = to.y + NODE_HEIGHT / 2;
  if (from.rank !== to.rank && from.linked && to.linked) {
    // From the right side of the left node to the left side of the right one.
    const [left, right] = from.x < to.x ? [from, to] : [to, from];
    const startX = left.x + NODE_WIDTH;
    const startY = left === from ? fromMid : toMid;
    const endX = right.x;
    const endY = right === from ? fromMid : toMid;
    const bend = (endX - startX) / 2;
    const path = left === to
      ? `M ${endX} ${endY} C ${endX - bend} ${endY}, ${startX + bend} ${startY}, ${startX} ${startY}`
      : `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`;
    return { path, ranked: true };
  }
  // Same column: an arc out to the right and back.
  const x = Math.max(from.x, to.x) + NODE_WIDTH;
  const reach = Math.min(GAP_X * 0.8, 24 + Math.abs(fromMid - toMid) / 4);
  return { path: `M ${x} ${fromMid} C ${x + reach} ${fromMid}, ${x + reach} ${toMid}, ${x} ${toMid}`, ranked: false };
}

export function layoutGraph(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): GraphLayout {
  const ids = [...new Set(nodes.map((node) => node.id))].sort(byId);
  const known = new Set(ids);
  const usable = edges
    .filter((edge) => known.has(edge.from) && known.has(edge.to) && edge.from !== edge.to)
    .sort((a, b) => byId(a.id, b.id));
  const neighbours = new Map<string, Set<string>>();
  for (const edge of usable) {
    if (!neighbours.has(edge.from)) neighbours.set(edge.from, new Set());
    if (!neighbours.has(edge.to)) neighbours.set(edge.to, new Set());
    neighbours.get(edge.from)!.add(edge.to);
    neighbours.get(edge.to)!.add(edge.from);
  }
  const linkedIds = ids.filter((id) => neighbours.has(id));
  const looseIds = ids.filter((id) => !neighbours.has(id));

  const rank = rankNodes(linkedIds, usable);
  const ranks = linkedIds.length ? Math.max(...linkedIds.map((id) => rank.get(id)!)) + 1 : 0;
  const columns: string[][] = Array.from({ length: ranks }, () => []);
  for (const id of linkedIds) columns[rank.get(id)!]!.push(id);
  orderColumns(columns, neighbours, rank);

  const tallest = Math.max(0, ...columns.map((column) => column.length));
  const rowHeight = NODE_HEIGHT + GAP_Y;
  const columnWidth = NODE_WIDTH + GAP_X;
  const placed = new Map<string, PlacedNode>();
  columns.forEach((column, columnIndex) => {
    const offset = ((tallest - column.length) * rowHeight) / 2;
    column.forEach((id, order) => {
      placed.set(id, { id, x: PADDING + columnIndex * columnWidth, y: PADDING + offset + order * rowHeight, rank: columnIndex, order, linked: true });
    });
  });

  const layeredHeight = tallest ? tallest * rowHeight - GAP_Y : 0;
  const gridTop = PADDING + layeredHeight + (tallest && looseIds.length ? SECTION_GAP : 0);
  // At least as wide as the layered part, and roughly square on its own.
  const gridColumns = looseIds.length ? Math.max(ranks, Math.ceil(Math.sqrt(looseIds.length * 1.6))) : 0;
  looseIds.forEach((id, index) => {
    const column = index % gridColumns;
    const row = Math.floor(index / gridColumns);
    placed.set(id, { id, x: PADDING + column * columnWidth, y: gridTop + row * rowHeight, rank: column, order: row, linked: false });
  });

  const usedColumns = Math.max(ranks, Math.min(gridColumns, looseIds.length));
  const gridRows = gridColumns ? Math.ceil(looseIds.length / gridColumns) : 0;
  const width = usedColumns ? PADDING * 2 + usedColumns * columnWidth - GAP_X : PADDING * 2;
  const height = gridRows ? gridTop + gridRows * rowHeight - GAP_Y + PADDING : PADDING * 2 + layeredHeight;

  const placedEdges = usable.map((edge) => ({ ...edge, ...edgePath(placed.get(edge.from)!, placed.get(edge.to)!) }));
  return {
    nodes: ids.map((id) => placed.get(id)!),
    edges: placedEdges,
    width,
    height,
    ranks,
  };
}
