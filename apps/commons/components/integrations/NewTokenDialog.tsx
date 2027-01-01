"use client";

import { useId, useState, type FormEvent } from "react";

import type { ApiScope, CreatedToken } from "@repo/validators/enterprise";

import { Modal } from "@/components/common/Modal";
import { TokenReveal } from "@/components/integrations/TokenReveal";
import { Button } from "@/components/ui/Button";
import { API_SCOPE_DESCRIPTIONS, API_SCOPE_LABELS } from "@/lib/enterprise/api-scopes";

export type TokenExpiry = 30 | 90 | 365;
export type NewToken<Scope extends ApiScope> = { name: string; scopes: Scope[]; expiresInDays: TokenExpiry; workspaceIds: "all" | string[] };

const field = "mt-1.5 min-h-10 w-full pointer-coarse:min-h-11 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary disabled:opacity-60";
const choice = "flex min-w-0 cursor-pointer items-start gap-3 px-3.5 py-3 has-disabled:cursor-not-allowed has-disabled:opacity-60";
const box = "mt-0.5 size-4 shrink-0 accent-[var(--brand-action)]";
const group = "mt-1.5 divide-y divide-border-subtle rounded-sm border border-border-subtle";

// Creating a token (H7 FRD, F6.1): its name, where it works, what it may do
// and when it ends; then the token itself, once. Personal tokens choose their
// workspaces, workspace tokens don't.
export function NewTokenDialog<Scope extends ApiScope>({ title, description, scopes, workspaces, moreWorkspaces, pending, error, created, onCreate, onClose }: {
  title: string;
  description: string;
  // unavailable: why the viewer can't give this one.
  scopes: ReadonlyArray<{ scope: Scope; unavailable?: string }>;
  workspaces?: ReadonlyArray<{ id: string; name: string }>;
  moreWorkspaces?: { load: () => void; loading: boolean };
  pending: boolean;
  error: string | null;
  created: CreatedToken | null;
  onCreate: (token: NewToken<Scope>) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<Scope[]>(scopes.filter((item) => item.scope === "read").map((item) => item.scope));
  const [everywhere, setEverywhere] = useState(false);
  const [workspaceIds, setWorkspaceIds] = useState<string[]>(workspaces?.length === 1 ? [workspaces[0]!.id] : []);
  const [expiresInDays, setExpiresInDays] = useState<TokenExpiry>(90);
  const [tried, setTried] = useState(false);

  const problems = {
    name: name.trim() ? null : "Give the token a name.",
    workspaces: !workspaces || everywhere || workspaceIds.length ? null : "Choose at least one workspace.",
    scopes: chosen.length ? null : "Choose at least one thing it can do.",
  };
  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTried(true);
    if (pending || problems.name || problems.workspaces || problems.scopes) return;
    onCreate({ name: name.trim(), scopes: chosen, expiresInDays, workspaceIds: everywhere ? "all" : workspaceIds });
  };
  const problem = (key: keyof typeof problems) => (tried && problems[key] ? <p id={`${id}-${key}`} role="alert" className="mt-1.5 text-xs font-normal text-danger">{problems[key]}</p> : null);

  // A key remounts the dialog for its second step, so focus moves to Copy.
  if (created) {
    return <Modal key="created" title="Your new token" description={<>“{created.token.name}” is ready.</>} onClose={onClose} initialFocus="[data-copy-secret]">
      <TokenReveal label="Token" secret={created.secret} onDone={onClose} />
    </Modal>;
  }
  return <Modal key="new" title={title} description={description} onClose={onClose} busy={pending}>
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div>
        <label htmlFor={`${id}-field`} className="block text-sm font-semibold text-text-primary">Name</label>
        <input id={`${id}-field`} value={name} maxLength={60} autoComplete="off" disabled={pending} onChange={(event) => setName(event.target.value)} placeholder="Weekly report script" aria-invalid={tried && Boolean(problems.name)} aria-describedby={tried && problems.name ? `${id}-name` : undefined} className={field} />
        {problem("name")}
      </div>

      {workspaces ? <fieldset disabled={pending} aria-describedby={tried && problems.workspaces ? `${id}-workspaces` : undefined}>
        <legend className="text-sm font-semibold text-text-primary">Workspaces</legend>
        <div className={group}>
          <label className={choice}>
            <input type="checkbox" checked={everywhere} onChange={() => setEverywhere(!everywhere)} className={box} />
            <span className="min-w-0 text-sm text-text-primary">All your workspaces<span className="mt-0.5 block text-xs leading-5 text-text-muted">Including ones you join later.</span></span>
          </label>
          {everywhere ? null : <div className="max-h-44 divide-y divide-border-subtle overflow-y-auto">
            {workspaces.map((workspace) => <label key={workspace.id} className={choice}>
              <input type="checkbox" checked={workspaceIds.includes(workspace.id)} onChange={() => setWorkspaceIds(toggle(workspaceIds, workspace.id))} className={box} />
              <span className="min-w-0 wrap-anywhere text-sm text-text-primary">{workspace.name}</span>
            </label>)}
            {moreWorkspaces ? <div className="p-2"><Button size="sm" variant="ghost" disabled={moreWorkspaces.loading} onClick={moreWorkspaces.load}>{moreWorkspaces.loading ? "Loading..." : "Show more workspaces"}</Button></div> : null}
          </div>}
        </div>
        {problem("workspaces")}
      </fieldset> : null}

      <fieldset disabled={pending} aria-describedby={tried && problems.scopes ? `${id}-scopes` : undefined}>
        <legend className="text-sm font-semibold text-text-primary">What it can do</legend>
        <div className={group}>
          {scopes.map(({ scope, unavailable }) => <label key={scope} className={choice}>
            <input type="checkbox" checked={chosen.includes(scope)} disabled={Boolean(unavailable)} onChange={() => setChosen(toggle(chosen, scope))} className={box} />
            <span className="min-w-0 text-sm text-text-primary">{API_SCOPE_LABELS[scope]} <code className="font-mono text-xs text-text-muted">{scope}</code><span className="mt-0.5 block text-xs leading-5 text-text-muted">{unavailable ?? API_SCOPE_DESCRIPTIONS[scope]}</span></span>
          </label>)}
        </div>
        {problem("scopes")}
      </fieldset>

      <label className="block text-sm font-semibold text-text-primary">Expires after
        <select value={expiresInDays} disabled={pending} onChange={(event) => setExpiresInDays(Number(event.target.value) as TokenExpiry)} className={field}>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
          <option value={365}>1 year</option>
        </select>
      </label>

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" className="min-h-10" onClick={onClose} disabled={pending}>Cancel</Button>
        <Button type="submit" variant="primary" className="min-h-10" disabled={pending}>{pending ? "Creating..." : "Create token"}</Button>
      </div>
    </form>
  </Modal>;
}
