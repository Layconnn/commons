"use client";

import { KeyRound, Pencil, Power, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { useWebhook, useWebhookActions, webhookError } from "@/hooks/useWebhooks";
import { endpointHost } from "@/lib/enterprise/webhook-labels";

import { DeliveriesTable } from "./DeliveriesTable";
import { EndpointDialogs, type EndpointAction } from "./EndpointDialogs";
import { EndpointStatusPill } from "./StatusPills";
import { When } from "./times";

// One endpoint (H7 FRD, F7.2 to F7.4): its address and events, how it is
// doing, its delivery log, and everything a manager can do to it.

const back = "text-xs text-brand-link hover:underline";
const notice = "m-0 mt-5 border-l-[3px] border-attention bg-attention-soft px-3 py-2 text-sm text-attention-text";

export function EndpointPage({ workspaceId, endpointId }: { workspaceId: string; endpointId: string }) {
  const router = useRouter();
  const query = useWebhook(endpointId);
  const actions = useWebhookActions(workspaceId);
  const [dialog, setDialog] = useState<EndpointAction | null>(null);
  const list = `/workspace/${workspaceId}/settings/webhooks`;
  const endpoint = query.data;
  const gone = query.error?.data?.code === "NOT_FOUND";
  const close = () => setDialog(null);

  // Deleted here or in another tab: the last copy must not linger.
  if (gone) return <div className="space-y-4">
    <Link href={list} className={back}>All endpoints</Link>
    <EmptyState title="This endpoint was deleted." description="Its delivery log went with it." />
  </div>;
  if (!endpoint) return query.error
    ? <ErrorState title="Could not load this endpoint" description="Please try again in a moment." onRetry={() => void query.refetch()} retrying={query.isFetching} />
    : <LoadingState label="Loading the endpoint…" />;

  const host = endpointHost(endpoint.url);
  const pageError = webhookError(actions.test.error, "Could not send the test event. Please try again.")
    ?? webhookError(actions.setEnabled.error, "Could not turn the endpoint on. Please try again.");

  return <div className="min-w-0">
    <Link href={list} className={back}>All endpoints</Link>
    <div className="mt-3 flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className="m-0 min-w-0 type-section-title wrap-anywhere">{endpoint.description || host}</h2>
          <EndpointStatusPill status={endpoint.status} />
        </div>
        <p className="m-0 mt-2 font-mono text-xs leading-5 text-text-secondary wrap-anywhere">{endpoint.url}</p>
        <p className="m-0 mt-1.5 text-xs text-text-muted">Added by {endpoint.createdBy.label} on <When value={endpoint.createdAt} /></p>
      </div>
      <div className="flex flex-wrap gap-2">
        {endpoint.enabled
          ? <Button variant="primary" icon={<Send size={15} aria-hidden="true" />} disabled={actions.test.isPending} onClick={() => actions.test.mutate({ endpointId })}>{actions.test.isPending ? "Sending…" : "Send test event"}</Button>
          : <Button variant="primary" icon={<Power size={15} aria-hidden="true" />} disabled={actions.setEnabled.isPending} onClick={() => actions.setEnabled.mutate({ endpointId, enabled: true })}>{actions.setEnabled.isPending ? "Turning on…" : "Turn on"}</Button>}
        <Button icon={<Pencil size={15} aria-hidden="true" />} onClick={() => setDialog("edit")}>Edit</Button>
        <Button icon={<KeyRound size={15} aria-hidden="true" />} onClick={() => setDialog("rotate")}>Rotate secret</Button>
        {endpoint.enabled ? <Button icon={<Power size={15} aria-hidden="true" />} onClick={() => setDialog("off")}>Turn off</Button> : null}
        <Button variant="ghost" icon={<Trash2 size={15} aria-hidden="true" />} onClick={() => setDialog("delete")}>Delete</Button>
      </div>
    </div>

    {pageError ? <p role="alert" className="m-0 mt-4 text-sm text-danger">{pageError}</p> : null}
    <p role="status" className={`m-0 text-sm text-text-secondary ${actions.test.isSuccess && endpoint.enabled ? "mt-4" : "sr-only"}`}>{actions.test.isSuccess && endpoint.enabled ? "Test event sent. Its answer shows in the log below." : ""}</p>
    {endpoint.disabledReason === "failing" ? <p className={notice}>Turned off after repeated failures. Fix the address or the system behind it, then turn the endpoint on. Events from while it was off aren&rsquo;t sent.</p> : null}
    {endpoint.status === "failing" && endpoint.failingSince ? <p className={notice}>Failing since <When value={endpoint.failingSince} />. Commons turns an endpoint off after 3 days without a successful delivery.</p> : null}
    {endpoint.previousSecretUntil ? <p className="m-0 mt-5 border-l-[3px] border-callout-line bg-callout px-3 py-2 text-sm text-text-primary">The old signing secret also works until <When value={endpoint.previousSecretUntil} />.</p> : null}

    <section aria-labelledby="endpoint-events-title" className="mt-7">
      <h3 id="endpoint-events-title" className="type-card-title m-0">Events</h3>
      {endpoint.events.length ? <ul aria-label="Events this endpoint receives" className="m-0 mt-3 flex list-none flex-wrap gap-2 p-0">
        {endpoint.events.map((type) => <li key={type} className="rounded-sm bg-surface-active px-2 py-1 font-mono text-xs text-text-secondary">{type}</li>)}
      </ul> : <p className="m-0 mt-2 text-sm text-text-secondary">All events, including ones Commons adds later.</p>}
    </section>

    <DeliveriesTable workspaceId={workspaceId} endpointId={endpointId} enabled={endpoint.enabled} />

    {dialog ? <EndpointDialogs key={endpoint.id} workspaceId={workspaceId} endpoint={endpoint} kind={dialog} onClose={close} onDeleted={() => router.push(list)} /> : null}
  </div>;
}
