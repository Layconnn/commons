"use client";

import { Check, Copy, KeyRound, Plus } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState, type FormEvent } from "react";

import type { ApiTokenView, CreatedToken, ScimView } from "@repo/validators/enterprise";

import { timeAgo } from "@/components/activity/RecentActivity";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { TokenReveal } from "@/components/integrations/TokenReveal";
import { ConfirmDialog } from "@/components/integrations/webhooks/ConfirmDialog";
import { Button, ButtonLink } from "@/components/ui/Button";
import { scimError, useScim } from "@/hooks/useScim";
import { SCIM_TOKENS_PER_WORKSPACE, TOKEN_NAME_MAX } from "@/lib/enterprise/limits";

// Organization, SCIM (H7 FRD, F10.1, FR-64): the address an identity provider
// calls, the tokens it calls with, and what its requests do. Live: sso.changed
// refetches the page, so a token added or revoked shows in every open tab.

const dateLabel = (value: Date | string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
const field = "min-h-10 w-full min-w-0 pointer-coarse:min-h-11 rounded-sm border border-control-border px-3 text-text-primary";

function BaseUrl({ value }: { value: string }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopy("copied");
    } catch {
      input.current?.select();
      setCopy("failed");
    }
  };
  return <div className="max-w-3xl">
    <label htmlFor={id} className="type-canopy-label m-0 block">Base URL</label>
    <p id={`${id}-help`} className="m-0 mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">Paste this into your identity provider&rsquo;s provisioning settings, with a token from below as the bearer token.</p>
    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
      <input ref={input} id={id} readOnly value={value} aria-describedby={`${id}-help`} onFocus={(event) => event.target.select()} spellCheck={false} className={`${field} bg-surface-subtle font-mono text-xs`} />
      <Button aria-label="Copy base URL" icon={copy === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} onClick={() => void copyUrl()}>{copy === "copied" ? "Copied" : "Copy"}</Button>
    </div>
    <p role="status" className={copy === "failed" ? "m-0 mt-2 text-xs text-text-secondary" : "sr-only"}>{copy === "copied" ? "Base URL copied." : copy === "failed" ? "Copying didn't work. The address is selected; copy it with your keyboard." : ""}</p>
  </div>;
}

const STEPS: Readonly<Record<ScimView["missing"][number], string>> = {
  domain: "Verify your email domain. SCIM only adds people at domains you have proved are yours.",
  connection: "Save a single sign-on connection. Accounts SCIM creates have no password, so that is how they sign in.",
};

function Missing({ workspaceId, missing }: { workspaceId: string; missing: ScimView["missing"] }) {
  return <section aria-labelledby="scim-before" className="rounded-sm border border-border-subtle bg-surface p-5">
    <h2 id="scim-before" className="m-0 text-base font-semibold text-text-primary">Before you can add a token</h2>
    <ul className="m-0 mt-3 list-disc space-y-1.5 pl-5 text-sm leading-6 text-text-secondary">{missing.map((step) => <li key={step}>{STEPS[step]}</li>)}</ul>
    <ButtonLink href={`/workspace/${workspaceId}/settings/sso`} className="mt-4">Open Domains and SSO</ButtonLink>
  </section>;
}

function TokenRow({ token, now, onRevoke }: { token: ApiTokenView; now: number; onRevoke: () => void }) {
  return <li className="flex min-w-0 flex-col gap-3 border-t border-border-subtle px-4 py-4 first:border-t-0 sm:flex-row sm:items-center sm:justify-between sm:px-5">
    <div className="min-w-0">
      <h3 className="m-0 text-sm font-semibold text-text-primary wrap-anywhere">{token.name}</h3>
      <p className="m-0 mt-1 font-mono text-xs text-text-secondary wrap-anywhere">{token.prefix}{token.lastFour}</p>
      <p className="m-0 mt-1.5 text-xs leading-5 text-text-muted wrap-anywhere">
        Created <time dateTime={new Date(token.createdAt).toISOString()}>{dateLabel(token.createdAt)}</time>{token.owner ? ` by ${token.owner.label}` : null}
        {" · "}{token.lastUsedAt ? <>Last used <time dateTime={new Date(token.lastUsedAt).toISOString()}>{timeAgo(token.lastUsedAt, now)}</time></> : "Never used"}
      </p>
    </div>
    <Button size="sm" className="self-start text-danger sm:self-center" aria-label={`Revoke ${token.name}`} onClick={onRevoke}>Revoke</Button>
  </li>;
}

function NewTokenDialog({ pending, error, created, onCreate, onClose }: { pending: boolean; error: string | null; created: CreatedToken | null; onCreate: (name: string) => void; onClose: () => void }) {
  const id = useId();
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const problem = tried && !name.trim() ? "Give the token a name." : null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTried(true);
    if (!pending && name.trim()) onCreate(name.trim());
  };
  // A key remounts the dialog for its second step, so focus moves to Copy.
  if (created) {
    return <Modal key="created" title="Your new token" description={<>“{created.token.name}” is ready. Paste it into your identity provider.</>} onClose={onClose} initialFocus="[data-copy-secret]">
      <TokenReveal label="Token" secret={created.secret} onDone={onClose} />
    </Modal>;
  }
  return <Modal key="new" title="New SCIM token" description="Your identity provider uses it to add, update and remove members of this workspace." onClose={onClose} busy={pending}>
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div>
        <label htmlFor={id} className="block text-sm font-semibold text-text-primary">Name</label>
        <input id={id} value={name} maxLength={TOKEN_NAME_MAX} autoComplete="off" disabled={pending} placeholder="Okta" onChange={(event) => setName(event.target.value)} aria-invalid={Boolean(problem)} aria-describedby={problem ? `${id}-problem` : undefined} className={`${field} mt-1.5 bg-surface text-sm disabled:opacity-60`} />
        {problem ? <p id={`${id}-problem`} role="alert" className="m-0 mt-1.5 text-xs text-danger">{problem}</p> : null}
      </div>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={pending}>{pending ? "Creating..." : "Create token"}</Button>
      </div>
    </form>
  </Modal>;
}

const WHAT_IT_DOES = [
  ["Adding someone", "People at your verified domains join as members. Someone with a Commons account keeps it, and is told. Anyone else gets a managed account that signs in with single sign-on."],
  ["Deactivating someone", "They leave the workspace at once and their sessions end. What they wrote stays, under their name. A managed account that belongs to no other workspace closes."],
  ["What it can’t do", "It can’t remove the workspace owner, change anyone’s email or role, or reach people outside this workspace. Groups aren’t supported."],
] as const;

export function ScimSettings({ workspaceId }: { workspaceId: string }) {
  const { view, create, revoke } = useScim(workspaceId);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revoking, setRevoking] = useState<ApiTokenView | null>(null);
  // Read once per mount, so "last used" doesn't change under the reader.
  const [now] = useState(() => Date.now());

  if (view.isLoading) return <LoadingState label="Loading SCIM…" />;
  if (!view.data) return <ErrorState title="Could not load SCIM" description="Please try again in a moment." onRetry={() => void view.refetch()} retrying={view.isFetching} />;
  const { baseUrl, missing, requirementsMet, tokens } = view.data;
  const full = tokens.length >= SCIM_TOKENS_PER_WORKSPACE;
  const open = () => { create.reset(); setCreated(null); setAdding(true); };
  const add = <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} disabled={full || !requirementsMet} onClick={open}>New token</Button>;

  return <div className="space-y-9">
    {requirementsMet ? null : <Missing workspaceId={workspaceId} missing={missing} />}
    <BaseUrl value={baseUrl} />
    <section aria-labelledby="scim-tokens">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
        <h2 id="scim-tokens" className="type-canopy-label m-0">{tokens.length ? `Tokens · ${tokens.length} of ${SCIM_TOKENS_PER_WORKSPACE}` : "Tokens"}</h2>
        {tokens.length ? add : null}
      </div>
      {full ? <p className="m-0 mt-2 text-[0.8125rem] text-text-muted">This workspace has the most SCIM tokens it can. Revoke one to add another.</p> : null}
      {tokens.length ? <ul aria-label="SCIM tokens" className="m-0 mt-3 list-none overflow-hidden rounded-sm border border-border-subtle bg-surface p-0 shadow-card">
        {tokens.map((token) => <TokenRow key={token.id} token={token} now={now} onRevoke={() => { revoke.reset(); setRevoking(token); }} />)}
      </ul> : <div className="mt-3 flex flex-col items-center gap-3 rounded-sm border border-dashed border-border px-6 py-12 text-center">
        <KeyRound size={20} aria-hidden="true" className="text-text-muted" />
        <p className="m-0 max-w-[46ch] text-sm leading-6 text-text-secondary">No tokens yet. A token lets your identity provider keep this workspace&rsquo;s members up to date.</p>
        {add}
      </div>}
      <p className="m-0 mt-4 text-sm text-text-secondary">Everything done with these tokens is in the audit log. <Link href={`/workspace/${workspaceId}/settings/audit?via=SCIM`} className="font-medium text-brand-link underline underline-offset-2">See recent SCIM changes</Link></p>
    </section>
    <section aria-label="What SCIM does" className="grid gap-3 md:grid-cols-3">
      {WHAT_IT_DOES.map(([title, text]) => <div key={title} className="rounded-sm border border-border-subtle bg-surface p-4">
        <h2 className="m-0 text-sm font-semibold text-text-primary">{title}</h2>
        <p className="m-0 mt-1 text-[0.8125rem] leading-6 text-text-secondary">{text}</p>
      </div>)}
    </section>
    {adding ? <NewTokenDialog
      pending={create.isPending} error={scimError(create.error, "Could not create the token. Try again.")} created={created}
      onCreate={(name) => create.mutate({ workspaceId, name }, { onSuccess: setCreated })}
      // The token is forgotten here too once it has been shown.
      onClose={() => { setAdding(false); setCreated(null); create.reset(); }}
    /> : null}
    {revoking ? <ConfirmDialog
      title={`Revoke ${revoking.name}?`} confirm="Revoke token" working="Revoking..." danger busy={revoke.isPending}
      error={scimError(revoke.error, "Could not revoke the token. Try again.")}
      onConfirm={() => revoke.mutate({ workspaceId, tokenId: revoking.id }, { onSuccess: () => setRevoking(null) })} onClose={() => setRevoking(null)}
    >Your identity provider can&rsquo;t add, update or remove anyone with this token any more. Members stay as they are.</ConfirmDialog> : null}
  </div>;
}
