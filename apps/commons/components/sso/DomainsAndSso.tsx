"use client";

import { BadgeCheck, Globe, Trash2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useId, useState, type FormEvent, type ReactNode } from "react";

import type { DomainView, SsoView } from "@repo/validators/enterprise";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { ConfirmDialog } from "@/components/integrations/webhooks/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { DOMAINS_PER_WORKSPACE } from "@/lib/enterprise/limits";
import { SSO_FAILURES, isSsoFailure } from "@/lib/enterprise/sso-messages";
import { ConnectionForm } from "./ConnectionForm";
import { RequireSsoDialog } from "./RequireSsoDialog";
import { VerifyDomainDialog, When } from "./VerifyDomainDialog";
import { ssoError, useSso, useSsoActions } from "./useSso";

const time = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

// What people type or paste: a domain, an address or a web page of it. The
// URL parser turns an international name into its ASCII form.
export function domainFrom(input: string): string | null {
  const value = input.trim().replace(/^[a-z]+:\/\//i, "").replace(/^.*@/, "").replace(/[/?#].*$/, "");
  try {
    const host = new URL(`https://${value}`).hostname;
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

function Domains({ view }: { view: SsoView }) {
  const id = useId();
  const { addDomain, checkDomain, removeDomain } = useSsoActions(view.workspaceId);
  const [now] = useState(() => Date.now());
  const [name, setName] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const [removing, setRemoving] = useState<DomainView | null>(null);
  // The domain whose record is open; it closes by itself once verified.
  const [verifying, setVerifying] = useState<string | null>(null);
  const pending = view.domains.find((domain) => domain.domain === verifying && !domain.verifiedAt);
  const justVerified = view.domains.find((domain) => domain.domain === verifying && domain.verifiedAt);
  const full = view.domains.length >= DOMAINS_PER_WORKSPACE;
  const problem = invalid ?? ssoError(addDomain.error, "Could not add the domain. Please try again.");
  const lastVerified = Boolean(removing?.verifiedAt) && view.domains.filter((domain) => domain.verifiedAt).length === 1;

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (addDomain.isPending) return;
    const domain = domainFrom(name);
    if (!domain) { setInvalid("Enter a domain such as acme.com."); return; }
    setInvalid(null);
    addDomain.mutate({ workspaceId: view.workspaceId, domain }, { onSuccess: () => { setName(""); checkDomain.reset(); setVerifying(domain); } });
  };

  return <section aria-labelledby={`${id}-title`} className="@container min-w-0">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id={`${id}-title`} className="type-card-title m-0">Verified domains</h2>
      <p className="m-0 text-xs text-text-muted">{view.domains.length} of {DOMAINS_PER_WORKSPACE}</p>
    </div>
    <p className="m-0 mt-1.5 max-w-[70ch] text-sm leading-6 text-text-muted">Prove that your organization owns its email domain. Single sign-on works only for addresses at a verified domain.</p>
    {justVerified ? <p role="status" className="m-0 mt-3 border-l-[3px] border-success bg-callout px-3 py-2 text-sm text-text-primary wrap-anywhere">{justVerified.domain} is verified.</p> : null}
    {view.domains.length ? <div className="mt-4"><DataTable
      label="Domains"
      rows={view.domains}
      rowKey={(domain) => domain.id}
      rowName={(domain) => domain.domain}
      columns={[
        { key: "domain", header: "Domain", cell: (domain) => <RowTitle icon={<Globe size={16} aria-hidden="true" />}>{domain.domain}</RowTitle> },
        { key: "status", header: "Status", width: "w-36", cell: (domain) => <StatusPill tone={domain.verifiedAt ? "decided" : domain.verifiedElsewhere ? "attention" : "proposal"}>{domain.verifiedAt ? "Verified" : domain.verifiedElsewhere ? "Used elsewhere" : "Waiting for DNS"}</StatusPill> },
        { key: "verified", header: "Verified", width: "w-36", from: "lg", cell: (domain) => domain.verifiedAt ? <When value={domain.verifiedAt} /> : "Not yet" },
        { key: "checked", header: "Last checked", from: "details", cell: (domain) => domain.lastCheckedAt ? <When value={domain.lastCheckedAt} /> : "Not yet" },
      ]}
      details="button"
      button={(domain) => domain.verifiedAt ? null : { key: "verify", label: "Verify", icon: BadgeCheck, onSelect: () => { checkDomain.reset(); setVerifying(domain.domain); } }}
      actions={(domain) => [{ key: "remove", label: "Remove", icon: Trash2, danger: true, onSelect: () => { removeDomain.reset(); setRemoving(domain); } }]}
    /></div> : null}
    {full ? <p className="m-0 mt-3 text-sm text-text-muted">This workspace has the most domains it can. Remove one to add another.</p> : <form onSubmit={add} noValidate className="mt-4">
      <label htmlFor={id} className="text-sm font-semibold text-text-primary">Add a domain</label>
      <div className="mt-1.5 flex max-w-xl flex-col gap-2 @md:flex-row">
        <input id={id} type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={253} value={name} placeholder="acme.com"
          onChange={(event) => { setName(event.target.value); setInvalid(null); addDomain.reset(); }} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-problem` : undefined}
          className="min-h-10 w-full min-w-0 pointer-coarse:min-h-11 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary" />
        <Button type="submit" disabled={addDomain.isPending}>{addDomain.isPending ? "Adding…" : "Add domain"}</Button>
      </div>
      {problem ? <p id={`${id}-problem`} role="alert" className="m-0 mt-2 text-sm text-danger">{problem}</p> : null}
    </form>}
    {pending ? <VerifyDomainDialog key={pending.id} domain={pending} now={now} checking={checkDomain.isPending} checked={checkDomain.isSuccess}
      problem={ssoError(checkDomain.error, "Could not check the domain. Please try again.")} onClose={() => setVerifying(null)}
      onCheck={() => checkDomain.mutate({ workspaceId: view.workspaceId, domainId: pending.id })} /> : null}
    {removing ? <ConfirmDialog title={`Remove ${removing.domain}?`} confirm="Remove domain" working="Removing…" danger busy={removeDomain.isPending} error={ssoError(removeDomain.error, "Could not remove the domain. Please try again.")}
      onClose={() => setRemoving(null)} onConfirm={() => removeDomain.mutate({ workspaceId: view.workspaceId, domainId: removing.id }, { onSuccess: () => setRemoving(null) })}>
      {removing.verifiedAt ? <p className="m-0">People at {removing.domain} can’t use SSO here until it is verified again.{lastVerified && view.required ? " It is your last verified domain, so SSO is no longer required either." : ""}</p> : <p className="m-0">Its DNS record stops working. You can add the domain again later with a new record.</p>}
    </ConfirmDialog> : null}
  </section>;
}

function Step({ title, state, children }: { title: string; state: ReactNode; children: ReactNode }) {
  return <li className="border-t border-border py-4 first:border-t-0">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h3 className="m-0 text-sm font-semibold text-text-primary">{title}</h3>{state}</div>
    {children}
  </li>;
}

const stepText = "m-0 mt-1 max-w-[60ch] text-xs leading-6 text-text-secondary";

// Test, turn on, require, in that order (F9.2, F9.3).
function Steps({ view, result, onStale }: { view: SsoView; result: string | null; onStale: () => void }) {
  const id = useId();
  const { startTest, setEnabled, setRequired } = useSsoActions(view.workspaceId);
  const [leaving, setLeaving] = useState(false);
  const [asking, setAsking] = useState<"require" | "off" | null>(null);
  const verified = view.domains.filter((domain) => domain.verifiedAt).map((domain) => domain.domain);
  const { workspaceId, test, enabled, required } = view;
  const waits = !verified.length ? "Verify a domain first." : !view.connection ? "Save the connection first." : null;
  const starting = () => { onStale(); startTest.reset(); setEnabled.reset(); setRequired.reset(); };

  const runTest = () => {
    starting();
    setLeaving(true);
    startTest.mutate({ workspaceId }, { onSuccess: ({ url }) => window.location.assign(url), onError: () => setLeaving(false) });
  };
  const toggle = (on: boolean) => {
    starting();
    setEnabled.mutate({ workspaceId, enabled: on }, { onSuccess: () => setAsking(null) });
  };
  const require = (on: boolean) => {
    starting();
    setRequired.mutate({ workspaceId, required: on }, { onSuccess: () => setAsking(null) });
  };
  const problem = ssoError(startTest.error, "Could not start the test. Please try again.") ?? (asking ? null : ssoError(setEnabled.error ?? setRequired.error));
  const passed = result === "passed" && test;
  const failure = isSsoFailure(result) ? SSO_FAILURES[result] : null;

  return <section aria-labelledby={`${id}-title`} className="min-w-0">
    <h2 id={`${id}-title`} className="type-card-title m-0">Turn it on</h2>
    <div aria-live="polite" className="empty:hidden">
      {passed ? <p role="status" className="m-0 mt-3 border-l-[3px] border-success bg-callout px-3 py-2 text-sm text-text-primary wrap-anywhere">Test passed: signed in as {test.email}</p> : null}
    </div>
    {failure ? <p role="alert" className="m-0 mt-3 border-l-[3px] border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">Test didn’t pass. {failure}</p> : null}
    {problem ? <p role="alert" className="m-0 mt-3 border-l-[3px] border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{problem}</p> : null}
    <ol className="m-0 mt-4 list-none border-y border-border p-0">
      <Step title="Test sign-in" state={<StatusPill tone={test ? "decided" : "neutral"}>{test ? "Passed" : "Not tested"}</StatusPill>}>
        <p className={stepText}>{test ? <>Signed in as <span className="wrap-anywhere">{test.email}</span>, tested by {test.testedBy.label} on <time dateTime={new Date(test.testedAt).toISOString()}>{time.format(new Date(test.testedAt))}</time>.</>
          : waits ?? "Opens your identity provider in this tab and comes back with the result. Nobody is signed in or created."}</p>
        <Button size="sm" className="mt-3" variant={test ? "secondary" : "primary"} disabled={Boolean(waits) || leaving} onClick={runTest}>{leaving ? "Opening your provider…" : test ? "Test again" : "Test sign-in"}</Button>
      </Step>
      <Step title="Single sign-on" state={<StatusPill tone={enabled ? "decided" : "neutral"}>{enabled ? "On" : "Off"}</StatusPill>}>
        <p className={stepText}>{enabled ? "People at your verified domains can choose Continue with SSO." : test ? "Let people at your verified domains choose Continue with SSO. Their other ways to sign in keep working." : "Pass a test sign-in first."}</p>
        {enabled ? <Button size="sm" className="mt-3" disabled={setEnabled.isPending} onClick={() => { starting(); setAsking("off"); }}>Turn off SSO</Button>
          : <Button size="sm" className="mt-3" variant={test ? "primary" : "secondary"} disabled={!test || Boolean(waits) || setEnabled.isPending} onClick={() => toggle(true)}>{setEnabled.isPending ? "Turning on…" : "Turn on SSO"}</Button>}
      </Step>
      <Step title="Require SSO" state={<StatusPill tone={required ? "decided" : "neutral"}>{required ? "Required" : "Not required"}</StatusPill>}>
        <p className={stepText}>{required ? <>Members at {verified.join(", ")} sign in only with SSO. You keep your usual sign-in as the owner.</>
          : enabled ? "Stop passwords, Google and GitHub for members at your verified domains. You keep your usual sign-in as the owner." : "Turn on SSO first."}</p>
        {required ? <Button size="sm" className="mt-3" disabled={setRequired.isPending} onClick={() => require(false)}>{setRequired.isPending ? "Saving…" : "Stop requiring SSO"}</Button>
          : <Button size="sm" className="mt-3" disabled={!enabled || !verified.length || setRequired.isPending} onClick={() => { starting(); setAsking("require"); }}>Require SSO…</Button>}
      </Step>
    </ol>
    <p className="m-0 mt-3 max-w-[60ch] text-xs leading-5 text-text-muted">Your identity provider handles two-step sign-in for SSO. Your own password sign-in keeps the two-step you set up in Commons.</p>
    {asking === "require" ? <RequireSsoDialog domains={verified} affected={view.affectedMembers} busy={setRequired.isPending} error={ssoError(setRequired.error)} onClose={() => setAsking(null)} onConfirm={() => require(true)} /> : null}
    {asking === "off" ? <ConfirmDialog title="Turn off SSO?" confirm="Turn off SSO" working="Turning off…" danger busy={setEnabled.isPending} error={ssoError(setEnabled.error)} onClose={() => setAsking(null)} onConfirm={() => toggle(false)}>
      <p className="m-0">Continue with SSO stops working{required ? " and is no longer required" : ""}. People whose account was created by SSO have no other way to sign in until you turn it on again. Open sessions stay.</p>
    </ConfirmDialog> : null}
  </section>;
}

// Organization, Domains and SSO (H7 FRD, F9, FR-56 to FR-63): the domains on
// one side with the connection under them, and the switches beside. The
// owner's page. Live: sso.changed.
export function DomainsAndSso({ workspaceId }: { workspaceId: string }) {
  const sso = useSso(workspaceId);
  const { removeConnection } = useSsoActions(workspaceId);
  // The callback of a test comes back with its result in the address.
  const returned = useSearchParams().get("test");
  const [stale, setStale] = useState(false);
  const [removing, setRemoving] = useState(false);
  if (!sso.data) {
    return sso.error
      ? <ErrorState title="Could not load domains and SSO" description="Please try again in a moment." onRetry={() => void sso.refetch()} retrying={sso.isFetching} />
      : <LoadingState label="Loading Domains and SSO…" />;
  }
  const view = sso.data;
  return <div className="@container min-w-0">
    <div className="grid min-w-0 gap-10 @5xl:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
      <div className="min-w-0 space-y-10">
        <Domains view={view} />
        <section aria-labelledby="sso-connection" className="@container min-w-0">
          <h2 id="sso-connection" className="type-card-title m-0">Identity provider</h2>
          <p className="m-0 mb-4 mt-1.5 max-w-[70ch] text-sm leading-6 text-text-muted">One OpenID Connect connection, for example Okta, Microsoft Entra ID or Google Workspace.</p>
          <ConnectionForm view={view} onSaved={() => setStale(true)} onRemove={() => { removeConnection.reset(); setRemoving(true); }} />
        </section>
      </div>
      <div className="min-w-0 @5xl:sticky @5xl:top-24 @5xl:self-start"><Steps view={view} result={stale ? null : returned} onStale={() => setStale(true)} /></div>
    </div>
    {removing ? <ConfirmDialog title="Remove the connection?" confirm="Remove connection" working="Removing…" danger busy={removeConnection.isPending} error={ssoError(removeConnection.error, "Could not remove the connection. Please try again.")}
      onClose={() => setRemoving(false)} onConfirm={() => removeConnection.mutate({ workspaceId }, { onSuccess: () => { setRemoving(false); setStale(true); } })}>
      <p className="m-0">{view.enabled ? `SSO turns off${view.required ? " and is no longer required" : ""}. People whose account was created by SSO have no other way to sign in until you connect a provider again.` : "Commons forgets the issuer, client id and secret."}</p>
    </ConfirmDialog> : null}
  </div>;
}
