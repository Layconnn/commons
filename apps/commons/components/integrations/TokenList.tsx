"use client";

import { Ban, KeyRound } from "lucide-react";
import { useState } from "react";

import type { ApiTokenView } from "@repo/validators/enterprise";

import { timeAgo } from "@/components/activity/RecentActivity";
import { ActionModal } from "@/components/common/ActionModal";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowTitle, type DataColumn } from "@/components/ui/DataTable";
import { API_SCOPE_LABELS } from "@/lib/enterprise/api-scopes";

const dateLabel = (value: Date | string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
const Time = ({ value, text }: { value: Date | string; text: string }) => <time dateTime={new Date(value).toISOString()} title={new Date(value).toLocaleString("en")}>{text}</time>;

function places(token: ApiTokenView): string {
  if (token.workspaces === "all") return "All workspaces";
  return token.workspaces.map((workspace) => workspace.name).join(", ") || "No workspace you're in";
}

// Tokens (H7 FRD, F6, F10): name, when they end and were last used, what they
// can do and where. Never the token itself; the details name its first and
// last characters, to tell two apart. Revoke asks first, in its own dialog.
export function TokenList({ label, tokens, showPlaces = false, showScopes = true, warning, revoking, error, onAsk, onRevoke }: {
  label: string;
  tokens: readonly ApiTokenView[];
  showPlaces?: boolean;
  /** SCIM tokens have no scopes to choose, and never end. */
  showScopes?: boolean;
  // What revoking does, in its dialog.
  warning: string;
  revoking: boolean;
  error: string | null;
  /** Clears the last failure before the dialog opens. */
  onAsk: () => void;
  onRevoke: (token: ApiTokenView, done: () => void) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  // Read once per mount: an expiry passing while the page is open shows on the next refresh.
  const [now] = useState(() => Date.now());
  const close = () => setConfirming(null);
  const expired = (token: ApiTokenView) => token.expiresAt !== null && new Date(token.expiresAt).getTime() <= now;
  const current = tokens.find((token) => token.id === confirming && !token.blockedHere);
  const columns: [DataColumn<ApiTokenView>, ...DataColumn<ApiTokenView>[]] = [
    { key: "name", header: "Token", cell: (token) => <RowTitle icon={<KeyRound size={16} aria-hidden="true" />}>{token.name}</RowTitle> },
    { key: "identifier", header: "Identifier", from: "details", cell: (token) => <span className="font-mono text-xs">{token.prefix}{token.lastFour}</span> },
    ...(showScopes ? [{ key: "ends", header: "Ends", width: "w-32", from: "sm" as const, cell: (token: ApiTokenView) => expired(token) ? <StatusPill tone="replaced">Expired</StatusPill> : token.blockedHere ? <StatusPill tone="replaced">Revoked here</StatusPill> : token.expiresAt ? <Time value={token.expiresAt} text={dateLabel(token.expiresAt)} /> : "Never" }] : []),
    { key: "used", header: "Last used", width: "w-36", from: "md", cell: (token) => token.lastUsedAt ? <Time value={token.lastUsedAt} text={timeAgo(token.lastUsedAt, now)} /> : "Never used" },
    ...(showScopes ? [{ key: "scopes", header: "Can do", width: "w-44", from: "xl" as const, cell: (token: ApiTokenView) => token.scopes.map((scope) => API_SCOPE_LABELS[scope]).join(", ") }] : []),
    ...(showPlaces ? [{ key: "places", header: "Works in", width: "w-36", from: "lg" as const, cell: places }] : [{ key: "owner", header: "Made by", width: "w-36", from: "lg" as const, cell: (token: ApiTokenView) => token.owner?.label }]),
    { key: "created", header: "Created", from: "details", cell: (token) => <Time value={token.createdAt} text={dateLabel(token.createdAt)} /> },
    ...(showPlaces ? [{ key: "blocked", header: "Blocked", from: "details" as const, cell: (token: ApiTokenView) => token.blockedIn?.length ? `Revoked by an admin in ${token.blockedIn.join(", ")}.` : "Nowhere" }] : []),
  ];
  return <>
    <DataTable label={label} rows={[...tokens]} rowKey={(token) => token.id} rowName={(token) => token.name} columns={columns} details="button"
      actions={(token) => token.blockedHere ? [] : [{ key: "revoke", label: "Revoke token", icon: Ban, danger: true, onSelect: () => { onAsk(); setConfirming(token.id); } }]} />
    {current ? <ActionModal title={`Revoke ${current.name}?`} description={warning} confirmLabel="Revoke token" busyLabel="Revoking…" danger busy={revoking} error={error} onClose={close} onConfirm={() => onRevoke(current, close)} /> : null}
  </>;
}
