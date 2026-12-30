"use client";

import Link from "next/link";

import { DecisionStatus } from "@/components/decision/decisionUI";
import { TableFrame, tableClasses } from "@/components/ui/Canopy";
import { EDGE_TEXT, type GraphEdgeData, type GraphNodeData } from "./graphText";

// The graph's accessible alternative (signature depth FRD, FR-32, NFR-4):
// every shown link as a table row, from, link type and to, each decision a
// link. Same data as the picture, in the order links were made.
export function GraphList({ workspaceId, nodes, edges }: { workspaceId: string; nodes: GraphNodeData[]; edges: GraphEdgeData[] }) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const rows = edges.flatMap((edge) => {
    const from = byId.get(edge.from); const to = byId.get(edge.to);
    return from && to ? [{ edge, from, to }] : [];
  });
  if (!rows.length) return <p className="rounded-xl border border-dashed border-border px-5 py-5 text-sm text-text-secondary">No links between the decisions shown.</p>;
  const cell = (node: GraphNodeData) => <div className="flex min-w-0 flex-wrap items-center gap-2">
    <Link href={`/workspace/${workspaceId}/decisions/${node.id}`} className="min-w-0 font-medium text-text-primary wrap-anywhere hover:text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{node.question}</Link>
    <DecisionStatus status={node.status} />
  </div>;
  return <div className="overflow-hidden rounded-2xl border border-border-subtle bg-surface">
    <TableFrame label="Links between decisions">
      <table className={`${tableClasses.table} min-w-[36rem]`}>
        <caption className="sr-only">Links between the decisions shown: {rows.length}</caption>
        <thead><tr><th scope="col" className={tableClasses.th}>From</th><th scope="col" className={tableClasses.th}>Link</th><th scope="col" className={tableClasses.th}>To</th></tr></thead>
        <tbody>
          {rows.map(({ edge, from, to }) => <tr key={edge.id} className={tableClasses.row}>
            <td className={tableClasses.td}>{cell(from)}</td>
            <td className={`${tableClasses.td} whitespace-nowrap text-text-secondary`}>{EDGE_TEXT[edge.type]}</td>
            <td className={tableClasses.td}>{cell(to)}</td>
          </tr>)}
        </tbody>
      </table>
    </TableFrame>
  </div>;
}
