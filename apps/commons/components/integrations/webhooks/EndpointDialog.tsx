"use client";

import { useId, useState, type FormEvent } from "react";

import type { WebhookEndpointView, WebhookEventType, WebhookSecretResult } from "@repo/validators/enterprise";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { useWebhookActions, webhookError } from "@/hooks/useWebhooks";
import { WEBHOOK_DESCRIPTION_MAX, WEBHOOK_URL_MAX } from "@/lib/enterprise/limits";
import { CATALOG_BY_AREA } from "@/lib/enterprise/webhook-labels";

// Add or edit an endpoint (H7 FRD, F7.1, FR-41): the address, a description
// and the events, all of them or a grouped checklist. What is typed stays
// put while live updates arrive; the server checks the address (FR-46).

const FIELD = "w-full min-h-10 rounded-[10px] border border-control-border bg-surface px-3 text-sm text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25";
const CHOICE = "size-4 shrink-0 accent-[var(--color-brand-link)]";

type ChosenType = Exclude<WebhookEventType, "ping">;

export function EndpointDialog({ workspaceId, endpoint, onCreated, onClose }: {
  workspaceId: string;
  // Given: edit it. Missing: add one.
  endpoint?: WebhookEndpointView;
  onCreated?: (result: WebhookSecretResult) => void;
  onClose: () => void;
}) {
  const ids = { url: useId(), urlHint: useId(), description: useId(), problem: useId(), scope: useId() };
  const { create, update } = useWebhookActions(workspaceId);
  const [url, setUrl] = useState(endpoint?.url ?? "");
  const [description, setDescription] = useState(endpoint?.description ?? "");
  const [all, setAll] = useState(!endpoint?.events.length);
  const [events, setEvents] = useState<ReadonlySet<ChosenType>>(new Set((endpoint?.events ?? []) as ChosenType[]));
  const [problem, setProblem] = useState<{ field: "url" | "events"; text: string } | null>(null);
  const mutation = endpoint ? update : create;
  const busy = mutation.isPending;

  const clear = () => { setProblem(null); mutation.reset(); };
  const toggle = (types: readonly ChosenType[], on: boolean) => {
    clear();
    setEvents((current) => {
      const next = new Set(current);
      for (const type of types) { if (on) next.add(type); else next.delete(type); }
      return next;
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const address = url.trim();
    if (!/^https?:\/\/\S+$/i.test(address) || !URL.canParse(address)) {
      setProblem({ field: "url", text: "Enter the full address, starting with https://." });
      return;
    }
    if (!all && events.size === 0) {
      setProblem({ field: "events", text: "Choose at least one event, or All events." });
      return;
    }
    setProblem(null);
    const chosen = all ? [] : [...events];
    if (endpoint) update.mutate({ endpointId: endpoint.id, url: address, description: description.trim() || null, events: chosen }, { onSuccess: onClose });
    else create.mutate({ workspaceId, url: address, description: description.trim() || undefined, events: chosen }, { onSuccess: (result) => onCreated?.(result) });
  };

  const failure = webhookError(mutation.error, "Could not save the endpoint. Please try again.");
  const shown = problem?.text ?? failure;
  const urlInvalid = problem ? problem.field === "url" : mutation.error?.data?.code === "BAD_REQUEST";

  return <Modal title={endpoint ? "Edit endpoint" : "Add an endpoint"} description="Commons sends a signed POST request to this address when something you choose happens." onClose={onClose} busy={busy}>
    <form onSubmit={submit} noValidate className="space-y-5">
      <div>
        <label htmlFor={ids.url} className="text-sm font-semibold text-text-primary">Address</label>
        <input id={ids.url} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} maxLength={WEBHOOK_URL_MAX}
          onChange={(event) => { setUrl(event.target.value); clear(); }} placeholder="https://example.com/hooks/commons"
          aria-describedby={`${ids.urlHint}${shown ? ` ${ids.problem}` : ""}`} aria-invalid={urlInvalid || undefined} className={`mt-2 ${FIELD}`} />
        <p id={ids.urlHint} className="m-0 mt-1.5 text-xs leading-5 text-text-muted">A public https address. Redirects aren&rsquo;t followed.</p>
      </div>
      <div>
        <label htmlFor={ids.description} className="text-sm font-semibold text-text-primary">Description <span className="font-normal text-text-muted">(optional)</span></label>
        <input id={ids.description} type="text" value={description} maxLength={WEBHOOK_DESCRIPTION_MAX} onChange={(event) => { setDescription(event.target.value); clear(); }} placeholder="What receives these" className={`mt-2 ${FIELD}`} />
      </div>
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={problem?.field === "events" ? ids.problem : undefined}>
        <legend className="p-0 text-sm font-semibold text-text-primary">Events</legend>
        <div className="mt-1 flex flex-wrap gap-x-6">
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-text-primary"><input type="radio" name={ids.scope} className={CHOICE} checked={all} onChange={() => { setAll(true); clear(); }} /> All events</label>
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-text-primary"><input type="radio" name={ids.scope} className={CHOICE} checked={!all} onChange={() => { setAll(false); clear(); }} /> Choose events</label>
        </div>
        {all ? <p className="m-0 mt-1 text-xs leading-5 text-text-muted">Includes events Commons adds later.</p> : <div className="mt-2 divide-y divide-border-subtle rounded-[12px] border border-border-subtle">
          {CATALOG_BY_AREA.map(({ area, label, entries }) => {
            const types = entries.map((entry) => entry.type as ChosenType);
            const every = types.every((type) => events.has(type));
            return <fieldset key={area} className="m-0 min-w-0 border-0 px-3.5 py-3">
              <legend className="sr-only">{label}</legend>
              <div className="flex items-center justify-between gap-3">
                <span aria-hidden="true" className="text-xs font-semibold text-text-secondary">{label}</span>
                <button type="button" onClick={() => toggle(types, !every)} aria-label={`${every ? "Clear" : "Select"} all ${label} events`}
                  className="min-h-7 rounded-md px-2 text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">{every ? "Clear" : "Select all"}</button>
              </div>
              <ul className="m-0 mt-1 list-none p-0">
                {entries.map((entry) => <li key={entry.type}>
                  <label className="flex min-h-9 cursor-pointer items-start gap-2.5 py-1.5">
                    <input type="checkbox" className={`${CHOICE} mt-0.5`} checked={events.has(entry.type as ChosenType)} onChange={(event) => toggle([entry.type as ChosenType], event.target.checked)} />
                    <span className="min-w-0 text-[0.8125rem] leading-5"><span className="font-mono text-xs text-text-primary">{entry.type}</span> <span className="block text-xs text-text-muted">{entry.description}</span></span>
                  </label>
                </li>)}
              </ul>
            </fieldset>;
          })}
        </div>}
      </fieldset>
      {shown ? <p id={ids.problem} role="alert" className="m-0 text-sm text-danger wrap-anywhere">{shown}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Checking the address…" : endpoint ? "Save changes" : "Add endpoint"}</Button>
      </div>
    </form>
  </Modal>;
}
