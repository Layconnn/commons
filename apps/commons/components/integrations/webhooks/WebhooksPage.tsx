"use client";

import { ChevronRight, Plus, Webhook } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import type { WebhookEndpointView, WebhookSecretResult } from "@repo/validators/enterprise";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { useWebhooks } from "@/hooks/useWebhooks";
import { ENDPOINTS_PER_WORKSPACE } from "@/lib/enterprise/limits";
import { endpointHost, eventsSummary } from "@/lib/enterprise/webhook-labels";

import { EndpointDialog } from "./EndpointDialog";
import { SecretDialog } from "./SecretDialog";
import { EndpointStatusPill } from "./StatusPills";
import { When } from "./times";

// Organization, Webhooks (H7 FRD, F7): the workspace's endpoints with what
// they receive and how they are doing. Live: webhook.changed refetches the
// list, so an endpoint that starts failing says so in every open tab.

function EndpointRow({ workspaceId, endpoint }: { workspaceId: string; endpoint: WebhookEndpointView }) {
  return <li className="canopy-row relative border-t border-border-subtle first:border-t-0 hover:bg-surface-subtle">
    <div className="flex min-w-0 items-center gap-3 px-4 py-4 sm:px-5">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="m-0 min-w-0 text-sm font-semibold">
            <Link href={`/workspace/${workspaceId}/settings/webhooks/${endpoint.id}`} className="text-text-primary wrap-anywhere after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-focus-ring">{endpoint.description || endpointHost(endpoint.url)}</Link>
          </h3>
          <EndpointStatusPill status={endpoint.status} />
        </div>
        <p className="m-0 mt-1 truncate font-mono text-xs text-text-secondary">{endpoint.url}</p>
        <p className="m-0 mt-1.5 text-xs text-text-muted">
          {eventsSummary(endpoint.events)} · added by {endpoint.createdBy.label}
          {endpoint.status === "failing" && endpoint.failingSince ? <> · <span className="text-attention-text">Failing since <When value={endpoint.failingSince} /></span></> : null}
          {endpoint.disabledReason === "failing" ? <> · <span className="text-attention-text">Turned off after repeated failures</span></> : null}
        </p>
      </div>
      <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-text-muted" />
    </div>
  </li>;
}

export function WebhooksPage({ workspaceId }: { workspaceId: string }) {
  const webhooks = useWebhooks(workspaceId);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<WebhookSecretResult | null>(null);
  const endpoints = webhooks.data;
  const full = (endpoints?.length ?? 0) >= ENDPOINTS_PER_WORKSPACE;
  const add = <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} disabled={full} onClick={() => setAdding(true)}>Add endpoint</Button>;

  return <section aria-labelledby="webhooks-title">
    {webhooks.isLoading ? <LoadingState label="Loading endpoints…" /> : null}
    {webhooks.error && !endpoints ? <ErrorState title="Could not load endpoints" description="Please try again in a moment." onRetry={() => void webhooks.refetch()} retrying={webhooks.isFetching} /> : null}
    {endpoints ? <>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 id="webhooks-title" className="type-canopy-label m-0">{endpoints.length ? `Endpoints · ${endpoints.length} of ${ENDPOINTS_PER_WORKSPACE}` : "Endpoints"}</h2>
        {endpoints.length ? add : null}
      </div>
      {full ? <p className="m-0 mt-2 text-[0.8125rem] text-text-muted">This workspace has the most endpoints it can. Delete one to add another.</p> : null}
      {endpoints.length ? <ul aria-label="Webhook endpoints" className="m-0 mt-3 list-none overflow-hidden rounded-[14px] border border-border-subtle bg-surface p-0 shadow-card">
        {endpoints.map((endpoint) => <EndpointRow key={endpoint.id} workspaceId={workspaceId} endpoint={endpoint} />)}
      </ul> : <div className="mt-3 flex flex-col items-center gap-3 rounded-[14px] border border-dashed border-border px-6 py-14 text-center">
        <span aria-hidden="true" className="grid size-11 place-items-center rounded-xl bg-surface-subtle text-text-muted"><Webhook size={20} /></span>
        <p className="m-0 max-w-[46ch] text-sm leading-6 text-text-secondary">No endpoints yet. Webhooks tell your systems when something happens in Commons.</p>
        {add}
      </div>}
      <div className="mt-8 grid gap-3 md:grid-cols-3">
        {[
          ["Signed", "Every delivery carries a signature made with the endpoint’s secret, so your system can check it came from Commons."],
          ["Names and links, not content", "Events say who did what, with titles and links. Text, emails and anything private stay in Commons."],
          ["Retried", "A delivery that fails is tried up to 6 times over about 18 hours. An endpoint that keeps failing is turned off."],
        ].map(([title, text]) => <div key={title} className="rounded-xl border border-border-subtle bg-surface p-4">
          <h3 className="m-0 text-sm font-medium text-text-primary">{title}</h3>
          <p className="m-0 mt-1 text-[0.8125rem] leading-6 text-text-muted">{text}</p>
        </div>)}
      </div>
    </> : null}
    {adding ? <EndpointDialog workspaceId={workspaceId} onClose={() => setAdding(false)} onCreated={(result) => { setAdding(false); setCreated(result); }} /> : null}
    {created ? <SecretDialog host={endpointHost(created.endpoint.url)} secret={created.secret} rotated={false} onClose={() => setCreated(null)} /> : null}
  </section>;
}
