"use client";

import { useId, useState, type FormEvent } from "react";

import type { SsoView } from "@repo/validators/enterprise";

import { Button } from "@/components/ui/Button";
import { CopyField } from "./CopyField";
import { ssoError, useSsoActions } from "./useSso";

const FIELD = "mt-1.5 w-full min-h-10 pointer-coarse:min-h-11 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary disabled:opacity-60";

// The OpenID Connect connection (H7 FRD, F9.2, FR-57). What is typed stays
// put while live updates arrive; the server loads the discovery document
// before it saves. The secret is never shown again.
export function ConnectionForm({ view, onRemove, onSaved }: { view: SsoView; onRemove: () => void; onSaved: () => void }) {
  const ids = { issuer: useId(), issuerHelp: useId(), client: useId(), secret: useId(), secretHelp: useId(), jit: useId(), jitHelp: useId(), problem: useId() };
  const { connection } = view;
  const { saveConnection } = useSsoActions(view.workspaceId);
  // Only what the person changed: everything else follows the saved values.
  const [draft, setDraft] = useState<{ issuer?: string; clientId?: string; jitEnabled?: boolean }>({});
  const [secret, setSecret] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  const issuer = draft.issuer ?? connection?.issuer ?? "";
  const clientId = draft.clientId ?? connection?.clientId ?? "";
  const jitEnabled = draft.jitEnabled ?? connection?.jitEnabled ?? true;
  const asksSecret = !connection || replacing;
  const resets = Boolean(connection && (issuer.trim() !== connection.issuer || clientId.trim() !== connection.clientId || (asksSecret && secret)));
  const dirty = !connection || resets || jitEnabled !== connection.jitEnabled;
  const busy = saveConnection.isPending;
  const change = (next: typeof draft) => { setDraft((current) => ({ ...current, ...next })); setMissing(null); saveConnection.reset(); };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const address = issuer.trim();
    if (!/^https?:\/\/\S+$/i.test(address) || !URL.canParse(address)) { setMissing("Enter the full issuer URL, starting with https://."); return; }
    if (!clientId.trim()) { setMissing("Enter the client id."); return; }
    if (asksSecret && !secret) { setMissing("Enter the client secret."); return; }
    setMissing(null);
    saveConnection.mutate({ workspaceId: view.workspaceId, issuer: address, clientId: clientId.trim(), jitEnabled, ...(asksSecret ? { clientSecret: secret } : {}) }, {
      onSuccess: () => { setDraft({}); setSecret(""); setReplacing(false); onSaved(); },
    });
  };
  const problem = missing ?? ssoError(saveConnection.error, "Could not save the connection. Please try again.");

  return <form onSubmit={submit} noValidate aria-label="OpenID Connect connection" className="rounded-sm border border-border-subtle bg-surface p-4 shadow-card sm:p-5">
    <CopyField label="Redirect URI" value={view.redirectUri} copyLabel="Copy redirect URI" />
    <p className="m-0 mt-1.5 text-xs leading-5 text-text-muted">Create a web application with OpenID Connect at your identity provider and paste this address as its sign-in redirect URI.</p>
    <div className="mt-5 grid gap-4 border-t border-border-subtle pt-5 @2xl:grid-cols-2">
      <div className="min-w-0 @2xl:col-span-2">
        <label htmlFor={ids.issuer} className="text-sm font-semibold text-text-primary">Issuer URL</label>
        <input id={ids.issuer} type="url" inputMode="url" autoComplete="off" spellCheck={false} maxLength={500} value={issuer} disabled={busy} onChange={(event) => change({ issuer: event.target.value })}
          placeholder="https://acme.okta.com" aria-describedby={`${ids.issuerHelp}${problem ? ` ${ids.problem}` : ""}`} className={FIELD} />
        <p id={ids.issuerHelp} className="m-0 mt-1.5 text-xs leading-5 text-text-muted">Commons reads the provider’s settings from its discovery document when you save.</p>
      </div>
      <div className="min-w-0">
        <label htmlFor={ids.client} className="text-sm font-semibold text-text-primary">Client id</label>
        <input id={ids.client} type="text" autoComplete="off" spellCheck={false} maxLength={300} value={clientId} disabled={busy} onChange={(event) => change({ clientId: event.target.value })} className={`${FIELD} font-mono`} />
      </div>
      <div className="min-w-0">
        {asksSecret ? <>
          <label htmlFor={ids.secret} className="text-sm font-semibold text-text-primary">{connection ? "New client secret" : "Client secret"}</label>
          <input id={ids.secret} type="password" autoComplete="off" maxLength={1000} value={secret} disabled={busy} aria-describedby={ids.secretHelp}
            onChange={(event) => { setSecret(event.target.value); setMissing(null); saveConnection.reset(); }} className={`${FIELD} font-mono`} />
          <p id={ids.secretHelp} className="m-0 mt-1.5 text-xs leading-5 text-text-muted">Stored encrypted and never shown again.
            {connection ? <> <button type="button" disabled={busy} onClick={() => { setReplacing(false); setSecret(""); setMissing(null); }} className="font-medium text-brand-link underline-offset-4 hover:underline">Keep the saved one</button></> : null}</p>
        </> : <>
          <p className="m-0 text-sm font-semibold text-text-primary">Client secret</p>
          <div className="mt-1.5 flex min-h-10 flex-wrap items-center gap-3">
            <span className="text-sm text-text-muted">Saved and encrypted</span>
            <Button size="sm" disabled={busy} onClick={() => setReplacing(true)}>Replace secret</Button>
          </div>
        </>}
      </div>
      <div className="flex min-w-0 items-start gap-3 @2xl:col-span-2">
        <input id={ids.jit} type="checkbox" checked={jitEnabled} disabled={busy} onChange={(event) => change({ jitEnabled: event.target.checked })} aria-describedby={ids.jitHelp} className="mt-1 size-4 shrink-0 accent-[var(--color-brand-link)]" />
        <div className="min-w-0">
          <label htmlFor={ids.jit} className="text-sm font-semibold text-text-primary">Create accounts for new people at verified domains</label>
          <p id={ids.jitHelp} className="m-0 mt-0.5 text-xs leading-5 text-text-muted">They join as members the first time they sign in with SSO. Off: only people who already have a Commons account can.</p>
        </div>
      </div>
    </div>
    {resets && (view.enabled || view.test) ? <p className="m-0 mt-4 rounded-sm border-l-2 border-attention bg-attention-soft px-3 py-2 text-sm text-attention-text">{view.enabled ? `Saving this turns SSO off${view.required ? " and stops requiring it" : ""} until you pass a new test sign-in.` : "Saving this asks for a new test sign-in."}</p> : null}
    {problem ? <p id={ids.problem} role="alert" className="m-0 mt-4 text-sm text-danger wrap-anywhere">{problem}</p> : null}
    <div className="mt-5 flex flex-wrap gap-2 border-t border-border-subtle pt-4">
      <Button type="submit" variant="primary" disabled={busy || !dirty}>{busy ? "Checking the issuer…" : "Save connection"}</Button>
      {connection ? <Button variant="ghost" disabled={busy} onClick={onRemove}>Remove connection</Button> : null}
    </div>
  </form>;
}
