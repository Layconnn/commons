"use client";

import { useState } from "react";

import type { WebhookEndpointView } from "@repo/validators/enterprise";
import { useWebhookActions, webhookError } from "@/hooks/useWebhooks";
import { endpointHost } from "@/lib/enterprise/webhook-labels";

import { ConfirmDialog } from "./ConfirmDialog";
import { EndpointDialog } from "./EndpointDialog";
import { SecretDialog } from "./SecretDialog";

export type EndpointAction = "edit" | "test" | "on" | "off" | "rotate" | "delete";

// The dialog behind each action on an endpoint (H7 FRD, F7.1 to F7.4), from
// its row in the list and from its own page.
export function EndpointDialogs({ workspaceId, endpoint, kind, onClose, onDone, onDeleted }: {
  workspaceId: string;
  endpoint: WebhookEndpointView;
  kind: EndpointAction;
  onClose: () => void;
  /** What happened, for the page to say once the dialog has closed. */
  onDone?: (message: string) => void;
  onDeleted?: () => void;
}) {
  const actions = useWebhookActions(workspaceId);
  const [secret, setSecret] = useState<string | null>(null);
  const endpointId = endpoint.id;
  const host = endpointHost(endpoint.url);

  if (secret) return <SecretDialog key="secret" host={host} secret={secret} rotated onClose={onClose} />;
  if (kind === "edit") return <EndpointDialog workspaceId={workspaceId} endpoint={endpoint} onClose={onClose} />;
  if (kind === "test") return <ConfirmDialog title="Send a test event?" confirm="Send test event" working="Sending…" busy={actions.test.isPending} onClose={onClose}
    error={webhookError(actions.test.error, "Could not send the test event. Please try again.")}
    onConfirm={() => actions.test.mutate({ endpointId }, { onSuccess: () => { onDone?.("Test event sent. Open the endpoint to see its answer."); onClose(); } })}>
    {host} gets one event of the type ping, signed like every other. Its answer shows in the delivery log.
  </ConfirmDialog>;
  if (kind === "on") return <ConfirmDialog title="Turn on this endpoint?" confirm="Turn on" working="Turning on…" busy={actions.setEnabled.isPending} onClose={onClose}
    error={webhookError(actions.setEnabled.error, "Could not turn the endpoint on. Please try again.")}
    onConfirm={() => actions.setEnabled.mutate({ endpointId, enabled: true }, { onSuccess: onClose })}>
    {host} receives events from now on. Events from while it was off aren&rsquo;t sent.
  </ConfirmDialog>;
  if (kind === "off") return <ConfirmDialog title="Turn off this endpoint?" confirm="Turn off" working="Turning off…" busy={actions.setEnabled.isPending} onClose={onClose}
    error={webhookError(actions.setEnabled.error, "Could not turn it off. Please try again.")}
    onConfirm={() => actions.setEnabled.mutate({ endpointId, enabled: false }, { onSuccess: onClose })}>
    {host} stops receiving events. Deliveries still waiting to be retried are marked as failed, and events from while it is off aren&rsquo;t sent later.
  </ConfirmDialog>;
  if (kind === "rotate") return <ConfirmDialog key="rotate" title="Rotate the signing secret?" confirm="Rotate secret" working="Rotating…" busy={actions.rotateSecret.isPending} onClose={onClose}
    error={webhookError(actions.rotateSecret.error, "Could not rotate the secret. Please try again.")}
    onConfirm={() => actions.rotateSecret.mutate({ endpointId }, { onSuccess: (result) => setSecret(result.secret) })}>
    You get a new secret, shown once. Deliveries are signed with both secrets for 24 hours, then only with the new one.
    {endpoint.previousSecretUntil ? " The secret before the current one stops working now." : ""}
  </ConfirmDialog>;
  return <ConfirmDialog title="Delete this endpoint?" confirm="Delete endpoint" working="Deleting…" danger busy={actions.remove.isPending} onClose={onClose}
    error={webhookError(actions.remove.error, "Could not delete the endpoint. Please try again.")}
    onConfirm={() => actions.remove.mutate({ endpointId }, { onSuccess: () => { onClose(); onDeleted?.(); } })}>
    {host} stops receiving events, and its delivery log is deleted. This can&rsquo;t be undone.
  </ConfirmDialog>;
}
