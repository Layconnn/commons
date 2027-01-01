"use client";

import { useState } from "react";

import type { ApiTokenView } from "@repo/validators/enterprise";

import { timeAgo } from "@/components/activity/RecentActivity";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { API_SCOPE_LABELS } from "@/lib/enterprise/api-scopes";

const dateLabel = (value: Date | string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
const Time = ({ value, text }: { value: Date | string; text: string }) => <time dateTime={new Date(value).toISOString()} title={new Date(value).toLocaleString("en")}>{text}</time>;

function places(token: ApiTokenView): string {
  if (token.workspaces === "all") return "All workspaces";
  return token.workspaces.map((workspace) => workspace.name).join(", ") || "No workspace you're in";
}

// Tokens as rows (H7 FRD, F6): name and prefix, what they can do, where, and
// when they were created, last used and end. Never the token itself. Revoke
// asks first, in the row.
export function TokenList({ label, tokens, showPlaces = false, warning, revoking, failed, onRevoke }: {
  label: string;
  tokens: readonly ApiTokenView[];
  showPlaces?: boolean;
  // What revoking does, before the button that does it.
  warning: string;
  revoking: boolean;
  failed: boolean;
  onRevoke: (token: ApiTokenView, done: () => void) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  // Read once per mount: an expiry passing while the page is open shows on the next refresh.
  const [now] = useState(() => Date.now());
  return <>
    <ul aria-label={label} className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-sm border border-border-subtle bg-surface p-0">
      {tokens.map((token) => {
        const expired = token.expiresAt !== null && new Date(token.expiresAt).getTime() <= now;
        return <li key={token.id} className="min-w-0 px-5 py-4">
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                <span className="wrap-anywhere">{token.name}</span>
                {expired ? <StatusPill tone="replaced">Expired</StatusPill> : token.blockedHere ? <StatusPill tone="replaced">Revoked here</StatusPill> : null}
              </p>
              <p className="mt-1 font-mono text-xs text-text-muted wrap-anywhere">{token.prefix}{token.lastFour}</p>
              <p className="mt-2 flex flex-wrap gap-1.5">{token.scopes.map((scope) => <StatusPill key={scope} tone="neutral">{API_SCOPE_LABELS[scope]}</StatusPill>)}</p>
              <p className="mt-2 text-xs leading-5 text-text-muted wrap-anywhere">
                {token.owner ? <>{token.owner.label} · </> : null}
                {showPlaces ? <>{places(token)} · </> : null}
                Created <Time value={token.createdAt} text={dateLabel(token.createdAt)} />
                {" · "}{token.lastUsedAt ? <>Last used <Time value={token.lastUsedAt} text={timeAgo(token.lastUsedAt, now)} /></> : "Never used"}
                {token.expiresAt ? <>{" · "}{expired ? "Expired" : "Expires"} <Time value={token.expiresAt} text={dateLabel(token.expiresAt)} /></> : null}
              </p>
              {token.blockedIn?.length ? <p className="mt-1 text-xs leading-5 text-text-secondary wrap-anywhere">Revoked by an admin in {token.blockedIn.join(", ")}.</p> : null}
            </div>
            {confirming === token.id || token.blockedHere ? null : <Button size="sm" className="self-start text-danger" aria-label={`Revoke ${token.name}`} onClick={() => setConfirming(token.id)}>Revoke</Button>}
          </div>
          {confirming === token.id ? <div role="group" aria-label={`Confirm revoking ${token.name}`} className="mt-3 flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
            <span className="min-w-0 flex-1 text-sm text-text-secondary">{warning}</span>
            <Button size="sm" variant="danger" autoFocus disabled={revoking} onClick={() => onRevoke(token, () => setConfirming(null))}>{revoking ? "Revoking..." : "Revoke token"}</Button>
            <Button size="sm" variant="ghost" disabled={revoking} onClick={() => setConfirming(null)}>Keep</Button>
          </div> : null}
        </li>;
      })}
    </ul>
    {failed ? <p role="alert" className="mt-3 text-sm text-danger">Could not revoke that token. Try again.</p> : null}
  </>;
}
