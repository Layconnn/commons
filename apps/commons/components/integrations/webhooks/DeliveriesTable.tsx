"use client";

import { PanelRightOpen, RotateCw } from "lucide-react";
import { useState } from "react";

import { ActionModal } from "@/components/common/ActionModal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { useWebhookActions, useWebhookDeliveries, webhookError } from "@/hooks/useWebhooks";
import { deliveryResult, durationText } from "@/lib/enterprise/webhook-labels";

import { DeliveryDrawer } from "./DeliveryDrawer";
import { DeliveryStatusPill } from "./StatusPills";
import { When } from "./times";

// An endpoint's deliveries of the last 30 days, newest first (H7 FRD,
// FR-47). View details opens what was sent and what came back.
// Live: a new delivery and every attempt appear while the page is open.

export function DeliveriesTable({ workspaceId, endpointId, enabled }: { workspaceId: string; endpointId: string; enabled: boolean }) {
  const query = useWebhookDeliveries(endpointId);
  const [open, setOpen] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const { redeliver } = useWebhookActions(workspaceId);
  const deliveries = query.data?.pages.flatMap((page) => page.deliveries) ?? [];
  const again = deliveries.find((delivery) => delivery.id === sending);

  return <section aria-labelledby="deliveries-title" className="mt-9 min-w-0">
    <h3 id="deliveries-title" className="type-card-title m-0">Deliveries</h3>
    <p className="m-0 mt-1.5 text-xs text-text-muted">The last 30 days, newest first.</p>
    <div className="mt-3">
      {query.isLoading ? <LoadingState label="Loading deliveries…" /> : null}
      {query.error && !query.data ? <ErrorState title="Could not load deliveries" description="Please try again in a moment." onRetry={() => void query.refetch()} retrying={query.isFetching} /> : null}
      {query.data && !deliveries.length ? <p className="m-0 border-y border-border py-6 text-sm text-text-secondary">
        Nothing sent yet. {enabled ? "Send a test event to check the address." : "Turn the endpoint on to receive events."}
      </p> : null}
      {deliveries.length ? <>
        <DataTable
          label="Deliveries, newest first"
          rows={deliveries}
          rowKey={(delivery) => delivery.id}
          rowName={(delivery) => delivery.eventType}
          columns={[
            { key: "event", header: "Event", cell: (delivery) => <span className="font-mono text-xs">{delivery.eventType}</span> },
            { key: "status", header: "Status", width: "w-28", cell: (delivery) => <DeliveryStatusPill delivery={delivery} /> },
            { key: "created", header: "Created", width: "w-36", from: "md", cell: (delivery) => <When value={delivery.createdAt} /> },
            { key: "answer", header: "Last answer", width: "w-36", from: "lg", cell: deliveryResult },
            { key: "attempts", header: "Attempts", width: "w-24", from: "lg", align: "right", cell: (delivery) => delivery.attempts },
            { key: "time", header: "Time taken", width: "w-28", from: "xl", align: "right", cell: (delivery) => durationText(delivery.lastDurationMs) },
            { key: "next", header: "Next attempt", width: "w-36", from: "xl", cell: (delivery) => delivery.attempts > 0 && delivery.nextAttemptAt ? <When value={delivery.nextAttemptAt} /> : "—" },
          ]}
          // Opens the whole delivery: what was sent and what came back.
          details={false}
          button={(delivery) => ({ key: "details", label: "View details", icon: PanelRightOpen, onSelect: () => setOpen(delivery.id) })}
          actions={(delivery) => [{ key: "redeliver", label: "Redeliver", icon: RotateCw, disabled: !enabled, onSelect: () => { redeliver.reset(); setSending(delivery.id); } }]}
        />
        {query.hasNextPage ? <div className="mt-3 flex justify-center"><Button disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? "Loading…" : "Show older deliveries"}</Button></div> : null}
      </> : null}
    </div>
    {again ? <ActionModal title={`Send ${again.eventType} again?`} description="The same event goes to the endpoint once more, as a new delivery at the top of the log." confirmLabel="Redeliver" busyLabel="Sending…"
      busy={redeliver.isPending} disabled={!enabled} error={webhookError(redeliver.error, "Could not send it again. Please try again.")} onClose={() => setSending(null)}
      onConfirm={() => redeliver.mutate({ deliveryId: again.id }, { onSuccess: () => setSending(null) })} /> : null}
    {open ? <DeliveryDrawer workspaceId={workspaceId} deliveryId={open} enabled={enabled} onClose={() => setOpen(null)} /> : null}
  </section>;
}
