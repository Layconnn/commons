"use client";

import { ArrowUpRight, Unlink } from "lucide-react";
import { useState } from "react";

import { ActionModal } from "@/components/common/ActionModal";
import { linkError } from "@/components/decision/DecisionLinks";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { useLinkActions } from "@/hooks/useDecisionLinks";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { EDGE_TEXT, STATUS_TEXT, type GraphEdgeData, type GraphNodeData } from "./graphText";

type LinkRow = { edge: GraphEdgeData; from: GraphNodeData; to: GraphNodeData };

const nameOf = ({ edge, from, to }: LinkRow) => `${from.question} ${EDGE_TEXT[edge.type]} ${to.question}`;

// The graph's accessible alternative (signature depth FRD, FR-32, NFR-4):
// every shown link as a table row, from, link type and to, each decision a
// link. Same data as the picture, in the order links were made. A manager
// removes a link here; other stewards do on the decision itself.
export function GraphList({ workspaceId, nodes, edges }: { workspaceId: string; nodes: GraphNodeData[]; edges: GraphEdgeData[] }) {
  const role = useWorkspaceDetail(workspaceId).data?.viewerRole;
  const { remove } = useLinkActions(workspaceId);
  const [removing, setRemoving] = useState<string | null>(null);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const rows = edges.flatMap((edge) => {
    const from = byId.get(edge.from); const to = byId.get(edge.to);
    return from && to ? [{ edge, from, to }] : [];
  });
  if (!rows.length) return <p className="m-0 border-y border-border py-5 text-text-secondary">No links between the decisions shown.</p>;
  const href = (node: GraphNodeData) => `/workspace/${workspaceId}/decisions/${node.id}`;
  const current = rows.find((row) => row.edge.id === removing);
  const close = () => { setRemoving(null); remove.reset(); };
  return <>
    <DataTable
      label="Links between decisions"
      rows={rows}
      rowKey={(row) => row.edge.id}
      rowName={nameOf}
      columns={[
        { key: "from", header: "From", cell: ({ from }) => <RowTitle><RowLink href={href(from)}>{from.question}</RowLink></RowTitle> },
        { key: "from-status", header: "Its status", width: "w-28", from: "xl", cell: ({ from }) => <DecisionStatus status={from.status} /> },
        { key: "link", header: "Link", width: "w-28", from: "sm", cell: ({ edge }) => EDGE_TEXT[edge.type] },
        { key: "to", header: "To", width: "w-[38%] @min-[42rem]:w-[26%]", cell: ({ to }) => <RowLink href={href(to)} className="font-semibold text-text-primary">{to.question}</RowLink>, detail: ({ to }) => `${to.question} (${STATUS_TEXT[to.status]})` },
        { key: "to-status", header: "Status", width: "w-28", from: "xl", cell: ({ to }) => <DecisionStatus status={to.status} /> },
      ]}
      button={({ from }) => ({ key: "open-from", label: "Open first", icon: ArrowUpRight, href: href(from) })}
      actions={({ edge, to }) => [
        { key: "open-to", label: "Open second", icon: ArrowUpRight, href: href(to) },
        ...((role === "OWNER" || role === "ADMIN") && edge.type !== "REPLACES" ? [{ key: "remove", label: "Remove link", icon: Unlink, danger: true, onSelect: () => setRemoving(edge.id) }] : []),
      ]}
    />
    {current ? <ActionModal title="Remove this link?" description={`“${current.from.question}” ${EDGE_TEXT[current.edge.type]} “${current.to.question}”. Both decisions stay.`}
      confirmLabel="Remove link" busyLabel="Removing…" danger busy={remove.isPending} error={linkError(remove.error, "Could not remove the link. Please try again.")} onClose={close}
      onConfirm={() => remove.mutate({ workspaceId, linkId: current.edge.id }, { onSuccess: close })} /> : null}
  </>;
}
