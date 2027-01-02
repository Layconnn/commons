// Words shared by the graph and its List tab (signature depth FRD, F10,
// FR-31, FR-32), so neither relies on colour or shape alone.

export type GraphStatus = "PROPOSED" | "DECIDED" | "SUPERSEDED";
export type GraphEdgeType = "DEPENDS_ON" | "CONFLICTS_WITH" | "RELATES_TO" | "REPLACES";

export type GraphNodeData = { id: string; question: string; status: GraphStatus; type: string };
export type GraphEdgeData = { id: string; from: string; to: string; type: GraphEdgeType };

export const STATUS_TEXT: Record<GraphStatus, string> = { PROPOSED: "Proposal", DECIDED: "Decided", SUPERSEDED: "Replaced" };

// The verb between "from" and "to".
export const EDGE_TEXT: Record<GraphEdgeType, string> = {
  DEPENDS_ON: "depends on",
  CONFLICTS_WITH: "conflicts with",
  RELATES_TO: "relates to",
  REPLACES: "replaces",
};

export const EDGE_LEGEND: ReadonlyArray<{ type: GraphEdgeType; label: string }> = [
  { type: "DEPENDS_ON", label: "Depends on" },
  { type: "REPLACES", label: "Replaces" },
  { type: "CONFLICTS_WITH", label: "Conflicts with" },
  { type: "RELATES_TO", label: "Related to" },
];

// Up to two lines of about `width` characters, the second ending in "…"
// when the question is longer. SVG text does not wrap by itself.
export function wrapLabel(text: string, width = 28, lines = 2): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = "";
  let index = 0;
  let cut = false;
  while (index < words.length && out.length < lines) {
    const word = words[index]!;
    const next = line ? `${line} ${word}` : word;
    if (next.length <= width) { line = next; index += 1; continue; }
    if (!line) { line = word.slice(0, width); index += 1; cut = true; }
    out.push(line);
    line = "";
  }
  if (line && out.length < lines) out.push(line);
  if ((index < words.length || cut) && out.length) {
    const last = out[out.length - 1]!;
    out[out.length - 1] = `${last.length >= width ? last.slice(0, width - 1) : last}…`;
  }
  return out;
}
