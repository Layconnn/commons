"use client";

import { RotateCw } from "lucide-react";

import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { useWebhookActions, useWebhookDelivery, webhookError } from "@/hooks/useWebhooks";
import { WEBHOOK_RESPONSE_EXCERPT_CHARS } from "@/lib/enterprise/limits";
import { deliveryResult, durationText } from "@/lib/enterprise/webhook-labels";

import { DeliveryStatusPill } from "./StatusPills";
import { When } from "./times";

// One delivery (H7 FRD, FR-47): what was sent, without the signature, and
// what came back. The answer is the receiver's own text, always shown as
// text. Redeliver starts a new series of attempts with the same event id.

function Code({ label, text }: { label: string; text: string }) {
  return <div tabIndex={0} role="region" aria-label={label} className="mt-1.5 max-h-72 overflow-auto rounded-[10px] border border-border-subtle bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring">
    <pre className="m-0 p-3 font-mono text-xs leading-5 text-text-primary whitespace-pre-wrap wrap-anywhere">{text}</pre>
  </div>;
}

const headerText = (headers: Record<string, string>) => Object.entries(headers).map(([name, value]) => `${name}: ${value}`).join("\n");

function pretty(body: string): string {
  try { return JSON.stringify(JSON.parse(body), null, 2); } catch { return body; }
}

const label = "m-0 text-xs font-medium text-text-muted";

export function DeliveryDrawer({ workspaceId, deliveryId, enabled, onClose }: { workspaceId: string; deliveryId: string; enabled: boolean; onClose: () => void }) {
  const query = useWebhookDelivery(deliveryId);
  const { redeliver } = useWebhookActions(workspaceId);
  const delivery = query.data;
  const error = webhookError(redeliver.error, "Could not send it again. Please try again.");

  return <Modal title={delivery ? delivery.eventType : "Delivery"} size="wide" initialFocus='button[aria-label="Close"]' onClose={onClose}>
    {query.isLoading ? <LoadingState label="Loading the delivery…" /> : null}
    {query.error && !delivery ? <ErrorState title="Could not load this delivery" description="It may be older than 30 days, or its endpoint was deleted." /> : null}
    {delivery ? <div className="space-y-6">
      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-4 text-[0.8125rem] sm:grid-cols-4 [&_dd]:m-0 [&_dd]:mt-1 [&_dd]:text-text-primary">
        <div><dt className={label}>Status</dt><dd><DeliveryStatusPill delivery={delivery} /></dd></div>
        <div><dt className={label}>Attempts</dt><dd>{delivery.attempts}</dd></div>
        <div><dt className={label}>Time taken</dt><dd>{durationText(delivery.lastDurationMs)}</dd></div>
        <div><dt className={label}>Created</dt><dd><When value={delivery.createdAt} /></dd></div>
        {delivery.attempts > 0 && delivery.nextAttemptAt ? <div><dt className={label}>Next attempt</dt><dd><When value={delivery.nextAttemptAt} /></dd></div> : null}
        <div className="col-span-2"><dt className={label}>Last answer</dt><dd>{deliveryResult(delivery)}</dd></div>
      </dl>

      {delivery.request ? <section aria-labelledby="delivery-request">
        <h3 id="delivery-request" className="m-0 text-sm font-semibold text-text-primary">Request</h3>
        <p className={`${label} mt-3`}>Headers</p>
        <Code label="Request headers" text={headerText(delivery.request.headers)} />
        <p className={`${label} mt-4`}>Body</p>
        <Code label="Request body" text={pretty(delivery.request.body)} />
      </section> : null}

      <section aria-labelledby="delivery-response">
        <h3 id="delivery-response" className="m-0 text-sm font-semibold text-text-primary">Response</h3>
        {delivery.response ? <>
          <p className={`${label} mt-3`}>Headers</p>
          <Code label="Response headers" text={headerText(delivery.response.headers) || "None"} />
          <p className={`${label} mt-4`}>Body, first {WEBHOOK_RESPONSE_EXCERPT_CHARS} characters</p>
          <Code label="Response body" text={delivery.response.body || "Empty"} />
        </> : <p className="m-0 mt-2 text-sm text-text-secondary">{deliveryResult(delivery)}.</p>}
      </section>

      <div className="flex flex-col gap-3 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-[0.8125rem]">
          {error ? <p role="alert" className="m-0 text-danger">{error}</p> : null}
          <p role="status" className="m-0 text-text-secondary">{redeliver.isSuccess ? "Sending it again. The new delivery is at the top of the log." : !enabled ? "Turn the endpoint on to send this again." : ""}</p>
        </div>
        <Button icon={<RotateCw size={15} aria-hidden="true" />} disabled={!enabled || redeliver.isPending} onClick={() => redeliver.mutate({ deliveryId: delivery.id })}>{redeliver.isPending ? "Sending…" : "Redeliver"}</Button>
      </div>
    </div> : null}
  </Modal>;
}
