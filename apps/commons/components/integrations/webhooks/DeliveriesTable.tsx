"use client";

import { useState } from "react";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { TableFrame, tableClasses } from "@/components/ui/Canopy";
import { useWebhookDeliveries } from "@/hooks/useWebhooks";
import { deliveryResult, durationText } from "@/lib/enterprise/webhook-labels";

import { DeliveryDrawer } from "./DeliveryDrawer";
import { DeliveryStatusPill } from "./StatusPills";
import { When } from "./times";

// An endpoint's deliveries of the last 30 days, newest first (H7 FRD,
// FR-47); a table, and the same facts as stacked rows on phones (NFR-6).
// Live: a new delivery and every attempt appear while the page is open.

const openClasses = "rounded-sm text-left font-mono text-xs font-medium text-brand-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring";

export function DeliveriesTable({ workspaceId, endpointId, enabled }: { workspaceId: string; endpointId: string; enabled: boolean }) {
  const query = useWebhookDeliveries(endpointId);
  const [open, setOpen] = useState<string | null>(null);
  const deliveries = query.data?.pages.flatMap((page) => page.deliveries) ?? [];

  return <section aria-labelledby="deliveries-title" className="mt-9 min-w-0">
    <h3 id="deliveries-title" className="type-canopy-label m-0">Deliveries</h3>
    <p className="m-0 mt-1.5 text-xs text-text-muted">The last 30 days, newest first.</p>
    <div className="mt-3">
      {query.isLoading ? <LoadingState label="Loading deliveries…" /> : null}
      {query.error && !query.data ? <ErrorState title="Could not load deliveries" description="Please try again in a moment." onRetry={() => void query.refetch()} retrying={query.isFetching} /> : null}
      {query.data && !deliveries.length ? <p className="m-0 rounded-[12px] border border-dashed border-border px-5 py-8 text-center text-sm text-text-secondary">
        Nothing sent yet. {enabled ? "Send a test event to check the address." : "Turn the endpoint on to receive events."}
      </p> : null}
      {deliveries.length ? <>
        <div className="overflow-hidden rounded-[12px] border border-border-subtle bg-surface max-sm:hidden">
          <TableFrame label="Deliveries">
            <table className={`${tableClasses.table} min-w-[44rem]`}>
              <caption className="sr-only">Deliveries to this endpoint, newest first</caption>
              <thead className="bg-surface-subtle"><tr>
                {["Event", "Status", "Last answer", "Attempts", "Time taken", "Created", "Next attempt"].map((heading) => <th key={heading} scope="col" className={tableClasses.th}>{heading}</th>)}
              </tr></thead>
              <tbody>
                {deliveries.map((delivery) => <tr key={delivery.id} className={tableClasses.row}>
                  <th scope="row" className={`${tableClasses.td} text-left font-normal`}><button type="button" className={`min-h-6 ${openClasses}`} onClick={() => setOpen(delivery.id)}>{delivery.eventType}<span className="sr-only"> details</span></button></th>
                  <td className={tableClasses.td}><DeliveryStatusPill delivery={delivery} /></td>
                  <td className={`${tableClasses.td} text-text-secondary`}>{deliveryResult(delivery)}</td>
                  <td className={`${tableClasses.td} tabular-nums text-text-secondary`}>{delivery.attempts}</td>
                  <td className={`${tableClasses.td} whitespace-nowrap tabular-nums text-text-secondary`}>{durationText(delivery.lastDurationMs)}</td>
                  <td className={`${tableClasses.td} whitespace-nowrap text-text-secondary`}><When value={delivery.createdAt} /></td>
                  <td className={`${tableClasses.td} whitespace-nowrap text-text-secondary`}>{delivery.attempts > 0 && delivery.nextAttemptAt ? <When value={delivery.nextAttemptAt} /> : "—"}</td>
                </tr>)}
              </tbody>
            </table>
          </TableFrame>
        </div>
        <ul aria-label="Deliveries" className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-[12px] border border-border-subtle bg-surface p-0 sm:hidden">
          {deliveries.map((delivery) => <li key={delivery.id} className="px-4 py-3.5">
            <div className="flex items-center justify-between gap-3">
              <button type="button" className={`min-h-7 min-w-0 wrap-anywhere ${openClasses}`} onClick={() => setOpen(delivery.id)}>{delivery.eventType}<span className="sr-only"> details</span></button>
              <DeliveryStatusPill delivery={delivery} />
            </div>
            <p className="m-0 mt-1 text-[0.8125rem] text-text-secondary">{deliveryResult(delivery)}</p>
            <p className="m-0 mt-1 text-xs text-text-muted">
              <When value={delivery.createdAt} /> · {delivery.attempts === 1 ? "1 attempt" : `${delivery.attempts} attempts`}{delivery.lastDurationMs !== null ? ` · ${durationText(delivery.lastDurationMs)}` : ""}
              {delivery.attempts > 0 && delivery.nextAttemptAt ? <> · next <When value={delivery.nextAttemptAt} /></> : null}
            </p>
          </li>)}
        </ul>
        {query.hasNextPage ? <div className="mt-3 flex justify-center"><Button disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? "Loading…" : "Show older deliveries"}</Button></div> : null}
      </> : null}
    </div>
    {open ? <DeliveryDrawer workspaceId={workspaceId} deliveryId={open} enabled={enabled} onClose={() => setOpen(null)} /> : null}
  </section>;
}
