"use client";

import { ArrowUpRight, KeyRound, Pencil, Plus, Power, Send, Trash2, Webhook } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import type { WebhookEndpointView, WebhookSecretResult } from "@repo/validators/enterprise";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { useWebhooks } from "@/hooks/useWebhooks";
import { ENDPOINTS_PER_WORKSPACE } from "@/lib/enterprise/limits";
import { endpointHost, eventsSummary } from "@/lib/enterprise/webhook-labels";

import { EndpointDialog } from "./EndpointDialog";
import { EndpointDialogs, type EndpointAction } from "./EndpointDialogs";
import { SecretDialog } from "./SecretDialog";
import { EndpointStatusPill } from "./StatusPills";
import { When } from "./times";

// Organization, Webhooks (H7 FRD, F7): the workspace's endpoints with what
// they receive and how they are doing. Live: webhook.changed refetches the
// list, so an endpoint that starts failing says so in every open tab.

const nameOf = (endpoint: WebhookEndpointView) => endpoint.description || endpointHost(endpoint.url);

export function WebhooksPage({ workspaceId }: { workspaceId: string }) {
  const webhooks = useWebhooks(workspaceId);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<WebhookSecretResult | null>(null);
  const [dialog, setDialog] = useState<{ kind: EndpointAction; id: string } | null>(null);
  const [done, setDone] = useState("");
  const endpoints = webhooks.data;
  // Follows the list, so an endpoint deleted elsewhere closes its dialog.
  const current = endpoints?.find((endpoint) => endpoint.id === dialog?.id);
  const path = (endpoint: WebhookEndpointView) => `/workspace/${workspaceId}/settings/webhooks/${endpoint.id}`;
  const open = (kind: EndpointAction, endpoint: WebhookEndpointView) => { setDone(""); setDialog({ kind, id: endpoint.id }); };
  const full = (endpoints?.length ?? 0) >= ENDPOINTS_PER_WORKSPACE;
  const add = <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} disabled={full} onClick={() => setAdding(true)}>Add endpoint</Button>;

  return <section aria-labelledby="webhooks-title">
    {webhooks.isLoading ? <LoadingState label="Loading endpoints…" /> : null}
    {webhooks.error && !endpoints ? <ErrorState title="Could not load endpoints" description="Please try again in a moment." onRetry={() => void webhooks.refetch()} retrying={webhooks.isFetching} /> : null}
    {endpoints ? <>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 id="webhooks-title" className="type-card-title m-0">{endpoints.length ? `Endpoints · ${endpoints.length} of ${ENDPOINTS_PER_WORKSPACE}` : "Endpoints"}</h2>
        {endpoints.length ? add : null}
      </div>
      {full ? <p className="m-0 mt-2 text-xs text-text-muted">This workspace has the most endpoints it can. Delete one to add another.</p> : null}
      {done ? <p role="status" className="m-0 mt-3 border-l-[3px] border-success bg-callout px-3 py-2 text-sm text-text-primary">{done}</p> : null}
      {endpoints.length ? <div className="mt-3"><DataTable
        label="Webhook endpoints"
        rows={endpoints}
        rowKey={(endpoint) => endpoint.id}
        rowName={nameOf}
        columns={[
          { key: "endpoint", header: "Endpoint", cell: (endpoint) => <RowTitle icon={<Webhook size={16} aria-hidden="true" />}><Link href={path(endpoint)} className="underline-offset-4 hover:underline">{nameOf(endpoint)}</Link></RowTitle> },
          { key: "status", header: "Status", width: "w-24", cell: (endpoint) => <EndpointStatusPill status={endpoint.status} /> },
          { key: "address", header: "Address", width: "w-60", from: "lg", cell: (endpoint) => <span className="font-mono text-xs">{endpoint.url}</span> },
          { key: "events", header: "Events", width: "w-28", from: "md", cell: (endpoint) => eventsSummary(endpoint.events), detail: (endpoint) => endpoint.events.join(", ") || "All events" },
          { key: "failing", header: "Problem", width: "w-60", from: "xl", cell: (endpoint) => endpoint.disabledReason === "failing" ? "Turned off after repeated failures"
            : endpoint.status === "failing" && endpoint.failingSince ? <>Failing since <When value={endpoint.failingSince} /></> : "None" },
          { key: "by", header: "Added by", from: "details", cell: (endpoint) => endpoint.createdBy.label },
          { key: "added", header: "Added", from: "details", cell: (endpoint) => <When value={endpoint.createdAt} /> },
        ]}
        button={(endpoint) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: path(endpoint) })}
        actions={(endpoint) => [
          ...(endpoint.enabled ? [{ key: "test", label: "Send test event", icon: Send, onSelect: () => open("test", endpoint) }] : []),
          { key: "edit", label: "Edit", icon: Pencil, onSelect: () => open("edit", endpoint) },
          { key: "rotate", label: "Rotate secret", icon: KeyRound, onSelect: () => open("rotate", endpoint) },
          endpoint.enabled ? { key: "off", label: "Turn off", icon: Power, onSelect: () => open("off", endpoint) } : { key: "on", label: "Turn on", icon: Power, onSelect: () => open("on", endpoint) },
          { key: "delete", label: "Delete", icon: Trash2, danger: true, onSelect: () => open("delete", endpoint) },
        ]}
      /></div> : <div className="mt-3 flex flex-col items-start gap-4 border-y border-border py-8">
        <p className="m-0 max-w-[60ch] text-text-secondary">No endpoints yet. Webhooks tell your systems when something happens in Commons.</p>
        {add}
      </div>}
      <div className="mt-10 grid gap-x-10 gap-y-6 md:grid-cols-3">
        {[
          ["Signed", "Every delivery carries a signature made with the endpoint’s secret, so your system can check it came from Commons."],
          ["Names and links, not content", "Events say who did what, with titles and links. Text, emails and anything private stay in Commons."],
          ["Retried", "A delivery that fails is tried up to 6 times over about 18 hours. An endpoint that keeps failing is turned off."],
        ].map(([title, text]) => <div key={title} className="border-t border-border pt-3">
          <h3 className="type-card-title m-0">{title}</h3>
          <p className="m-0 mt-1.5 text-sm text-text-secondary">{text}</p>
        </div>)}
      </div>
    </> : null}
    {adding ? <EndpointDialog workspaceId={workspaceId} onClose={() => setAdding(false)} onCreated={(result) => { setAdding(false); setCreated(result); }} /> : null}
    {current && dialog ? <EndpointDialogs key={`${dialog.kind}-${current.id}`} workspaceId={workspaceId} endpoint={current} kind={dialog.kind} onClose={() => setDialog(null)} onDone={setDone} /> : null}
    {created ? <SecretDialog host={endpointHost(created.endpoint.url)} secret={created.secret} rotated={false} onClose={() => setCreated(null)} /> : null}
  </section>;
}
